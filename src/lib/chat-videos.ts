import type { VideoCodec } from "mediabunny";
import { dropPhoto, type PhotoDraft, photoDraft, uploadPhoto } from "./chat-photos";
import { tr } from "./i18n";
import { sb } from "./supabase";
import { uid } from "./uid";
import { MAX_VIDEO_SECONDS, VIDEO_BITRATE, videoExt, videoSize } from "./video";

const BUCKET = "chat-videos";
/** Limit of the bucket, and of the hosting plan. */
const MAX_BYTES = 50 * 1024 * 1024;

/** A picked video, made smaller and ready to send. */
export interface VideoDraft {
  blob: Blob;
  ext: string;
  /** Local preview link; release it with dropVideo(). */
  url: string;
  seconds: number;
  /** First frame. Sent along as the picture in the chat, except for view once. */
  poster: PhotoDraft;
  /** Set once uploaded, so sending again after a failure doesn't upload or post it twice. */
  path?: string;
}

/**
 * Get a picked video ready: at most 720p and MP4/H.264, which every phone plays and which is many times smaller
 * than what the camera makes. This also drops the location phones store in videos. A phone that can't convert
 * sends the original if it's small enough. `codec` is only there for tests: Chromium without H.264 needs another.
 */
export async function prepareVideo(file: Blob, onProgress: (part: number) => void, signal: AbortSignal, codec: VideoCodec = "avc"): Promise<VideoDraft> {
  // Big library, only fetched by people who send a video.
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack().catch(() => null);
  if (!track) throw new Error(tr`That file isn't a video we can read.`);
  const seconds = await input.computeDuration();
  if (seconds > MAX_VIDEO_SECONDS + 1) throw new Error(tr`Videos can be up to ${MAX_VIDEO_SECONDS / 60} minutes long.`);
  const size = videoSize(await track.getDisplayWidth(), await track.getDisplayHeight());

  let blob: Blob | null = null;
  try {
    const target = new mb.BufferTarget();
    const small = (await track.getCodec()) === codec && size.fits && (file.size * 8) / seconds < VIDEO_BITRATE * 1.3;
    const conversion = await mb.Conversion.init({
      input,
      output: new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target }),
      tracks: "primary",
      // Already small enough: only repacked, which takes no time and loses nothing.
      video: small ? {} : { codec, width: size.w, height: size.h, fit: "contain", frameRate: 30, quality: new mb.Quality({ bitrate: VIDEO_BITRATE }), forceTranscode: true },
      audio: { codec: "aac" },
      tags: {},
      showWarnings: false,
    });
    // Without its picture it's no use. Without sound (the phone can't convert that) it still is.
    if (conversion.isValid && conversion.utilizedTracks.some((t) => t.type === "video")) {
      conversion.onProgress = onProgress;
      const stop = () => void conversion.cancel();
      signal.addEventListener("abort", stop);
      try {
        await conversion.execute();
      } finally {
        signal.removeEventListener("abort", stop);
      }
      if (target.buffer) blob = new Blob([target.buffer], { type: "video/mp4" });
    }
  } catch (e) {
    if (!signal.aborted) console.warn("video conversion failed", e);
  }
  signal.throwIfAborted();

  let ext = "mp4";
  if (!blob) {
    const original = videoExt(file.type);
    if (!original) throw new Error(tr`That file isn't a video we can read.`);
    if (file.size > MAX_BYTES) throw new Error(tr`This video is too big. Try a shorter one.`);
    ext = original;
    blob = file;
  }

  let frame: Blob | null = null;
  try {
    const shot = await new mb.CanvasSink(track, { width: size.w, height: size.h, fit: "contain" }).getCanvas(await track.getFirstTimestamp());
    if (shot) frame = await toJpeg(shot.canvas);
  } catch {
    // No picture then: a dark one instead.
  }
  input.dispose();
  if (!frame) {
    const c = document.createElement("canvas");
    c.width = size.w;
    c.height = size.h;
    const ctx = c.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#17171a";
      ctx.fillRect(0, 0, c.width, c.height);
    }
    frame = await toJpeg(c);
  }
  const poster = await photoDraft(frame);
  if (signal.aborted) {
    dropPhoto(poster);
    signal.throwIfAborted();
  }
  return { blob, ext, url: URL.createObjectURL(blob), seconds: Math.max(1, Math.round(seconds)), poster };
}

function toJpeg(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<Blob> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 });
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(tr`Couldn't process the video.`))), "image/jpeg", 0.8));
}

/** Let go of a video that was sent or cancelled. The server refuses to delete the files of a sent one. */
export function dropVideo(v: VideoDraft): void {
  URL.revokeObjectURL(v.url);
  dropPhoto(v.poster);
  if (v.path) void sb().storage.from(BUCKET).remove([v.path]).catch(() => {});
}

/** Send a video, optionally view once. Safe to call again with the same draft after an error. */
export async function sendVideo(me: string, to: string, v: VideoDraft, body: string, once: boolean): Promise<void> {
  if (!v.path) {
    const path = `${me}/${to}/${uid()}.${v.ext}`;
    // Never kept in between for view once ("0"): the file must be gone when it's deleted.
    const up = await sb().storage.from(BUCKET).upload(path, v.blob, { contentType: v.ext === "mov" ? "video/quicktime" : `video/${v.ext}`, upsert: false, cacheControl: once ? "0" : "3600" });
    if (up.error) throw up.error;
    v.path = path;
  }
  const shared = { p_to: to, p_path: v.path, p_seconds: v.seconds, p_w: v.poster.w, p_h: v.poster.h, p_body: body };
  const r = once
    ? await sb().rpc("send_once_video", shared)
    : await sb().rpc("send_video_message", { ...shared, p_poster: await uploadPhoto(me, to, v.poster) });
  if (r.error) throw new Error(r.error.message);
}

/** Link to play a normal video. */
export async function videoUrl(path: string): Promise<string> {
  const r = await sb().storage.from(BUCKET).createSignedUrl(path, 3600);
  if (r.error) throw r.error;
  return r.data.signedUrl;
}

/**
 * Open a view-once video. This uses it up: the server lets us fetch it for ten minutes, and it's deleted as soon
 * as it's here. `key` identifies this viewing, so a download that broke off can start again with the same key.
 */
export async function openOnceVideo(id: string, key: string, onProgress: (part: number) => void): Promise<Blob> {
  const r = await sb().rpc("open_once_video", { p_id: id, p_key: key });
  if (r.error) throw new Error(r.error.message);
  const path = r.data as string;
  const link = await sb().storage.from(BUCKET).createSignedUrl(path, 600);
  if (link.error) throw link.error;
  const res = await fetch(link.data.signedUrl, { cache: "no-store" });
  if (!res.ok || !res.body) throw new Error("fetch failed");
  const total = Number(res.headers.get("content-length")) || 0;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let got = 0;
  for (const reader = res.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (total) onProgress(got / total);
  }
  if (total && got < total) throw new Error("fetch failed");
  void sb().storage.from(BUCKET).remove([path]).catch(() => {});
  return new Blob(parts, { type: res.headers.get("content-type") ?? "video/mp4" });
}

/** Delete my view-once videos that were opened on a phone that didn't get to delete them. */
export async function cleanUpOnceVideos(): Promise<void> {
  const r = await sb().rpc("used_once_videos");
  if (r.data?.length) await sb().storage.from(BUCKET).remove(r.data as string[]);
}
