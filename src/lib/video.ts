/** Video messages: limits and sizes (no browser or Supabase here so node tests can run it). */

/** Longest video message. */
export const MAX_VIDEO_SECONDS = 180;
/** Picture quality, bits per second. About 12 MB a minute; storage is shared by all trainers and clients. */
export const VIDEO_BITRATE = 1_600_000;
const LONG_SIDE = 1280;

/** Size to send at: at most 720p, same shape, even numbers (video encoders insist). `fits`: it was that small already. */
export function videoSize(w: number, h: number): { w: number; h: number; fits: boolean } {
  const scale = Math.min(1, LONG_SIDE / Math.max(w, h));
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { w: even(w), h: even(h), fits: scale === 1 };
}

/** File ending for a video that is sent as it is, or null if other phones likely can't play it. */
export function videoExt(type: string): "mp4" | "mov" | "webm" | null {
  const t = type.split(";")[0].toLowerCase();
  return t === "video/mp4" ? "mp4" : t === "video/quicktime" ? "mov" : t === "video/webm" ? "webm" : null;
}
