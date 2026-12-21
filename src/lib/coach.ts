"use client";
/** Coach cues and form videos: Supabase reads and writes (logic lives in coaching.ts). */
import { cacheGet, cacheSet } from "./localdb";
import { cleanCue, cleanVideoUrl, cuesByExercise, pickMedia, videoFileProblem, videoPath, type ExerciseMedia } from "./coaching";
import { isNetworkError, sb } from "./supabase";

export const VIDEO_BUCKET = "exercise-videos";

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

const MEDIA_COLS = "trainer_id, exercise_id, video_url, video_path, cue";

/** Set the cue on one plan slot (trainer editing a client's day). */
export async function setPlannedCue(plannedId: string, cue: string) {
  must(await sb().from("planned_exercises").update({ coach_cue: cleanCue(cue) }).eq("id", plannedId).select("id"));
}

/** Set the form video link on a custom exercise (owner only, by RLS). */
export async function setExerciseVideo(exerciseId: string, url: string) {
  must(await sb().from("exercises").update({ video_url: cleanVideoUrl(url) }).eq("id", exerciseId).select("id"));
}

/** A trainer's own media for one exercise. */
export async function getMyMedia(trainerId: string, exerciseId: string): Promise<ExerciseMedia | null> {
  return must<ExerciseMedia | null>(await sb().from("exercise_media").select(MEDIA_COLS).eq("trainer_id", trainerId).eq("exercise_id", exerciseId).maybeSingle());
}

/** Save (or clear, when everything is empty) a trainer's link and cue for an exercise. Keeps any upload. */
export async function saveMyMedia(trainerId: string, exerciseId: string, v: { video_url: string; cue: string; video_path: string | null }): Promise<ExerciseMedia | null> {
  const row = { trainer_id: trainerId, exercise_id: exerciseId, video_url: cleanVideoUrl(v.video_url), cue: cleanCue(v.cue), video_path: v.video_path };
  if (!row.video_url && !row.cue && !row.video_path) {
    must(await sb().from("exercise_media").delete().eq("trainer_id", trainerId).eq("exercise_id", exerciseId).select("exercise_id"));
    return null;
  }
  return must<ExerciseMedia>(await sb().from("exercise_media").upsert(row, { onConflict: "trainer_id,exercise_id" }).select(MEDIA_COLS).single());
}

/** Upload a form video to the trainer's folder. Returns the storage path. */
export async function uploadMyVideo(trainerId: string, exerciseId: string, file: File): Promise<string> {
  const problem = videoFileProblem(file);
  if (problem) throw new Error(problem);
  const path = videoPath(trainerId, exerciseId, file);
  must(await sb().storage.from(VIDEO_BUCKET).upload(path, file, { upsert: true, contentType: file.type, cacheControl: "3600" }));
  return path;
}

export async function removeMyVideo(path: string) {
  must(await sb().storage.from(VIDEO_BUCKET).remove([path]));
}

/** Short-lived link to play an uploaded video. */
export async function signedVideoUrl(path: string): Promise<string> {
  const r = must<{ signedUrl: string }>(await sb().storage.from(VIDEO_BUCKET).createSignedUrl(path, 60 * 60));
  return r.signedUrl;
}

export interface WorkoutCoaching {
  /** exercise id -> cue from the plan day */
  cues: Record<string, string>;
  /** exercise id -> trainer media (my trainer's first) */
  media: Record<string, ExerciseMedia>;
}

/**
 * Cues and media for a workout. The session keeps the day id, and session exercises keep the
 * exercise id, so cues are looked up by (day, exercise). Cached for offline use.
 */
export async function fetchWorkoutCoaching(userId: string, dayId: string | null, exerciseIds: string[]): Promise<WorkoutCoaching> {
  const k = `${userId}:coaching:${dayId ?? "none"}`;
  if (!exerciseIds.length) return { cues: {}, media: {} };
  try {
    if (typeof navigator !== "undefined" && !navigator.onLine) throw new Error("offline");
    const [planned, media] = await Promise.all([
      dayId
        ? sb().from("planned_exercises").select("exercise_id, coach_cue, sort_order").eq("workout_day_id", dayId).not("coach_cue", "is", null)
        : Promise.resolve({ data: [], error: null }),
      sb().from("exercise_media").select(MEDIA_COLS).in("exercise_id", exerciseIds),
    ]);
    const out: WorkoutCoaching = {
      cues: cuesByExercise(must<{ exercise_id: string; coach_cue: string | null; sort_order: number }[]>(planned)),
      media: Object.fromEntries(pickMedia(must<ExerciseMedia[]>(media), userId)),
    };
    void cacheSet(k, out);
    return out;
  } catch (e) {
    const hit = await cacheGet<WorkoutCoaching>(k);
    if (hit) return hit;
    if (isNetworkError(e) || (e as Error)?.message === "offline") return { cues: {}, media: {} };
    throw e;
  }
}
