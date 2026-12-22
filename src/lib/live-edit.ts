/**
 * Live workouts, the part both sides share: what the client's phone posts for the trainer to see,
 * and how the trainer's edits change it.
 */
import type { CardioMetric, SessionExerciseStatus, SetRow } from "./types.ts";

export interface LiveSetEdit {
  set_id: string;
  weight_kg: number | null;
  reps: number | null;
}
/** An edit stored on the server; ids only go up. */
export interface QueuedEdit extends LiveSetEdit {
  id: number;
}

export interface LiveItem {
  id: string;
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
    se: { id: string; increment_kg: number; status: SessionExerciseStatus };
    exercise: { name: string; reps_only: boolean; cardio_metrics?: CardioMetric[] | null };
    sets: SetRow[];
  }[];
}
export function toSnapshot(s: Running): LiveSnapshot {
  return {
    current: s.currentIndex,
    items: s.items.map(({ se, exercise, sets }) => ({
      id: se.id,
      name: exercise.name,
      reps_only: exercise.reps_only,
      cardio_metrics: exercise.cardio_metrics ?? null,
      increment_kg: se.increment_kg,
      status: se.status,
      sets,
    })),
  };
}

/** Applies edits in place, in order. Edits for sets that are gone are ignored. Returns the ids of sets that changed. */
export function applyEdits(items: { sets: SetRow[] }[], edits: LiveSetEdit[]): string[] {
  const byId = new Map(items.flatMap((it) => it.sets.map((s) => [s.id, s] as const)));
  const changed = new Set<string>();
  for (const e of edits) {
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

/** Later, untouched sets that a new weight on `st` carries forward to: same rule as on the client's own screen. */
export function carryTargets(sets: SetRow[], st: SetRow): SetRow[] {
  if (st.is_completed) return [];
  return sets.slice(sets.indexOf(st) + 1).filter((x) => !x.is_completed && !x.completed_at && x.weight_kg === st.weight_kg);
}
