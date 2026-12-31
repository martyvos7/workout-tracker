import { tr } from "./i18n";
import { sb } from "./supabase";
import { resizePhoto } from "./tracking";
import { uid } from "./uid";

const BUCKET = "chat-photos";
const URL_SECONDS = 3600;
/** The server refuses bigger view-once photos (they travel as text, which adds a third). */
const ONCE_MAX_BYTES = 2_000_000;

/** A picked photo, resized and ready to send. Resizing also drops the location and other details phones store in photos. */
export interface PhotoDraft {
  blob: Blob;
  /** Local preview link; release it with dropPhoto(). */
  url: string;
  w: number;
  h: number;
  /** Set once uploaded, so sending again after a failure doesn't upload or post it twice. */
  path?: string;
  /** Same, for sending as view once. */
  onceId: string;
}

export async function preparePhoto(file: Blob): Promise<PhotoDraft> {
  let blob = await resizePhoto(file);
  if (blob.size > ONCE_MAX_BYTES) blob = await resizePhoto(blob, 1200, 0.7);
  return photoDraft(blob);
}

/** Wrap a JPEG that already has the right size. */
export async function photoDraft(blob: Blob): Promise<PhotoDraft> {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(tr`Couldn't process the photo.`);
  }
  return { blob, url, w: img.naturalWidth, h: img.naturalHeight, onceId: uid() };
}

/** Let go of a photo that was sent or cancelled. The server refuses to delete the file of a sent one. */
export function dropPhoto(p: PhotoDraft): void {
  URL.revokeObjectURL(p.url);
  if (p.path) void sb().storage.from(BUCKET).remove([p.path]).catch(() => {});
}

/** Send a photo, optionally view once. Safe to call again with the same draft after an error. */
export async function sendPhoto(me: string, to: string, p: PhotoDraft, body: string, once: boolean): Promise<void> {
  const shared = { p_to: to, p_w: p.w, p_h: p.h, p_body: body };
  if (once) {
    const r = await sb().rpc("send_once_photo", { ...shared, p_id: p.onceId, p_jpeg: await toBase64(p.blob) });
    if (r.error) throw new Error(r.error.message);
    return;
  }
  const r = await sb().rpc("send_photo_message", { ...shared, p_path: await uploadPhoto(me, to, p) });
  if (r.error) throw new Error(r.error.message);
}

/** Upload once, however often it's called, and return the path. */
export async function uploadPhoto(me: string, to: string, p: PhotoDraft): Promise<string> {
  if (!p.path) {
    const path = `${me}/${to}/${uid()}.jpg`;
    const up = await sb().storage.from(BUCKET).upload(path, p.blob, { contentType: "image/jpeg", upsert: false });
    if (up.error) throw up.error;
    p.path = path;
  }
  return p.path;
}

const urls = new Map<string, { url: string; until: number }>();

export function readyPhotoUrl(path: string): string | null {
  const hit = urls.get(path);
  return hit && hit.until > Date.now() ? hit.url : null;
}

let batch: { paths: Set<string>; done: Promise<void> } | null = null;

/** Get a working link for a photo. All photos of a chat ask at the same moment, so they share one request. */
export async function loadPhotoUrl(path: string): Promise<string | null> {
  if (!readyPhotoUrl(path)) {
    if (!batch) {
      const paths = new Set<string>();
      batch = {
        paths,
        done: Promise.resolve().then(async () => {
          batch = null;
          const r = await sb().storage.from(BUCKET).createSignedUrls([...paths], URL_SECONDS);
          if (r.error) throw r.error;
          const until = Date.now() + (URL_SECONDS - 300) * 1000;
          for (const x of r.data) if (x.path && x.signedUrl) urls.set(x.path, { url: x.signedUrl, until });
        }),
      };
    }
    batch.paths.add(path);
    await batch.done;
  }
  return readyPhotoUrl(path);
}

/**
 * Open a view-once photo. This uses it up: the server hands it over one time and then deletes it.
 * `key` identifies this viewing, so a lost answer can be asked for again with the same key.
 */
export async function openOncePhoto(id: string, key: string): Promise<ImageBitmap> {
  const r = await sb().rpc("open_once_photo", { p_id: id, p_key: key });
  if (r.error) throw new Error(r.error.message);
  const bytes = Uint8Array.from(atob(r.data as string), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
  // It arrived, so the server's copy can go right away. If this call is lost, it goes within minutes anyway.
  void sb().rpc("close_once_photo", { p_id: id, p_key: key }).then(() => {}, () => {});
  return bmp;
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve((r.result as string).split(",")[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
