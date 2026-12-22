"use client";
/**
 * Daily tracking (weight, steps, water) and progress photos: Supabase reads and writes.
 * Pure helpers live in tracking-math.ts and are re-exported here.
 *
 * Reusable by other screens (e.g. check-in review):
 *   fetchMetrics(userId, from, to)  -> DailyMetric[] oldest first
 *   fetchPhotos(userId, from?, to?) -> ProgressPhoto[] newest first
 *   signedPhotoUrl(path)            -> expiring (1 h) URL for a private photo
 * RLS lets a client read their own rows and a trainer read their clients' rows.
 */
import { tr } from "./i18n.ts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { sb } from "./supabase";
import {
  dayKey,
  dequeue,
  enqueue,
  fitWithin,
  normalizeMetric,
  PHOTO_MAX_PX,
  PHOTO_QUALITY,
  photoPath,
  type DailyMetric,
  type MetricPatch,
  type PendingMetric,
  type Pose,
  type ProgressPhoto,
} from "./tracking-math";

export * from "./tracking-math";

export const PHOTO_BUCKET = "progress-photos";
const SIGNED_TTL_S = 3600;

function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

// ---------------------------------------------------------------- reads

/** A user's daily metrics between two days ("YYYY-MM-DD", inclusive), oldest first. */
export async function fetchMetrics(userId: string, from: string, to: string): Promise<DailyMetric[]> {
  const rows = must(
    await sb().from("daily_metrics").select("user_id, day, weight_kg, steps, water_ml, updated_at").eq("user_id", userId).gte("day", from).lte("day", to).order("day", { ascending: true }),
  );
  return (rows as Record<string, unknown>[]).map(normalizeMetric);
}

/** A user's progress photos, optionally limited to days (inclusive), newest first. */
export async function fetchPhotos(userId: string, from?: string, to?: string): Promise<ProgressPhoto[]> {
  let q = sb().from("progress_photos").select("id, user_id, taken_on, pose, path, created_at").eq("user_id", userId);
  if (from) q = q.gte("taken_on", from);
  if (to) q = q.lte("taken_on", to);
  return must(await q.order("taken_on", { ascending: false }).order("created_at", { ascending: false }).limit(500)) as ProgressPhoto[];
}

const urlCache = new Map<string, { url: string; until: number }>();

/** Expiring URL for a private photo. Cached until 5 minutes before it expires. */
export async function signedPhotoUrl(path: string, expiresIn = SIGNED_TTL_S): Promise<string> {
  const hit = urlCache.get(path);
  if (hit && hit.until > Date.now()) return hit.url;
  const { data, error } = await sb().storage.from(PHOTO_BUCKET).createSignedUrl(path, expiresIn);
  if (error || !data?.signedUrl) throw new Error(error?.message ?? tr`Couldn't load the photo.`);
  urlCache.set(path, { url: data.signedUrl, until: Date.now() + (expiresIn - 300) * 1000 });
  return data.signedUrl;
}

/** Signed URL for a photo path as React state (null while loading, "" on error). */
export function useSignedUrl(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    signedPhotoUrl(path)
      .then((u) => alive && setUrl({ path, url: u }))
      .catch(() => alive && setUrl({ path, url: "" }));
    return () => {
      alive = false;
    };
  }, [path]);
  return path && url?.path === path ? url.url : null;
}

// ---------------------------------------------------------------- writes with a retry queue

const qKey = (userId: string) => `track-queue:${userId}`;
type Listener = () => void;
const listeners = new Set<Listener>();

export function readQueue(userId: string): PendingMetric[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const v = JSON.parse(localStorage.getItem(qKey(userId)) ?? "[]");
    return Array.isArray(v) ? (v as PendingMetric[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(userId: string, q: PendingMetric[]) {
  try {
    if (q.length) localStorage.setItem(qKey(userId), JSON.stringify(q));
    else localStorage.removeItem(qKey(userId));
  } catch {}
  listeners.forEach((l) => l());
}

/** Re-render when the queue changes. */
export function onQueueChange(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

const flushing = new Map<string, Promise<boolean>>();

/** Send every queued change. Resolves true when the queue is empty afterwards. */
export function flushMetrics(userId: string): Promise<boolean> {
  const running = flushing.get(userId);
  if (running) return running.then(() => flushMetrics(userId));
  const p = (async () => {
    for (const item of readQueue(userId)) {
      const { error } = await sb()
        .from("daily_metrics")
        .upsert({ user_id: item.user_id, day: item.day, ...item.patch }, { onConflict: "user_id,day" });
      if (error) return false; // keep it (and the rest) for the next try
      writeQueue(userId, dequeue(readQueue(userId), item));
    }
    return readQueue(userId).length === 0;
  })()
    .catch(() => false)
    .finally(() => flushing.delete(userId));
  flushing.set(userId, p);
  return p;
}

/** Save part of a day's numbers. The change stays in a local queue until the server has it. */
export async function saveMetric(userId: string, day: string, patch: MetricPatch): Promise<boolean> {
  writeQueue(userId, enqueue(readQueue(userId), { user_id: userId, day, patch }));
  return flushMetrics(userId);
}

/** Unsent changes for a user (live), with retries armed while mounted. */
export function usePendingMetrics(userId: string | null | undefined): PendingMetric[] {
  const raw = useSyncExternalStore(
    onQueueChange,
    () => (userId && typeof localStorage !== "undefined" ? localStorage.getItem(qKey(userId)) : null),
    () => null,
  );
  useEffect(() => (userId ? armMetricRetry(userId) : undefined), [userId]);
  return useMemo(() => {
    try {
      const v = raw ? JSON.parse(raw) : [];
      return Array.isArray(v) ? (v as PendingMetric[]) : [];
    } catch {
      return [];
    }
  }, [raw]);
}

const armed = new Map<string, { count: number; stop: () => void }>();
/** Retry queued saves when the connection comes back and every 30 s while anything is queued. */
export function armMetricRetry(userId: string): () => void {
  if (typeof window === "undefined") return () => {};
  const cur = armed.get(userId);
  if (cur) cur.count++;
  else {
    const go = () => {
      if (readQueue(userId).length) void flushMetrics(userId);
    };
    window.addEventListener("online", go);
    const t = window.setInterval(go, 30000);
    go();
    armed.set(userId, {
      count: 1,
      stop: () => {
        window.removeEventListener("online", go);
        window.clearInterval(t);
      },
    });
  }
  return () => {
    const a = armed.get(userId);
    if (!a) return;
    if (--a.count <= 0) {
      a.stop();
      armed.delete(userId);
    }
  };
}

// ---------------------------------------------------------------- photos

/** Resize an image on the device to fit 1600 px and encode it as JPEG (~0.85). */
export async function resizePhoto(file: Blob, max = PHOTO_MAX_PX, quality = PHOTO_QUALITY): Promise<Blob> {
  let source: CanvasImageSource;
  let w: number;
  let h: number;
  let cleanup = () => {};
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    source = bmp;
    w = bmp.width;
    h = bmp.height;
    cleanup = () => bmp.close();
  } catch {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      URL.revokeObjectURL(url);
      throw new Error(tr`That file isn't a photo we can read.`);
    }
    source = img;
    w = img.naturalWidth;
    h = img.naturalHeight;
    cleanup = () => URL.revokeObjectURL(url);
  }
  try {
    const size = fitWithin(w, h, max);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(tr`Couldn't process the photo.`);
    ctx.drawImage(source, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", quality));
    if (!blob) throw new Error(tr`Couldn't process the photo.`);
    return blob;
  } finally {
    cleanup();
  }
}

/** Resize, upload and record a progress photo for the signed-in user. */
export async function addPhoto(userId: string, file: Blob, pose: Pose, takenOn = dayKey()): Promise<ProgressPhoto> {
  const jpeg = await resizePhoto(file);
  const id = crypto.randomUUID();
  const path = photoPath(userId, id);
  const up = await sb().storage.from(PHOTO_BUCKET).upload(path, jpeg, { contentType: "image/jpeg", upsert: false });
  if (up.error) throw new Error(up.error.message);
  const ins = await sb().from("progress_photos").insert({ id, user_id: userId, taken_on: takenOn, pose, path }).select("id, user_id, taken_on, pose, path, created_at").single();
  if (ins.error) {
    await sb().storage.from(PHOTO_BUCKET).remove([path]);
    throw new Error(ins.error.message);
  }
  return ins.data as ProgressPhoto;
}

/** Delete one of your photos: the row, then the file. */
export async function deletePhoto(photo: Pick<ProgressPhoto, "id" | "path">): Promise<void> {
  must(await sb().from("progress_photos").delete().eq("id", photo.id).select("id"));
  urlCache.delete(photo.path);
  const rm = await sb().storage.from(PHOTO_BUCKET).remove([photo.path]);
  if (rm.error) throw new Error(rm.error.message);
}
