/**
 * Coach cues and form videos (pure logic, no I/O).
 * - A planned exercise can carry a short cue (planned_exercises.coach_cue).
 * - A trainer can attach their own video link / upload and cue to any exercise (exercise_media).
 * - A custom exercise can carry its owner's video link (exercises.video_url).
 */
import { tr } from "./i18n.ts";

export const CUE_MAX = 280;
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
export const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;

export interface ExerciseMedia {
  trainer_id: string;
  exercise_id: string;
  video_url: string | null;
  video_path: string | null;
  cue: string | null;
}

export type VideoSource =
  | { kind: "youtube"; id: string; embed: string; href: string }
  | { kind: "link"; href: string }
  | { kind: "upload"; path: string };

/** Trim a cue; empty means none. Throws with a readable message when too long. */
export function cleanCue(input: string | null | undefined): string | null {
  const v = (input ?? "").trim().replace(/\s+/g, " ");
  if (!v) return null;
  if (v.length > CUE_MAX) throw new Error(tr`Keep the cue under ${CUE_MAX} characters`);
  return v;
}

/** Validate a pasted video link: https only, max 500 chars. Empty means none. */
export function cleanVideoUrl(input: string | null | undefined): string | null {
  let v = (input ?? "").trim();
  if (!v) return null;
  if (!/^[a-z]+:\/\//i.test(v)) v = `https://${v}`;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error(tr`That doesn't look like a link`);
  }
  if (u.protocol !== "https:") throw new Error(tr`Use an https:// link`);
  const out = u.toString();
  if (out.length > 500 || /\s/.test(out)) throw new Error(tr`That link is too long`);
  return out;
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** YouTube video id from the usual link shapes, else null. */
export function youtubeId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
      id = m?.[1] ?? null;
    }
  }
  return id && YT_ID.test(id) ? id : null;
}

/** How to show a link: YouTube in a privacy-friendly embed, anything else opens in a new tab. */
export function linkSource(url: string | null | undefined): VideoSource | null {
  if (!url) return null;
  let safe: string | null;
  try {
    safe = cleanVideoUrl(url);
  } catch {
    return null;
  }
  if (!safe) return null;
  const id = youtubeId(safe);
  if (id) return { kind: "youtube", id, embed: `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1`, href: safe };
  return { kind: "link", href: safe };
}

/** The media row to use for me: my trainer's (not mine) first, then my own. */
export function pickMedia(rows: ExerciseMedia[], userId: string): Map<string, ExerciseMedia> {
  const out = new Map<string, ExerciseMedia>();
  for (const r of rows) {
    const cur = out.get(r.exercise_id);
    if (!cur || (cur.trainer_id === userId && r.trainer_id !== userId)) out.set(r.exercise_id, r);
  }
  return out;
}

export interface Coaching {
  cue: string | null;
  video: VideoSource | null;
}

/**
 * What the workout screen shows under an exercise.
 * Cue: the plan's cue for this slot, else the trainer's cue for the exercise.
 * Video: the trainer's upload, else the trainer's link, else the exercise's own link.
 */
export function coachingFor(opts: { plannedCue?: string | null; media?: ExerciseMedia | null; exerciseVideoUrl?: string | null }): Coaching {
  const cue = opts.plannedCue?.trim() || opts.media?.cue?.trim() || null;
  const video: VideoSource | null = opts.media?.video_path
    ? { kind: "upload", path: opts.media.video_path }
    : (linkSource(opts.media?.video_url) ?? linkSource(opts.exerciseVideoUrl));
  return { cue, video };
}

/** Cue per exercise for one plan day (first slot wins if an exercise appears twice). */
export function cuesByExercise(planned: { exercise_id: string; coach_cue?: string | null; sort_order?: number }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of [...planned].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))) {
    const c = p.coach_cue?.trim();
    if (c && !(p.exercise_id in out)) out[p.exercise_id] = c;
  }
  return out;
}

/** Storage path for an uploaded form video: <trainer_id>/<exercise_id>.<ext>. */
export function videoPath(trainerId: string, exerciseId: string, file: { name: string; type: string }): string {
  const fromType = file.type === "video/quicktime" ? "mov" : file.type === "video/webm" ? "webm" : file.type === "video/mp4" ? "mp4" : null;
  const fromName = file.name.split(".").pop()?.toLowerCase();
  const ext = fromType ?? (fromName && ["mp4", "mov", "webm", "m4v"].includes(fromName) ? fromName : "mp4");
  return `${trainerId}/${exerciseId}.${ext}`;
}

/** Readable reason a file can't be uploaded, or null when it's fine. */
export function videoFileProblem(file: { size: number; type: string }): string | null {
  if (!(VIDEO_TYPES as readonly string[]).includes(file.type)) return tr`Use an MP4, MOV or WebM video`;
  if (file.size > VIDEO_MAX_BYTES) return tr`Videos can be up to 50 MB`;
  if (file.size === 0) return tr`That file is empty`;
  return null;
}

/** Columns added by the coach media migration, kept here instead of in types.ts. */
export type WithCue = { coach_cue?: string | null };
export type WithVideo = { video_url?: string | null };
