import { tr } from "./i18n.ts";
import type { SetTarget } from "./types";

/** Epley estimate. Only meaningful for 1–12 reps; returns null otherwise. */
export function e1rm(weightKg: number, reps: number): number | null {
  if (reps < 1 || reps > 12 || weightKg <= 0) return null;
  if (reps === 1) return weightKg;
  return weightKg * (1 + reps / 30);
}

export interface PR {
  kind: "weight" | "e1rm" | "reps";
  label: string;
  weight_kg: number;
  reps: number;
  value: number;
}

export interface RecordSummary {
  heaviest: { weight_kg: number; reps: number; date: string } | null;
  bestE1rm: { value: number; weight_kg: number; reps: number; date: string } | null;
  /** Best reps at each weight (kg, 3dp key). */
  repsAtWeight: Map<string, { reps: number; date: string }>;
}

export interface DatedSet extends SetTarget {
  date: string;
}

export function summarize(sets: DatedSet[]): RecordSummary {
  let heaviest: RecordSummary["heaviest"] = null;
  let bestE1rm: RecordSummary["bestE1rm"] = null;
  const repsAtWeight = new Map<string, { reps: number; date: string }>();
  for (const s of sets) {
    if (s.reps <= 0) continue;
    if (!heaviest || s.weight_kg > heaviest.weight_kg || (s.weight_kg === heaviest.weight_kg && s.reps > heaviest.reps)) {
      heaviest = { weight_kg: s.weight_kg, reps: s.reps, date: s.date };
    }
    const e = e1rm(s.weight_kg, s.reps);
    if (e !== null && (!bestE1rm || e > bestE1rm.value)) bestE1rm = { value: e, weight_kg: s.weight_kg, reps: s.reps, date: s.date };
    const k = s.weight_kg.toFixed(3);
    const cur = repsAtWeight.get(k);
    if (!cur || s.reps > cur.reps) repsAtWeight.set(k, { reps: s.reps, date: s.date });
  }
  return { heaviest, bestE1rm, repsAtWeight };
}

/** Records set today compared with all prior history (both lists = completed working sets). */
export function detectPRs(today: SetTarget[], prior: SetTarget[]): PR[] {
  const prs: PR[] = [];
  if (!today.length) return prs;
  const valid = today.filter((s) => s.reps > 0);
  if (!valid.length) return prs;
  const priorValid = prior.filter((s) => s.reps > 0);
  if (!priorValid.length) return prs; // First session isn't a "record" worth celebrating.

  const top = valid.reduce((a, b) => (b.weight_kg > a.weight_kg || (b.weight_kg === a.weight_kg && b.reps > a.reps) ? b : a));
  const priorTop = Math.max(...priorValid.map((s) => s.weight_kg));
  if (top.weight_kg > priorTop && top.weight_kg > 0) prs.push({ kind: "weight", label: tr`Heaviest weight`, weight_kg: top.weight_kg, reps: top.reps, value: top.weight_kg });

  let bestToday: { v: number; s: SetTarget } | null = null;
  for (const s of valid) {
    const v = e1rm(s.weight_kg, s.reps);
    if (v !== null && (!bestToday || v > bestToday.v)) bestToday = { v, s };
  }
  const priorBest = Math.max(0, ...priorValid.map((s) => e1rm(s.weight_kg, s.reps) ?? 0));
  if (bestToday && priorBest > 0 && bestToday.v > priorBest + 0.01) {
    prs.push({ kind: "e1rm", label: tr`Best estimated 1RM`, weight_kg: bestToday.s.weight_kg, reps: bestToday.s.reps, value: bestToday.v });
  }

  // Rep PR: more reps than ever at this weight or heavier.
  let repPr: SetTarget | null = null;
  for (const s of valid) {
    const priorMax = Math.max(0, ...priorValid.filter((p) => p.weight_kg >= s.weight_kg - 0.001).map((p) => p.reps));
    const hasPriorAtWeight = priorValid.some((p) => p.weight_kg >= s.weight_kg - 0.001);
    if (hasPriorAtWeight && s.reps > priorMax && (!repPr || s.weight_kg > repPr.weight_kg)) repPr = s;
  }
  if (repPr && !prs.some((p) => p.kind === "weight")) prs.push({ kind: "reps", label: tr`Most reps at this weight`, weight_kg: repPr.weight_kg, reps: repPr.reps, value: repPr.reps });
  return prs;
}
