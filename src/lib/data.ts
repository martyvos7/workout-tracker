"use client";
import { tr } from "./i18n.ts";
import { cacheGet, cacheSet } from "./localdb";
import type { RateExercise } from "./rating";
import type { HistoryEntry } from "./recommend";
import { isNetworkError, lastChange, sb } from "./supabase";
import type { Exercise, Focus, PlannedExercise, SessionExercise, SetRow, TrainingSplit, WorkoutDay, WorkoutSession } from "./types";

export interface Cached<T> {
  data: T;
  stale: boolean;
}

let currentUser: string | null = null;
let clientOwner: string | null = null;
export function setDataUser(uid: string | null) {
  currentUser = uid;
}
/** Trainer mode: the picked client whose data Plan/Progress/History read and write (null = own data). */
export function setDataOwner(uid: string | null) {
  clientOwner = uid;
}
/**
 * Whose data reads and writes are for. Every table read filters on this: a trainer's RLS also
 * lets them see linked clients' rows, so "everything I can see" is no longer "my own".
 */
export function ownerId(): string {
  const id = clientOwner ?? currentUser;
  if (!id) throw new Error(tr`Not signed in`);
  return id;
}
/** The signed-in account. */
export const dataUser = () => currentUser;
/** True while a trainer is looking at a client. */
export const viewingClient = () => clientOwner != null;

/** "saved": only the copy on this phone, instantly. "fresh": ask the server. See useLoad. */
export type LoadMode = "saved" | "fresh";
/** When each saved copy was asked for, since the app opened. */
const savedAt = new Map<string, number>();

/**
 * Run a read; on success cache it per user, on network failure fall back to the cached copy.
 * In "saved" mode it never touches the network, and rejects when there is no copy or when
 * something was changed on this phone after the copy was made.
 */
export async function cached<T>(key: string, fn: () => Promise<T>, mode: LoadMode = "fresh"): Promise<Cached<T>> {
  const k = `${currentUser}:${clientOwner ? `client:${clientOwner}:` : ""}${key}`;
  if (mode === "saved") {
    const hit = lastChange() && (savedAt.get(k) ?? 0) <= lastChange() ? undefined : await cacheGet<T>(k);
    if (hit === undefined) throw new Error("No saved copy");
    return { data: hit, stale: false };
  }
  const asked = Date.now();
  // Offline: don't wait on network retries, use the cached copy straight away.
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const hit = await cacheGet<T>(k);
    if (hit !== undefined) return { data: hit, stale: true };
  }
  try {
    const data = await fn();
    savedAt.set(k, asked);
    void cacheSet(k, data).catch(() => {});
    return { data, stale: false };
  } catch (err) {
    if (isNetworkError(err)) {
      const hit = await cacheGet<T>(k);
      if (hit !== undefined) return { data: hit, stale: true };
    }
    throw err;
  }
}

function must<T>(res: { data: T | null; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export function num(v: unknown): number {
  return typeof v === "number" ? v : Number(v ?? 0);
}

const normEx = (e: Exercise): Exercise => ({ ...e, default_increment_kg: e.default_increment_kg == null ? null : num(e.default_increment_kg) });

// ---------------------------------------------------------------------------
// Exercises
// ---------------------------------------------------------------------------
export async function fetchExercises(): Promise<Exercise[]> {
  const rows = must<Exercise[]>(await sb().from("exercises").select("*").or(`user_id.is.null,user_id.eq.${ownerId()}`).order("name"));
  return rows.map(normEx);
}
export const getExercises = (mode?: LoadMode) => cached("exercises", fetchExercises, mode);

/** Only these exercises, whoever's data is on screen. */
export async function fetchExercisesById(ids: string[]): Promise<Exercise[]> {
  return must<Exercise[]>(await sb().from("exercises").select("*").in("id", ids)).map(normEx);
}

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------
export interface PlanTree {
  splits: (TrainingSplit & { days: (WorkoutDay & { planned: PlannedExercise[] })[] })[];
}

export async function fetchPlanTree(): Promise<PlanTree> {
  const uid = ownerId();
  const [splits, days, planned] = await Promise.all([
    sb().from("training_splits").select("*").eq("user_id", uid).order("sort_order").order("created_at"),
    sb().from("workout_days").select("*").eq("user_id", uid).order("sort_order"),
    sb().from("planned_exercises").select("*").eq("user_id", uid).order("sort_order"),
  ]);
  const s = must<TrainingSplit[]>(splits);
  const d = must<WorkoutDay[]>(days);
  const p = must<PlannedExercise[]>(planned).map((x) => ({ ...x, increment_kg: num(x.increment_kg) }));
  return {
    splits: s.map((sp) => ({
      ...sp,
      days: d.filter((x) => x.split_id === sp.id).map((day) => ({ ...day, planned: p.filter((x) => x.workout_day_id === day.id) })),
    })),
  };
}
/** One workout day as it is in the plan right now, or null when it was deleted. */
export async function fetchPlanDay(dayId: string): Promise<{ name: string; planned: PlannedExercise[] } | null> {
  const [day, planned] = await Promise.all([
    sb().from("workout_days").select("name").eq("id", dayId).maybeSingle(),
    sb().from("planned_exercises").select("*").eq("workout_day_id", dayId).order("sort_order"),
  ]);
  const d = must<{ name: string } | null>(day);
  const p = must<PlannedExercise[]>(planned);
  return d && { name: d.name, planned: p.map((x) => ({ ...x, increment_kg: num(x.increment_kg) })) };
}
export const getPlanTree = (mode?: LoadMode) => cached("plan", fetchPlanTree, mode);

// ---------------------------------------------------------------------------
// Sessions & history
// ---------------------------------------------------------------------------
export interface SessionDetail {
  session: WorkoutSession;
  exercises: (SessionExercise & { sets: SetRow[] })[];
}

const numOrNull = (v: unknown): number | null => (v == null ? null : num(v));

const normSet = (s: SetRow): SetRow => ({
  ...s,
  weight_kg: num(s.weight_kg),
  duration_sec: numOrNull(s.duration_sec),
  distance_km: numOrNull(s.distance_km),
  speed_kmh: numOrNull(s.speed_kmh),
  incline_pct: numOrNull(s.incline_pct),
  level: numOrNull(s.level),
});

export type SessionSummary = WorkoutSession & { exercise_count: number; set_count: number; volume_kg: number; cardio_sec: number; trainer_score: number | null; exercises: RateExercise[] };

export async function fetchSessions(limit = 50, offset = 0): Promise<SessionSummary[]> {
  const rows = must<
    (WorkoutSession & {
      trainer_workout_scores: { score: number } | null;
      session_exercises: {
        exercise_id: string;
        focus: Focus;
        status: string;
        felt_hard: boolean | null;
        target_sets: number | null;
        min_reps: number | null;
        targets: { weight_kg: number; reps: number }[] | null;
        fatigue_pct: number | null;
        sets: { weight_kg: number; reps: number; is_completed: boolean; set_type: string; set_number: number; duration_sec: number | null }[];
      }[];
    })[]
  >(
    await sb()
      .from("workout_sessions")
      .select("*, trainer_workout_scores(score), session_exercises(exercise_id, focus, status, felt_hard, target_sets, min_reps, targets:recommendation_snapshot->targets, fatigue_pct:recommendation_snapshot->fatigue->pct, sets(weight_kg, reps, is_completed, set_type, set_number, duration_sec))")
      .eq("user_id", ownerId())
      .neq("status", "abandoned")
      .order("started_at", { ascending: false })
      .range(offset, offset + limit - 1),
  );
  return rows.map(({ session_exercises, trainer_workout_scores, ...s }) => {
    const sets = session_exercises.flatMap((e) => e.sets).filter((x) => x.is_completed);
    return {
      ...s,
      trainer_score: trainer_workout_scores?.score ?? null,
      exercise_count: session_exercises.filter((e) => e.sets.some((x) => x.is_completed)).length,
      set_count: sets.filter((x) => x.set_type !== "warmup").length,
      volume_kg: sets.filter((x) => x.set_type === "working").reduce((a, x) => a + Math.max(0, num(x.weight_kg)) * x.reps, 0),
      cardio_sec: sets.reduce((a, x) => a + num(x.duration_sec), 0),
      exercises: session_exercises.map((e) => ({
        exercise_id: e.exercise_id,
        focus: e.focus,
        status: e.status,
        felt_hard: e.felt_hard,
        target_sets: e.target_sets,
        min_reps: e.min_reps,
        targets: (e.targets ?? []).map((t) => ({ weight_kg: num(t.weight_kg), reps: t.reps })),
        fatigue_pct: num(e.fatigue_pct ?? 0),
        sets: e.sets.map((x) => ({ ...x, weight_kg: num(x.weight_kg), duration_sec: x.duration_sec == null ? null : num(x.duration_sec) })),
      })),
    };
  });
}
export const getSessions = (limit = 50, mode?: LoadMode) => cached(`sessions7:${limit}`, () => fetchSessions(limit), mode);

export async function fetchSessionDetail(id: string): Promise<SessionDetail | null> {
  const s = must<WorkoutSession | null>(await sb().from("workout_sessions").select("*").eq("id", id).eq("user_id", ownerId()).maybeSingle());
  if (!s) return null;
  const ex = must<(SessionExercise & { sets: SetRow[] })[]>(await sb().from("session_exercises").select("*, sets(*)").eq("session_id", id).order("sort_order"));
  return {
    session: s,
    exercises: ex.map((e) => ({ ...e, increment_kg: num(e.increment_kg), sets: e.sets.map(normSet).sort((a, b) => a.set_number - b.set_number) })),
  };
}

export async function fetchInProgress(): Promise<WorkoutSession | null> {
  return must<WorkoutSession | null>(
    await sb().from("workout_sessions").select("*").eq("user_id", ownerId()).eq("status", "in_progress").order("started_at", { ascending: false }).limit(1).maybeSingle(),
  );
}

/**
 * Recent history for exercises, grouped per exercise, most recent first: up to `perExercise`
 * sessions for each focus, so a run of one kind never pushes out the other.
 * Shared across all plans: history is keyed by exercise, not by workout day.
 */
export async function fetchHistory(exerciseIds: string[], excludeSessionId?: string, perExercise = 8): Promise<Record<string, HistoryEntry[]>> {
  const out: Record<string, HistoryEntry[]> = {};
  exerciseIds.forEach((id) => (out[id] = []));
  if (!exerciseIds.length) return out;
  let q = sb()
    .from("session_exercises")
    .select("id, exercise_id, focus, felt_hard, hold_load, session_id, fatigue_pct:recommendation_snapshot->fatigue->pct, workout_sessions!inner(started_at, status, is_deload), sets(weight_kg, reps, set_type, is_completed, set_number, duration_sec, distance_km, speed_kmh, incline_pct, level)")
    .eq("user_id", ownerId())
    .in("exercise_id", exerciseIds)
    .neq("workout_sessions.status", "abandoned")
    .order("created_at", { ascending: false })
    .limit(Math.min(1000, perExercise * exerciseIds.length * 3));
  if (excludeSessionId) q = q.neq("session_id", excludeSessionId);
  const rows = must<
    {
      exercise_id: string;
      focus: Focus;
      felt_hard: boolean;
      hold_load: boolean;
      fatigue_pct?: unknown;
      workout_sessions: { started_at: string; is_deload?: boolean | null } | { started_at: string; is_deload?: boolean | null }[];
      sets: { weight_kg: number; reps: number; set_type: SetRow["set_type"]; is_completed: boolean; set_number: number; duration_sec?: number | null; distance_km?: number | null; speed_kmh?: number | null; incline_pct?: number | null; level?: number | null }[];
    }[]
  >(await q);
  // Deload days are deliberately light: the engine compares against your last real session instead.
  const entries = rows.flatMap((r) => {
    const ws = Array.isArray(r.workout_sessions) ? r.workout_sessions[0] : r.workout_sessions;
    if (ws.is_deload) return [];
    return [{
      exercise_id: r.exercise_id,
      entry: {
        date: ws.started_at,
        felt_hard: r.felt_hard,
        hold_load: r.hold_load,
        focus: r.focus,
        fatigue_pct: typeof r.fatigue_pct === "number" || typeof r.fatigue_pct === "string" ? num(r.fatigue_pct) : null,
        sets: r.sets.sort((a, b) => a.set_number - b.set_number).map((s) => ({
            ...s,
            weight_kg: num(s.weight_kg),
            duration_sec: numOrNull(s.duration_sec),
            distance_km: numOrNull(s.distance_km),
            speed_kmh: numOrNull(s.speed_kmh),
            incline_pct: numOrNull(s.incline_pct),
            level: numOrNull(s.level),
          })),
      } satisfies HistoryEntry,
    }];
  });
  entries.sort((a, b) => b.entry.date.localeCompare(a.entry.date));
  for (const e of entries) {
    const list = out[e.exercise_id];
    if (list && list.filter((h) => h.focus === e.entry.focus).length < perExercise && e.entry.sets.some((s) => s.is_completed && s.set_type === "working")) list.push(e.entry);
  }
  return out;
}

/** All completed sets for one exercise with dates, oldest first (for charts and records). */
export async function fetchExerciseSets(exerciseId: string): Promise<{ date: string; session_id: string; notes: string | null; sets: SetRow[] }[]> {
  const rows = must<{ session_id: string; notes: string | null; workout_sessions: { started_at: string; status: string } | { started_at: string; status: string }[]; sets: SetRow[] }[]>(
    await sb()
      .from("session_exercises")
      .select("session_id, notes, workout_sessions!inner(started_at, status), sets(*)")
      .eq("user_id", ownerId())
      .eq("exercise_id", exerciseId)
      .neq("workout_sessions.status", "abandoned"),
  );
  return rows
    .map((r) => {
      const ws = Array.isArray(r.workout_sessions) ? r.workout_sessions[0] : r.workout_sessions;
      return { date: ws.started_at, session_id: r.session_id, notes: r.notes, sets: r.sets.filter((s) => s.is_completed).map(normSet).sort((a, b) => a.set_number - b.set_number) };
    })
    .filter((r) => r.sets.length)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Exercises that have any completed sets, for the Progress picker. */
export async function fetchExercisesWithHistory(): Promise<string[]> {
  const rows = must<{ exercise_id: string }[]>(await sb().from("session_exercises").select("exercise_id, sets!inner(id)").eq("user_id", ownerId()).eq("sets.is_completed", true).limit(5000));
  return [...new Set(rows.map((r) => r.exercise_id))];
}

/** Which exercises set a new PR in which of my workouts (worked out on the server): session id -> exercise ids. */
export async function fetchMyPRs(): Promise<Record<string, string[]>> {
  const rows = must<{ session_id: string; exercise_id: string }[]>(await (clientOwner ? sb().rpc("trainer_client_prs", { p_client: clientOwner }) : sb().rpc("my_prs"))) ?? [];
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.session_id] ??= []).push(r.exercise_id);
  return out;
}
export const getMyPRs = (mode?: LoadMode) => cached("prs1", fetchMyPRs, mode);
