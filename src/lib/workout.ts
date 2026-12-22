"use client";
/**
 * Active workout state. The full session lives in IndexedDB and every change is
 * persisted locally first, then queued for the server via the outbox.
 */
import { cacheGet, cacheSet, sessionDel, sessionGet, sessionKeys, sessionSet } from "./localdb";
import { fetchHistory, fetchSessionDetail } from "./data";
import { deloadPrescription, deloadSets } from "./deload";
import { assessFatigue, fatigueUnits, fatiguedTargets, type FatigueInfo } from "./prefatigue";
import { recommend, type HistoryEntry } from "./recommend";
import { sb } from "./supabase";
import { enqueue, enqueueAll, pendingIdsFor } from "./sync";
import type { Exercise, PlannedExercise, Prescription, Profile, SessionExercise, SetRow, WorkoutSession } from "./types";
import { fmtWeight } from "./units";
import { uid } from "./uid";

export interface LocalItem {
  se: SessionExercise;
  exercise: Exercise;
  sets: SetRow[];
  history: HistoryEntry[];
}

export interface LocalSession {
  session: WorkoutSession;
  items: LocalItem[];
  currentIndex: number;
  /** Last trainer edit applied here, saved with the sets so none is applied twice. */
  liveEditId?: number;
}

const key = (userId: string, id: string) => `${userId}:session:${id}`;
const activeKey = (userId: string) => `${userId}:active-session`;

export async function loadLocal(userId: string, id: string) {
  return sessionGet<LocalSession>(key(userId, id));
}
export async function saveLocal(userId: string, s: LocalSession) {
  await sessionSet(key(userId, s.session.id), s);
}
export async function getActiveId(userId: string) {
  return cacheGet<string | null>(activeKey(userId));
}
async function setActiveId(userId: string, id: string | null) {
  await cacheSet(activeKey(userId), id);
}

export const isCardio = (ex: Pick<Exercise, "cardio_metrics">) => Boolean(ex.cardio_metrics);

type CardioPatch = Pick<SetRow, "duration_sec" | "distance_km" | "speed_kmh" | "incline_pct" | "level">;

/** Starting numbers for a new cardio bout: last session's first completed bout, else 20 min and blanks at 0. */
export function cardioDefaults(ex: Exercise, history: HistoryEntry[]): CardioPatch {
  const last = history.find((h) => h.sets.some((s) => s.is_completed && s.duration_sec))?.sets.find((s) => s.is_completed && s.duration_sec);
  const metrics = ex.cardio_metrics ?? [];
  // Sensible first-time starting points so the steppers aren't all at 0.
  const FIRST: Record<string, number> = { distance: 0, speed: ex.name.toLowerCase().includes("walk") ? 5 : 9, incline: 10, level: 8 };
  const pick = (m: string, v: number | null | undefined) => (metrics.includes(m as never) ? (last ? (v ?? 0) : FIRST[m]) : null);
  return {
    duration_sec: last?.duration_sec || 20 * 60,
    distance_km: pick("distance", last?.distance_km),
    speed_kmh: pick("speed", last?.speed_kmh),
    incline_pct: pick("incline", last?.incline_pct),
    level: pick("level", last?.level),
  };
}

function prescriptionFor(ex: Exercise, planned: PlannedExercise | null, profile: Profile): Prescription {
  if (planned) {
    return {
      target_sets: planned.target_sets,
      min_reps: planned.min_reps,
      max_reps: planned.max_reps,
      progression_mode: planned.progression_mode,
      increment_kg: Number(planned.increment_kg),
      rest_seconds: planned.rest_seconds,
    };
  }
  return {
    target_sets: profile.default_target_sets,
    min_reps: profile.default_min_reps,
    max_reps: profile.default_max_reps,
    progression_mode: "double",
    increment_kg: ex.default_increment_kg ?? profile.default_increment_kg,
    rest_seconds: ex.default_rest_seconds ?? profile.default_rest_seconds,
  };
}

/** Build the session-exercise row plus pre-filled (never completed) set rows from the recommendation. */
export function buildItem(params: {
  sessionId: string;
  userId: string;
  exercise: Exercise;
  planned: PlannedExercise | null;
  profile: Profile;
  history: HistoryEntry[];
  sortOrder: number;
  /** Deload day: about half the sets, lighter weight, same reps. */
  deload?: boolean;
}): LocalItem {
  const { exercise, planned, profile, history } = params;
  const normal = prescriptionFor(exercise, planned, profile);
  const cardio = isCardio(exercise);
  const deload = !!params.deload && !cardio;
  const p = deload ? { ...normal, target_sets: deloadSets(normal.target_sets) } : normal;
  const fmt = (kg: number) => fmtWeight(kg, profile.preferred_units);
  // Cardio has no progression engine: no recommendation snapshot, one bout to start.
  const rec = cardio
    ? null
    : deload
      ? deloadPrescription({ prescription: normal, history, exercise, fmt })
      : recommend({
          prescription: p,
          history,
          regressionsBeforeReduce: profile.regressions_before_reduce,
          fmt,
          exercise,
          style: profile.progression_style ?? "push",
        });
  const se: SessionExercise = {
    id: uid(),
    session_id: params.sessionId,
    user_id: params.userId,
    exercise_id: exercise.id,
    sort_order: params.sortOrder,
    ...p,
    recommendation_snapshot: rec,
    notes: null,
    felt_hard: false,
    hold_load: false,
    status: "pending",
  };
  if (cardio) {
    const bout: SetRow = {
      id: uid(),
      session_exercise_id: se.id,
      user_id: params.userId,
      set_number: 1,
      weight_kg: 0,
      reps: 0,
      set_type: "working",
      is_completed: false,
      completed_at: null,
      notes: null,
      ...cardioDefaults(exercise, history),
    };
    return { se, exercise, sets: [bout], history };
  }
  const targets = rec?.targets ?? [];
  const lastWorking = history[0]?.sets.filter((s) => s.is_completed && s.set_type === "working") ?? [];
  const count = Math.max(p.target_sets, targets.length);
  const sets: SetRow[] = Array.from({ length: count }, (_, i) => {
    const t = targets[i] ?? targets[targets.length - 1] ?? (lastWorking[i] ? { weight_kg: lastWorking[i].weight_kg, reps: lastWorking[i].reps } : null);
    return {
      id: uid(),
      session_exercise_id: se.id,
      user_id: params.userId,
      set_number: i + 1,
      weight_kg: t?.weight_kg ?? 0,
      reps: t?.reps ?? p.min_reps,
      set_type: "working",
      is_completed: false,
      completed_at: null,
      notes: null,
    };
  });
  return { se, exercise, sets, history };
}

/**
 * Start a workout. Works offline when the plan, exercises and history are cached:
 * every row uses a client UUID and is queued in the outbox.
 */
export async function startSession(opts: {
  userId: string;
  profile: Profile;
  name: string;
  splitId: string | null;
  dayId: string | null;
  planned: PlannedExercise[];
  exercises: Exercise[];
  deload?: boolean;
}): Promise<string> {
  const sessionId = uid();
  const session: WorkoutSession = {
    id: sessionId,
    user_id: opts.userId,
    split_id: opts.splitId,
    workout_day_id: opts.dayId,
    name: opts.name,
    started_at: new Date().toISOString(),
    completed_at: null,
    notes: null,
    status: "in_progress",
    ...(opts.deload ? { is_deload: true } : {}),
  };
  const exIds = opts.planned.map((p) => p.exercise_id);
  const history = await historyFor(opts.userId, exIds);
  const byId = new Map(opts.exercises.map((e) => [e.id, e]));
  const items = opts.planned
    .filter((p) => byId.has(p.exercise_id))
    .map((p, i) => buildItem({ sessionId, userId: opts.userId, exercise: byId.get(p.exercise_id)!, planned: p, profile: opts.profile, history: history[p.exercise_id] ?? [], sortOrder: i, deload: opts.deload }));
  setFatigueBaselines(items);
  const local: LocalSession = { session, items, currentIndex: 0 };
  await saveLocal(opts.userId, local);
  await setActiveId(opts.userId, sessionId);
  await enqueueAll([
    { table: "workout_sessions", kind: "upsert", id: sessionId, row: { ...session } },
    ...items.map((it) => ({ table: "session_exercises" as const, kind: "upsert" as const, id: it.se.id, row: { ...it.se } })),
  ]);
  // Prefilled set rows are only written once the user completes them (keeps history clean).
  return sessionId;
}

/**
 * Pre-fatigue baseline: the overlapping work that normally comes before each exercise in the plan
 * order (all earlier planned sets done). Doing more than that first lowers today's targets.
 */
export function setFatigueBaselines(items: LocalItem[], only?: LocalItem) {
  items.forEach((it, i) => {
    if (only && it !== only) return;
    const rec = it.se.recommendation_snapshot;
    if (!rec || isCardio(it.exercise)) return;
    const before = items.slice(0, i).filter((o) => !isCardio(o.exercise)).map((o) => ({ name: o.exercise.name, muscle_groups: o.exercise.muscle_groups, sets: o.se.target_sets }));
    rec.fatigue_baseline = Math.round(fatigueUnits(it.exercise.muscle_groups, before) * 100) / 100;
  });
}

/**
 * Pre-fatigue for the exercise at idx, or null when it doesn't apply (cardio, deload, manual,
 * already started). Compares the overlapping sets already logged today with the plan baseline.
 */
export function fatigueFor(local: LocalSession, idx: number): FatigueInfo | null {
  const it = local.items[idx];
  const rec = it?.se.recommendation_snapshot;
  if (!it || !rec || local.session.is_deload || isCardio(it.exercise) || rec.state === "manual" || rec.state === "deload") return null;
  if (it.sets.some((x) => x.is_completed && x.set_type === "working")) return null;
  const done = local.items
    .filter((o) => o !== it && !isCardio(o.exercise))
    .map((o) => ({ name: o.exercise.name, muscle_groups: o.exercise.muscle_groups, sets: o.sets.filter((x) => x.is_completed && x.set_type === "working").length }))
    .filter((o) => o.sets > 0);
  let baseline = rec.fatigue_baseline;
  if (baseline === undefined) {
    // Workouts started before baselines existed: use the current list order.
    const before = local.items.slice(0, idx).filter((o) => !isCardio(o.exercise)).map((o) => ({ name: o.exercise.name, muscle_groups: o.exercise.muscle_groups, sets: o.se.target_sets }));
    baseline = fatigueUnits(it.exercise.muscle_groups, before);
  }
  return assessFatigue(it.exercise.muscle_groups, done, baseline);
}

/**
 * Store the fatigue on the item and swap its targets (and untouched pre-filled sets) between the
 * fresh targets and the fatigue-adjusted ones. Returns false when nothing changed.
 */
export function applyFatigue(it: LocalItem, info: FatigueInfo): boolean {
  const rec = it.se.recommendation_snapshot;
  if (!rec) return false;
  const prev = rec.fatigue;
  if (prev && prev.pct === info.pct && prev.units === info.units && prev.baseline === info.baseline && !!prev.off === !!info.off) return false;
  const fresh = rec.fresh_targets ?? rec.targets;
  const old = rec.targets;
  const next = info.off || !info.pct ? fresh.map((t) => ({ ...t })) : fatiguedTargets(fresh, info.pct, it.se);
  rec.fresh_targets = fresh;
  rec.targets = next;
  rec.fatigue = { ...info, off: info.off || undefined };
  const rows = it.sets.filter((x) => x.set_type === "working");
  rows.forEach((row, j) => {
    const o = old[j] ?? old[old.length - 1];
    const n = next[j] ?? next[next.length - 1];
    if (!o || !n || row.is_completed || row.completed_at) return;
    // Only pre-filled numbers move; anything you typed yourself stays.
    if (Math.abs(row.weight_kg - o.weight_kg) < 0.001 && row.reps === o.reps) {
      row.weight_kg = n.weight_kg;
      row.reps = n.reps;
    }
  });
  return true;
}

/** Fetch history online and cache it; offline, fall back to the last cached copy per exercise. */
export async function historyFor(userId: string, exIds: string[], excludeSessionId?: string): Promise<Record<string, HistoryEntry[]>> {
  try {
    if (typeof navigator !== "undefined" && !navigator.onLine) throw new Error("offline");
    const h = await fetchHistory(exIds, excludeSessionId);
    await Promise.all(Object.entries(h).map(([id, list]) => cacheSet(`${userId}:history:${id}`, list)));
    return h;
  } catch {
    const out: Record<string, HistoryEntry[]> = {};
    for (const id of exIds) out[id] = (await cacheGet<HistoryEntry[]>(`${userId}:history:${id}`)) ?? [];
    return out;
  }
}

/** A workout left open this long after its last logged set (or its start, if nothing was logged) is closed for you. */
export const AUTO_FINISH_MS = 3 * 60 * 60 * 1000;

/**
 * Close a forgotten workout: finished at its last logged set, or dropped if nothing was logged.
 * The server does the same every 15 minutes; this covers offline use and makes it instant on open.
 * Returns true if it closed the workout.
 */
export async function autoFinishIfStale(userId: string, local: LocalSession, now = Date.now()): Promise<boolean> {
  if (local.session.status !== "in_progress") return false;
  const times = local.items.flatMap((it) => it.sets.filter((x) => x.is_completed && x.completed_at).map((x) => Date.parse(x.completed_at!)));
  const last = times.length ? Math.max(...times) : null;
  if (now - (last ?? Date.parse(local.session.started_at)) < AUTO_FINISH_MS) return false;
  if (last === null) await discardSession(userId, local);
  else await finishSession(userId, local, new Date(last).toISOString());
  return true;
}

/** Load a session for the logging screen: local copy first, else rebuild from the server (another device). */
export async function openSession(userId: string, id: string, getExercises: () => Promise<Exercise[]>): Promise<LocalSession | null> {
  const local = await loadLocal(userId, id);
  if (local) {
    await autoFinishIfStale(userId, local);
    return local;
  }
  const [detail, exercises] = await Promise.all([fetchSessionDetail(id), getExercises()]);
  if (!detail) return null;
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const history = await historyFor(userId, detail.exercises.map((e) => e.exercise_id), id);
  const items: LocalItem[] = detail.exercises
    .filter((e) => byId.has(e.exercise_id))
    .map(({ sets, ...se }) => ({ se, exercise: byId.get(se.exercise_id)!, sets, history: history[se.exercise_id] ?? [] }));
  const firstOpen = items.findIndex((i) => i.se.status === "pending");
  const s: LocalSession = { session: detail.session, items, currentIndex: Math.max(0, firstOpen) };
  if (detail.session.status === "in_progress") {
    await saveLocal(userId, s);
    await setActiveId(userId, id);
    await autoFinishIfStale(userId, s);
  }
  return s;
}

// ---------------------------------------------------------------------------
// Mutations (local first, then outbox)
// ---------------------------------------------------------------------------
export function setRowPayload(s: SetRow) {
  return { ...s };
}

export async function persistSet(userId: string, local: LocalSession, set: SetRow) {
  await saveLocal(userId, local);
  await enqueue("sets", "upsert", set.id, setRowPayload(set));
}

export async function deleteSetRemote(userId: string, local: LocalSession, set: SetRow, wasSaved: boolean) {
  await saveLocal(userId, local);
  if (wasSaved) await enqueue("sets", "delete", set.id);
}

export async function persistItem(userId: string, local: LocalSession, se: SessionExercise) {
  await saveLocal(userId, local);
  await enqueue("session_exercises", "upsert", se.id, { ...se });
}

export async function persistSession(userId: string, local: LocalSession) {
  await saveLocal(userId, local);
  await enqueue("workout_sessions", "upsert", local.session.id, { ...local.session });
}

export async function finishSession(userId: string, local: LocalSession, completedAt?: string) {
  local.session.status = "completed";
  local.session.completed_at = completedAt ?? new Date().toISOString();
  const changed: SessionExercise[] = [];
  for (const it of local.items) {
    const done = it.sets.some((s) => s.is_completed);
    const next = it.se.status === "skipped" ? "skipped" : done ? "done" : "skipped";
    if (next !== it.se.status) {
      it.se.status = next;
      changed.push(it.se);
    }
  }
  await saveLocal(userId, local);
  await enqueueAll([
    ...changed.map((se) => ({ table: "session_exercises" as const, kind: "upsert" as const, id: se.id, row: { ...se } })),
    { table: "workout_sessions", kind: "upsert", id: local.session.id, row: { ...local.session } },
  ]);
  await setActiveId(userId, null);
  // Keep this local copy until the outbox drains; the summary screen reads it. Older ones can go.
  void dropOldCopies(userId, local.session.id).catch(() => {});
}

/** Remove phone copies of earlier closed workouts: their sets are on the server or in the outbox. */
async function dropOldCopies(userId: string, keepId: string) {
  for (const k of await sessionKeys()) {
    if (typeof k !== "string" || !k.startsWith(key(userId, "")) || k === key(userId, keepId)) continue;
    const s = await sessionGet<LocalSession>(k);
    if (s && s.session.status !== "in_progress") await sessionDel(k);
  }
}

/** True when this phone finished or discarded the workout, even if the server doesn't know yet. */
export async function closedHere(userId: string, id: string): Promise<boolean> {
  const local = await loadLocal(userId, id);
  if (local) return local.session.status !== "in_progress";
  return (await pendingIdsFor("workout_sessions")).has(id);
}

/** Forget a workout that is gone on the server (discarded by the trainer, or deleted). */
export async function dropDiscarded(userId: string, id: string) {
  if ((await getActiveId(userId)) === id) await setActiveId(userId, null);
  await sessionDel(key(userId, id));
}

/** Drops the local copy if the trainer discarded this workout. Offline or on error: keep it. */
export async function dropIfTrainerDiscarded(userId: string, id: string): Promise<boolean> {
  if (!navigator.onLine) return false;
  const { data } = await sb().from("workout_sessions").select("trainer_discarded_at").eq("id", id).maybeSingle();
  if (!data?.trainer_discarded_at) return false;
  await dropDiscarded(userId, id);
  return true;
}

export async function discardSession(userId: string, local: LocalSession) {
  local.session.status = "abandoned";
  local.session.completed_at = new Date().toISOString();
  await persistSession(userId, local);
  await setActiveId(userId, null);
  await sessionDel(key(userId, local.session.id));
}
