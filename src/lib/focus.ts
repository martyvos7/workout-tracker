/**
 * Strength or hypertrophy, chosen per exercise in the plan. The same lift can be heavy with few reps
 * on one day and lighter with more reps on another, so "last time" is the last time it was done with
 * the same focus. Anything saved before this existed counts as hypertrophy.
 */
import { tr } from "./i18n.ts";
import { epley, workingSets, type HistoryEntry } from "./recommend.ts";
import type { Focus, Prescription, RecommendationSnapshot } from "./types.ts";

/** Rep range (and fixed reps) filled in when you pick a focus. */
export const FOCUS_REPS: Record<Focus, { min: number; max: number; fixed: number }> = {
  strength: { min: 3, max: 6, fixed: 5 },
  hypertrophy: { min: 8, max: 12, fixed: 10 },
};

export const focusOf = (x: { focus?: Focus | null } | null | undefined): Focus => (x?.focus === "strength" ? "strength" : "hypertrophy");
export const focusLabel = (f: Focus) => (f === "strength" ? tr`Strength` : tr`Hypertrophy`);

/** Past sessions split into the ones with this focus and the rest, order kept. */
export function splitHistory(all: HistoryEntry[], focus: Focus): { same: HistoryEntry[]; other: HistoryEntry[] } {
  return { same: all.filter((h) => focusOf(h) === focus), other: all.filter((h) => focusOf(h) !== focus) };
}

/**
 * First session with this focus: a starting weight worked out from the last session with the other
 * one (estimated 1RM, one rep in reserve at the top of the range, rounded down to a loadable step).
 * Null when there is nothing to work from, such as bodyweight sets.
 */
export function firstFocusSession(input: { focus: Focus; prescription: Omit<Prescription, "rest_seconds">; other: HistoryEntry[]; fmt: (kg: number) => string; now?: Date }): RecommendationSnapshot | null {
  const { focus, prescription: p, fmt } = input;
  if (p.progression_mode === "manual") return null;
  const last = input.other.map((h) => workingSets(h.sets)).find((s) => s.length > 0);
  const best = last?.reduce((a, b) => (epley(b.weight_kg, b.reps) > epley(a.weight_kg, a.reps) ? b : a));
  if (!best || best.weight_kg <= 0) return null;
  const inc = p.increment_kg > 0 ? p.increment_kg : 2.5;
  const w = Math.round(Math.floor(epley(best.weight_kg, best.reps) / (1 + Math.min(p.max_reps + 1, 20) / 30) / inc + 1e-9) * inc * 1000) / 1000;
  if (w <= 0) return null;
  const reps = Math.round((p.min_reps + p.max_reps) / 2);
  const title = focus === "strength" ? tr`First strength session` : tr`First hypertrophy session`;
  return {
    state: "new",
    title,
    message: tr`Start around ${fmt(w)} for ${reps} reps and adjust if it feels off.`,
    reason: tr`Worked out from your best recent set (${fmt(best.weight_kg)} × ${best.reps}). From next time, it compares with this session.`,
    targets: Array.from({ length: p.target_sets }, () => ({ weight_kg: w, reps })),
    based_on: null,
    prescription: { target_sets: p.target_sets, min_reps: p.min_reps, max_reps: p.max_reps, progression_mode: p.progression_mode, increment_kg: p.increment_kg },
    generated_at: (input.now ?? new Date()).toISOString(),
  };
}
