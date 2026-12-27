import { sb } from "./supabase";
import { uid } from "./uid";
import type { VoiceExt } from "./voice";

const BUCKET = "chat-voice";
const URL_SECONDS = 3600;

export interface VoiceClip {
  blob: Blob;
  ext: VoiceExt;
  seconds: number;
  /** Set once uploaded, so sending again after a failure doesn't upload or post it twice. */
  path?: string;
}

/** Upload a recording and post it as a message. Safe to call again with the same clip after an error. */
export async function sendVoiceMessage(me: string, to: string, clip: VoiceClip): Promise<void> {
  if (!clip.path) {
    const path = `${me}/${to}/${uid()}.${clip.ext}`;
    const up = await sb().storage.from(BUCKET).upload(path, clip.blob, { contentType: clip.blob.type, upsert: false });
    if (up.error) throw up.error;
    clip.path = path;
  }
  const r = await sb().rpc("send_voice_message", { p_to: to, p_path: clip.path, p_seconds: Math.max(1, Math.round(clip.seconds)) });
  if (r.error) throw new Error(r.error.message);
}

/** Drop a recording that was uploaded but never sent (the server refuses this for sent ones). */
export function discardVoiceClip(clip: VoiceClip): void {
  if (clip.path) void sb().storage.from(BUCKET).remove([clip.path]).catch(() => {});
}

const urls = new Map<string, { url: string; until: number }>();

/** A link that still works, if one was fetched already. Lets a tap start playing at once, which iPhones insist on. */
export function readyVoiceUrl(path: string): string | null {
  const hit = urls.get(path);
  return hit && hit.until > Date.now() ? hit.url : null;
}

/** Fetch playable links for these recordings (skips the ones that are ready). */
export async function loadVoiceUrls(paths: string[]): Promise<void> {
  const need = paths.filter((p) => !readyVoiceUrl(p));
  if (!need.length) return;
  const r = await sb().storage.from(BUCKET).createSignedUrls(need, URL_SECONDS);
  if (r.error) throw r.error;
  const until = Date.now() + (URL_SECONDS - 300) * 1000;
  for (const x of r.data) if (x.path && x.signedUrl) urls.set(x.path, { url: x.signedUrl, until });
}
