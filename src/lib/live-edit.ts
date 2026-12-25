/**
 * Live workouts, the part both sides share: what the client's phone posts for the trainer to see,
 * and how the trainer's edits change it.
 */
import type { CardioMetric, ProgressionMode, SessionExercise, SessionExerciseStatus, SetRow, SetTarget } from "./types.ts";

export interface LiveSetEdit {
  /** The set to change, or with `item_id` the id of a new set. */
  set_id: string | null;
  weight_kg: number | null;
  reps: number | null;
  /** Add the set to this exercise of the workout. */
  item_id?: string | null;
  /** Instead of a set: add this exercise at the end. */
  exercise_id?: string | null;
}
/** An edit stored on the server; ids only go up. */
export interface QueuedEdit extends LiveSetEdit {
  id: number;
  exercise_name?: string | null;
}

/** What the client should do for an exercise today. */
export interface LiveTarget {
  /** Today's target per set; empty when there is no history to base one on. */
  sets: SetTarget[];
  target_sets: number;
  min_reps: number;
  max_reps: number;
  progression_mode: ProgressionMode;
  focus?: SessionExercise["focus"];
}

export interface LiveItem {
  id: string;
  /** Missing from app versions before targets were shared; so is `target`. */
  exercise_id?: string;
  target?: LiveTarget;
  name: string;
  reps_only: boolean;
  cardio_metrics: CardioMetric[] | null;
  increment_kg: number;
  status: SessionExerciseStatus;
  sets: SetRow[];
}
export interface LiveSnapshot {
  /** Index of the exercise open on the client's screen. */
  current: number;
  items: LiveItem[];
}

interface Running {
  currentIndex: number;
  items: {
    se: Pick<SessionExercise, "id" | "exercise_id" | "increment_kg" | "status" | "recommendation_snapshot" | "target_sets" | "min_reps" | "max_reps" | "progression_mode" | "focus">;
    exercise: { name: string; reps_only: boolean; cardio_metrics?: CardioMetric[] | null };
    sets: SetRow[];
  }[];
}
export function toSnapshot(s: Running): LiveSnapshot {
  return {
    current: s.currentIndex,
    items: s.items.map(({ se, exercise, sets }) => ({
      id: se.id,
      exercise_id: se.exercise_id,
      target: {
        sets: se.recommendation_snapshot?.targets ?? [],
        target_sets: se.target_sets,
        min_reps: se.min_reps,
        max_reps: se.max_reps,
        progression_mode: se.progression_mode,
        focus: se.focus,
      },
      name: exercise.name,
      reps_only: exercise.reps_only,
      cardio_metrics: exercise.cardio_metrics ?? null,
      increment_kg: se.increment_kg,
      status: se.status,
      sets,
    })),
  };
}

/**
 * Applies set edits in place, in order, including new sets. Edits for sets or exercises that are gone
 * are ignored, and so are added exercises, which only the client's phone can build. Returns the ids of
 * sets that changed or were added.
 */
export function applyEdits(items: { id: string; sets: SetRow[] }[], edits: LiveSetEdit[], userId: string): string[] {
  const byId = new Map(items.flatMap((it) => it.sets.map((s) => [s.id, s] as const)));
  const changed = new Set<string>();
  for (const e of edits) {
    if (!e.set_id) continue;
    if (e.item_id && !byId.has(e.set_id)) {
      const it = items.find((x) => x.id === e.item_id);
      if (!it) continue;
      const added = newSet({ id: e.set_id, itemId: it.id, userId, sets: it.sets, weight_kg: e.weight_kg ?? 0, reps: e.reps ?? 1 });
      it.sets.push(added);
      byId.set(added.id, added);
      changed.add(added.id);
      continue;
    }
    const s = byId.get(e.set_id);
    if (!s) continue;
    const weight = e.weight_kg ?? s.weight_kg;
    const reps = e.reps ?? s.reps;
    if (weight === s.weight_kg && reps === s.reps) continue;
    s.weight_kg = weight;
    s.reps = reps;
    changed.add(s.id);
  }
  return [...changed];
}

/** A set that goes after the ones already there. */
export function newSet(p: { id: string; itemId: string; userId: string; sets: SetRow[]; weight_kg: number; reps: number }): SetRow {
  return {
    id: p.id,
    session_exercise_id: p.itemId,
    user_id: p.userId,
    set_number: (p.sets[p.sets.length - 1]?.set_number ?? 0) + 1,
    weight_kg: p.weight_kg,
    reps: p.reps,
    set_type: "working",
    is_completed: false,
    completed_at: null,
    notes: null,
  };
}

/** Later, untouched sets that a new weight on `st` carries forward to: same rule as on the client's own screen. */
export function carryTargets(sets: SetRow[], st: SetRow): SetRow[] {
  if (st.is_completed) return [];
  return sets.slice(sets.indexOf(st) + 1).filter((x) => !x.is_completed && !x.completed_at && x.weight_kg === st.weight_kg);
}
