/**
 * Warm-up sets for big compound lifts, ramped up to today's working weight.
 * Pure logic (no React), so it is unit-tested.
 */
import { tr } from "./i18n.ts";

export interface WarmupExercise {
  movement_type: string;
  equipment: string;
  muscle_groups: string[];
  reps_only?: boolean;
  is_bodyweight?: boolean;
  cardio_metrics?: unknown;
}

export interface WarmupSet {
  weight_kg: number;
  reps: number;
}

export interface WarmupPlan {
  sets: WarmupSet[];
  /** Short explanation shown under the suggestion. */
  note: string;
}

const LOWER = ["quads", "glutes", "hamstrings"];

/** Only loaded compound lifts get warm-ups: squats, presses, rows, pulldowns, deadlifts... */
export function needsWarmup(ex: WarmupExercise): boolean {
  if (ex.cardio_metrics) return false;
  if (ex.reps_only || ex.is_bodyweight || ex.equipment === "bodyweight") return false;
  return ex.movement_type === "compound";
}

/** Plate/stack step and the lightest possible load for the equipment. */
function loading(equipment: string, increment: number) {
  if (equipment === "barbell") return { step: 2.5, min: 20 };
  if (equipment === "dumbbell") return { step: 2, min: 2 };
  const step = Math.max(2.5, increment || 2.5);
  return { step, min: step };
}

/** Ramp (fraction of working weight, reps) for 1–5 warm-up sets. */
const RAMPS: Record<number, [number, number][]> = {
  1: [[0.6, 6]],
  2: [[0.5, 8], [0.75, 4]],
  3: [[0.4, 8], [0.6, 5], [0.8, 3]],
  4: [[0.4, 8], [0.55, 5], [0.7, 3], [0.85, 1]],
  5: [[0.3, 10], [0.45, 8], [0.6, 5], [0.75, 3], [0.87, 1]],
};

/** How many warm-ups a fresh lifter needs at this load: heavier and lower-body lifts get more. */
function countFor(kg: number, lower: boolean) {
  const t = lower ? [40, 80, 140] : [30, 60, 100];
  return kg >= t[2] ? 4 : kg >= t[1] ? 3 : kg >= t[0] ? 2 : 1;
}

export function warmupPlan(opts: {
  exercise: WarmupExercise;
  /** Today's first working-set weight (from history-based targets, or what was typed). */
  workingKg: number;
  increment: number;
  /** Warm-up sets logged on this exercise last time (null = no history). */
  lastWarmupCount: number | null;
  /** A muscle this lift uses was already trained earlier in this workout. */
  alreadyWarm: boolean;
}): WarmupPlan | null {
  const { exercise, workingKg: w, increment, lastWarmupCount, alreadyWarm } = opts;
  if (!needsWarmup(exercise)) return null;
  const { step, min } = loading(exercise.equipment, increment);
  const lower = exercise.muscle_groups.some((g) => LOWER.includes(g.toLowerCase()));

  // No working weight yet (first time on this lift): a safe starter ramp.
  if (!(w > 0)) {
    return exercise.equipment === "barbell"
      ? { sets: [{ weight_kg: 20, reps: 10 }], note: tr`Empty bar first. Then add weight in small jumps until it feels moderate, and set that as your working weight.` }
      : { sets: [], note: tr`Start light for 10–12 easy reps, then one medium set of 5. Set your working weight and warm-ups will fill in.` };
  }

  let n = countFor(w, lower);
  // Respect how this person actually warms up, within reason.
  // If they usually do more warm-ups than this, match it (never fewer than the load needs).
  let note = tr`Ramped to today's working weight.`;
  if (lastWarmupCount && lastWarmupCount > n) {
    n = Math.min(5, lastWarmupCount);
    note = tr`Ramped to today's working weight, with as many sets as you did last time.`;
  }
  if (alreadyWarm) {
    n = Math.max(1, n - 2);
    note = tr`Muscles already warm from earlier lifts, so just a quick feeler.`;
  }

  const round = (kg: number) => Math.max(min, Math.round(kg / step) * step);
  // Heavy barbell lifts start on the empty bar, then climb evenly to ~85%.
  const fromBar = exercise.equipment === "barbell" && w >= 60 && !alreadyWarm && n >= 2;
  const ramp: [number, number][] = fromBar
    ? [[20 / w, 10], ...Array.from({ length: n - 1 }, (_, i): [number, number] => {
        const pct = n - 1 === 1 ? 0.7 : 0.5 + (0.35 * i) / (n - 2);
        return [pct, pct < 0.6 ? 6 : pct < 0.75 ? 4 : pct < 0.82 ? 3 : 2];
      })]
    : RAMPS[n];
  const out: WarmupSet[] = [];
  for (const [pct, reps] of ramp) {
    const kg = round(w * pct);
    if (kg >= w) continue;
    if (out.length && kg <= out[out.length - 1].weight_kg) continue;
    out.push({ weight_kg: kg, reps });
  }
  if (!out.length) return null;
  return { sets: out, note };
}
