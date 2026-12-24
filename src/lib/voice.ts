/** Voice messages: recording format and labels (no browser or Supabase here so node tests can run it). */

export type VoiceExt = "webm" | "mp4";

/** Longest voice message; recording stops here and waits to be sent. */
export const MAX_VOICE_SECONDS = 300;

/**
 * File type to record in. MP4 first: every phone plays it, while older iPhones can't play WebM,
 * so a message recorded on Android would stay silent there.
 */
export function pickMessageMime(isSupported: (t: string) => boolean): { mime: string; ext: VoiceExt } | null {
  for (const [mime, ext] of [
    ["audio/mp4;codecs=mp4a.40.2", "mp4"],
    ["audio/mp4", "mp4"],
    ["audio/webm;codecs=opus", "webm"],
    ["audio/webm", "webm"],
  ] as const) {
    if (isSupported(mime)) return { mime, ext };
  }
  return null;
}

/** 0:07, 1:32 */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
