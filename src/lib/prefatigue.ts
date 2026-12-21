/**
 * Pre-fatigue: when a busy gym forces you to do exercises out of order (e.g. cable flys before
 * incline press because the machine is taken), the later lift starts with tired muscles.
 *
 * 1. Today: we compare how much work already hit this exercise's muscles with what normally
 *    comes before it in the plan. The extra work becomes a small "fatigue %" and the targets for
 *    this exercise are lowered to match: reps first, a lighter weight only if reps would fall
 *    below the bottom of the range. Hitting the adjusted target is a full-marks session.
 * 2. Next time: the engine reads that fatigue % and judges the session as if you'd been fresh
 *    (see freshEquivalent). Beat the adjusted target and you still progress; fall short and the
 *    session is ignored instead of counting as a regression. So you're never punished, but
 *    overload keeps going.
 *
 * Model: Epley e1RM. A fatigue of f means today's e1RM ≈ fresh e1RM × (1 − f). Each overlapping
 * hard set costs less than the one before (diminishing), capped at MAX_FATIGUE.
 */
import { tr, trExercise } from "./i18n.ts";
import { epley, predictReps } from "./recommend.ts";
import type { SetTarget } from "./types.ts";

/** Most fatigue ever assumed (as a fraction of e1RM). */
export const MAX_FATIGUE = 0.15;
/** Sets-equivalent scale: ~3 direct sets ≈ 7%, ~6 ≈ 10%. */
const SCALE = 5;
/** Below this the adjustment would be lost in rounding, so it isn't applied. */
export const MIN_APPLY = 0.02;

export interface PriorExercise {
  name: string;
  muscle_groups: string[];
  /** Completed working sets (or planned sets for the baseline). */
  sets: number;
}

export interface FatigueInfo {
  /** Extra fatigue vs the normal plan order, 0–MAX_FATIGUE. */
  pct: number;
  /** Overlapping sets-equivalent done before this exercise today. */
  units: number;
  /** Sets-equivalent normally done before it (plan order). */
  baseline: number;
  /** Exercises that caused the extra fatigue, for the message. */
  after: string[];
  /** The user chose to keep their fresh targets anyway. */
  off?: boolean;
}

const norm = (m: string[]) => m.map((x) => x.toLowerCase().trim()).filter(Boolean);

/**
 * How much one set of `other` tires the muscles of `target` (0–1). The first muscle listed is
 * the primary mover.
 *  - same primary muscle (flys → incline press): 1
 *  - other works target's primary as a helper (bench → triceps pushdown): 0.5
 *  - other's primary is a helper of target (flys → dips, pushdowns → bench): 0.35
 *  - only helpers overlap: 0.15
 */
export function overlap(target: string[], other: string[]): number {
  const t = norm(target);
  const o = norm(other);
  if (!t.length || !o.length) return 0;
  if (t[0] === o[0]) return 1;
  if (o.includes(t[0])) return 0.5;
  if (t.includes(o[0])) return 0.35;
  if (o.some((m) => t.includes(m))) return 0.15;
  return 0;
}

export function fatigueUnits(target: string[], prior: PriorExercise[]): number {
  return prior.reduce((a, p) => a + overlap(target, p.muscle_groups) * Math.max(0, p.sets), 0);
}

/** Fatigue fraction for a sets-equivalent amount of prior work. */
export const fatigueOf = (units: number) => MAX_FATIGUE * (1 - Math.exp(-Math.max(0, units) / SCALE));

/** Compare today's prior work with the plan's normal order. */
export function assessFatigue(target: string[], doneBefore: PriorExercise[], baseline: number): FatigueInfo {
  const units = Math.round(fatigueUnits(target, doneBefore) * 100) / 100;
  const raw = fatigueOf(units) - fatigueOf(baseline);
  const pct = raw >= MIN_APPLY ? Math.round(raw * 1000) / 1000 : 0;
  const after = pct
    ? doneBefore
        .map((p) => ({ name: p.name, w: overlap(target, p.muscle_groups) * p.sets }))
        .filter((x) => x.w > 0)
        .sort((a, b) => b.w - a.w)
        .slice(0, 2)
        .map((x) => x.name)
    : [];
  return { pct, units, baseline: Math.round(baseline * 100) / 100, after };
}

/** Reps you'd get at weight w when your e1RM (from w × reps) is scaled by `factor`. Weight cancels out. */
function scaledReps(reps: number, factor: number): number {
  return 30 * ((1 + Math.min(reps, 20) / 30) * factor - 1);
}

/**
 * Lower targets for a fatigue of `pct`. Weight is kept so the muscles still get the same
 * tension; reps come down. If reps would land under the range, step the weight down (at most
 * ~10%) so you're back inside it.
 */
export function fatiguedTargets(targets: SetTarget[], pct: number, p: { min_reps: number; increment_kg: number }): SetTarget[] {
  if (pct <= 0) return targets.map((t) => ({ ...t }));
  const f = 1 - pct;
  return targets.map((t) => {
    if (t.reps <= 0) return { ...t };
    const reps = Math.max(1, Math.min(t.reps, Math.round(scaledReps(t.reps, f))));
    if (reps >= p.min_reps || t.weight_kg <= 0 || p.increment_kg <= 0) return { weight_kg: t.weight_kg, reps: Math.max(Math.min(reps, t.reps), 1) };
    const e1 = epley(t.weight_kg, t.reps) * f;
    let best: SetTarget = { weight_kg: t.weight_kg, reps };
    for (let k = 1; k <= 4; k++) {
      const w = Math.round((t.weight_kg - k * p.increment_kg) * 1000) / 1000;
      if (w <= 0 || w < t.weight_kg * 0.9 - 1e-9) break;
      best = { weight_kg: w, reps: Math.min(t.reps, Math.max(1, Math.round(predictReps(e1, w)))) };
      if (best.reps >= p.min_reps) break;
    }
    return best;
  });
}

/**
 * What a pre-fatigued set is worth fresh: the reps you'd have managed at the same weight.
 * Rounded down so it never inflates progress, and at most +4 reps per set.
 */
export function freshEquivalent(sets: SetTarget[], pct: number): SetTarget[] {
  if (!pct || pct <= 0) return sets;
  const f = 1 / (1 - Math.min(pct, MAX_FATIGUE));
  return sets.map((s) => (s.reps <= 0 ? s : { weight_kg: s.weight_kg, reps: Math.min(s.reps + 4, Math.max(s.reps, Math.floor(scaledReps(s.reps, f) + 1e-9))) }));
}

export function fatigueLine(info: FatigueInfo): string {
  const who = info.after.length ? tr`after ${info.after.map(trExercise).join(tr` and `)}` : tr`after other work on the same muscles`;
  return tr`Pre-fatigued ${who}: targets lowered about ${Math.round(info.pct * 100)}%.`;
}
