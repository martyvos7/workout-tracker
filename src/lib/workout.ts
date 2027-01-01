"use client";
/**
 * Active workout state. The full session lives in IndexedDB and every change is
 * persisted locally first, then queued for the server via the outbox.
 */
import { cacheGet, cacheSet, sessionDel, sessionGet, sessionKeys, sessionSet } from "./localdb";
import { fetchHistory, fetchSessionDetail } from "./data";
import { focusOf, splitHistory } from "./focus";
import type { PlanChange } from "./plan-sync";
import type { HistoryEntry } from "./recommend";
import type { SwapChange } from "./swap";
import { sb } from "./supabase";
import { enqueue, enqueueAll, pendingIdsFor } from "./sync";
import type { Exercise, PlannedExercise, Profile, SessionExercise, SetRow, WorkoutSession } from "./types";
import { uid } from "./uid";
import { buildItem, setFatigueBaselines, type LocalItem, type LocalSession } from "./workout-build";

export * from "./workout-build";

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
  const local: LocalSession = { session, items, currentIndex: 0, ...(opts.dayId ? { plan: opts.planned } : {}) };
  await saveLocal(opts.userId, local);
  await setActiveId(opts.userId, sessionId);
  await enqueueAll([
    { table: "workout_sessions", kind: "upsert", id: sessionId, row: { ...session } },
    ...items.map((it) => ({ table: "session_exercises" as const, kind: "upsert" as const, id: it.se.id, row: { ...it.se } })),
  ]);
  // Prefilled set rows are only written once the user completes them (keeps history clean).
  return sessionId;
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
    .map(({ sets, ...se }) => {
      const { same, other } = splitHistory(history[se.exercise_id] ?? [], focusOf(se));
      return { se, exercise: byId.get(se.exercise_id)!, sets, history: same, otherHistory: other };
    });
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

/** Save what a plan edit changed in the running workout. */
export async function persistPlanChange(userId: string, local: LocalSession, change: PlanChange) {
  await saveLocal(userId, local);
  await enqueueAll([
    ...(change.renamed ? [{ table: "workout_sessions" as const, kind: "upsert" as const, id: local.session.id, row: { ...local.session } }] : []),
    ...change.save.map((se) => ({ table: "session_exercises" as const, kind: "upsert" as const, id: se.id, row: { ...se } })),
    ...change.deleteSets.map((id) => ({ table: "sets" as const, kind: "delete" as const, id })),
  ]);
}

/** Save what replacing an exercise changed. Sets go before their exercise when removed, after it when saved. */
export async function persistSwap(userId: string, local: LocalSession, change: SwapChange) {
  await saveLocal(userId, local);
  await enqueueAll([
    ...change.deleteSets.map((id) => ({ table: "sets" as const, kind: "delete" as const, id })),
    ...change.deleteItems.map((id) => ({ table: "session_exercises" as const, kind: "delete" as const, id })),
    ...change.save.map((se) => ({ table: "session_exercises" as const, kind: "upsert" as const, id: se.id, row: { ...se } })),
    ...change.saveSets.map((x) => ({ table: "sets" as const, kind: "upsert" as const, id: x.id, row: setRowPayload(x) })),
  ]);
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
