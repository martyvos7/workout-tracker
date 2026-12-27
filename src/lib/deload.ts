/**
 * Smart deload days.
 *
 * 1. `deloadAdvice` reads your recent workouts and decides whether to SUGGEST a deload day (the
 *    person accepts or declines it on Today). Deloads come every 4–8 weeks of training: always
 *    offered by week 8, and from week 4 only when fatigue signals show up:
 *      - Block length: consecutive weeks with 2+ workouts since your last deload or break. A week
 *        off already works as a deload, so it resets the count.
 *      - Stalls: lifts whose best estimated 1RM hasn't improved in their last 3 sessions.
 *      - Workout scores trending down (last 3 vs the 5 before, same scoring as History).
 *      - Exercises you've flagged as "felt hard" in the last 2 weeks.
 *    Fresh lifters, people back from a break and anyone who deloaded in the last 10 days are left alone.
 *
 * 2. `deloadPrescription` turns an exercise's normal targets into deload targets, following the
 *    usual deload guidance:  sets 3–4 -> 1–2, weight 100% -> 70–85%, reps in reserve 0–2 -> 4–5,
 *    never to failure. Compounds drop to 75%, isolation lifts to 80%, and reps are set so you
 *    finish each set with about 5 left (never more reps than last time). Bodyweight work keeps
 *    the same set cut and stops 4–5 reps short of last time.
 *
 * Deload workouts never count as "last time" for the overload engine, ratings or stall checks, so
 * your next normal session picks up where you left off.
 */
import { tr } from "./i18n.ts";
import { epley, predictReps, workingSets, type ExerciseTraits, type HistoryEntry } from "./recommend.ts";
import { rateSessions, type RateSession } from "./rating.ts";
import type { Prescription, RecommendationSnapshot, SetTarget } from "./types";

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------
export type DeloadSession = RateSession;

export interface DeloadAdvice {
  /** "due": suggest a deload. "overdue": suggest it, with stronger wording. */
  level: "none" | "due" | "overdue";
  /** Fatigue points (stalls, score drop, felt hard). */
  score: number;
  /** Short, plain reasons, strongest first. */
  reasons: string[];
  /** Training weeks in a row (2+ workouts each) since the last deload or week off. */
  weeks: number;
  stalled: number;
  lifts: number;
}

const DAY = 86400000;
const NONE = (weeks = 0, stalled = 0, lifts = 0): DeloadAdvice => ({ level: "none", score: 0, reasons: [], weeks, stalled, lifts });

/** Monday (local) of the week, as a day number for easy week arithmetic. */
function weekIndex(iso: string): number {
  const d = new Date(iso);
  // Whole local day number (DST-safe), then +3 so weeks start on Monday (1970-01-01 was a Thursday).
  const dn = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
  return Math.floor((dn + 3) / 7);
}

const strengthOf = (sets: { weight_kg: number; reps: number }[]) => sets.reduce((m, s) => Math.max(m, s.weight_kg > 0 ? epley(s.weight_kg, s.reps) : s.reps), 0);

export function deloadAdvice(all: DeloadSession[], now = new Date()): DeloadAdvice {
  const done = all.filter((s) => s.status === "completed" && new Date(s.started_at).getTime() <= now.getTime()).sort((a, b) => b.started_at.localeCompare(a.started_at));
  const lastDeload = done.find((s) => s.is_deload);
  if (lastDeload && now.getTime() - new Date(lastDeload.started_at).getTime() < 10 * DAY) return NONE();
  const real = done.filter((s) => !s.is_deload);

  // --- Block length -------------------------------------------------------------------------
  const perWeek = new Map<number, number>();
  for (const s of real) perWeek.set(weekIndex(s.started_at), (perWeek.get(weekIndex(s.started_at)) ?? 0) + 1);
  const deloadWeek = lastDeload ? weekIndex(lastDeload.started_at) : -Infinity;
  const thisWeek = weekIndex(now.toISOString());
  let weeks = 0;
  let oldest = thisWeek;
  // The current week may still be filling up, so it counts if it already has 2, and never breaks the run.
  if ((perWeek.get(thisWeek) ?? 0) >= 2 && thisWeek > deloadWeek) weeks++;
  for (let w = thisWeek - 1; w > deloadWeek; w--) {
    if ((perWeek.get(w) ?? 0) >= 2) {
      weeks++;
      oldest = w;
    } else break;
  }
  // Just started, or back from a break: no deload talk yet.
  if (weeks < 4) return NONE(weeks);

  // Only look inside the current block (and at most ~12 weeks back).
  const block = real.filter((s) => {
    const w = weekIndex(s.started_at);
    return w > deloadWeek && w >= oldest;
  });

  // --- Stalled lifts ----------------------------------------------------------------------------
  const byLift = new Map<string, { date: string; best: number }[]>();
  for (const s of block) {
    for (const ex of s.exercises) {
      // Cardio bouts log 0 reps, so they drop out here.
      const sets = ex.sets.filter((x) => x.is_completed && x.set_type === "working" && x.reps > 0);
      if (!sets.length) continue;
      // Heavy and light days of the same lift each have their own trend.
      const lift = `${ex.exercise_id}:${ex.focus ?? "hypertrophy"}`;
      const list = byLift.get(lift) ?? [];
      list.push({ date: s.started_at, best: strengthOf(sets) });
      byLift.set(lift, list);
    }
  }
  let lifts = 0;
  let stalled = 0;
  for (const list of byLift.values()) {
    // Needs 5+ sessions: 3 recent ones to judge against at least 2 before them. Recent = trained in the last 3 weeks.
    if (list.length < 5 || now.getTime() - new Date(list[0].date).getTime() > 21 * DAY) continue;
    lifts++;
    const recent = Math.max(...list.slice(0, 3).map((x) => x.best));
    const before = Math.max(...list.slice(3).map((x) => x.best));
    if (recent <= before * 1.001) stalled++;
  }
  const stallFrac = lifts ? stalled / lifts : 0;

  // --- Scores trending down -----------------------------------------------------------------------
  const ratings = rateSessions(real);
  const scores = block.map((s) => ratings.get(s.id)?.score).filter((x): x is number => x !== undefined);
  let drop = 0;
  if (scores.length >= 6) {
    const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    drop = avg(scores.slice(3, 8)) - avg(scores.slice(0, 3));
  }

  // --- Felt hard ----------------------------------------------------------------------------------
  const recentEx = real.filter((s) => now.getTime() - new Date(s.started_at).getTime() < 14 * DAY).flatMap((s) => s.exercises.filter((e) => e.sets.some((x) => x.is_completed)));
  const hard = recentEx.filter((e) => e.felt_hard).length;
  const hardFrac = recentEx.length ? hard / recentEx.length : 0;

  // --- Decide ------------------------------------------------------------------------------------
  // Deloads come up every 4–8 weeks: by week 8 it's always offered; from week 4 it's offered early
  // when fatigue shows up. It's only ever a suggestion: you accept or decline it on Today.
  const signals: { pts: number; text: string }[] = [];
  if (lifts >= 3 && stallFrac >= 0.5) signals.push({ pts: 2, text: tr`${stalled} of ${lifts} lifts haven't gone up in their last 3 sessions` });
  else if (lifts >= 3 && stallFrac >= 0.3) signals.push({ pts: 1, text: tr`${stalled} of ${lifts} lifts have stalled` });
  if (drop >= 10) signals.push({ pts: 2, text: tr`Your workout scores are trending down` });
  else if (drop >= 6) signals.push({ pts: 1, text: tr`Your workout scores have dipped` });
  if (hard >= 2 && hardFrac >= 0.25) signals.push({ pts: 1, text: tr`${hard} exercises felt unusually hard lately` });
  signals.sort((a, b) => b.pts - a.pts);
  const fatigue = signals.reduce((a, s) => a + s.pts, 0);

  let level: DeloadAdvice["level"] = "none";
  if (weeks >= 8) level = fatigue >= 2 ? "overdue" : "due";
  else if (fatigue >= 2) level = fatigue >= 4 ? "overdue" : "due";
  const blockLine = tr`${weeks} weeks of training since your last break`;
  const reasons = level === "none" ? [] : weeks >= 8 ? [blockLine, ...signals.map((s) => s.text)] : [...signals.map((s) => s.text), blockLine];
  return { level, score: fatigue, reasons, weeks, stalled, lifts };
}

// ---------------------------------------------------------------------------
// Deload targets
// ---------------------------------------------------------------------------
/** Deload sets: 1–2 per exercise (1 when you'd normally do 1–2, otherwise 2). */
export const deloadSets = (n: number) => (n <= 2 ? 1 : 2);

export function deloadPrescription(input: {
  prescription: Omit<Prescription, "rest_seconds">;
  /** Most recent first; deload sessions should already be left out. */
  history: HistoryEntry[];
  exercise?: ExerciseTraits;
  fmt: (kg: number) => string;
  now?: Date;
}): RecommendationSnapshot {
  const p = input.prescription;
  const sets = deloadSets(p.target_sets);
  const last = input.history.map((h) => workingSets(h.sets)).find((w) => w.length > 0);
  const base = { prescription: { ...p, target_sets: sets }, generated_at: (input.now ?? new Date()).toISOString() };
  if (!last) {
    return {
      ...base,
      state: "deload",
      title: tr`Deload`,
      message: (sets === 1 ? tr`Deload: ${sets} easy set.` : tr`Deload: ${sets} easy sets.`),
      reason: tr`No history yet, so pick a light weight and stop every set well before it gets hard.`,
      targets: [],
      based_on: null,
    };
  }
  const based_on = { date: input.history.find((h) => workingSets(h.sets).length)!.date, sets: last };
  const first = last[0];
  const topW = last.reduce((m, s) => Math.max(m, s.weight_kg), 0);

  if (input.exercise?.reps_only || topW <= 0) {
    const reps = Math.max(1, Math.min(Math.round(first.reps * 0.6), first.reps - 4));
    const targets = Array.from({ length: sets }, () => ({ weight_kg: input.exercise?.reps_only ? 0 : first.weight_kg, reps }));
    return {
      ...base,
      state: "deload",
      title: tr`Deload`,
      message: tr`Deload: ${sets} × ${reps}. Easy reps, never to failure.`,
      reason: tr`Last time you did ${first.reps}. Stopping 4–5 reps short with fewer sets lets you recover while keeping the movement sharp.`,
      targets,
      based_on,
    };
  }

  const isolation = input.exercise?.movement_type === "isolation";
  const factor = isolation ? 0.8 : 0.75;
  const inc = p.increment_kg > 0 ? p.increment_kg : 2.5;
  // Round down to a weight you can actually load.
  let w = Math.floor((topW * factor) / inc + 1e-9) * inc;
  // On light loads the step is coarse: round up instead if rounding down falls under 70%.
  if (w < topW * 0.7) w = Math.ceil((topW * factor) / inc - 1e-9) * inc;
  if (w >= topW) w = topW - inc;
  if (w <= 0) w = Math.max(0, topW - inc);
  if (w <= 0) w = topW;
  w = Math.round(w * 1000) / 1000;
  // About 5 reps in reserve at the lighter weight, but never more reps than a normal session.
  const e1rm = last.reduce((m, s) => Math.max(m, epley(s.weight_kg, s.reps)), 0);
  const reps = Math.max(1, Math.min(first.reps, p.max_reps, Math.round(predictReps(e1rm, w) - 5)));
  const targets: SetTarget[] = Array.from({ length: sets }, () => ({ weight_kg: w, reps }));
  const lighter = Math.round((1 - w / topW) * 100);
  return {
    ...base,
    state: "deload",
    title: tr`Deload`,
    message: tr`Deload: ${sets} × ${reps} at ${input.fmt(w)}. Leave 4–5 reps in the tank, never to failure.`,
    reason: tr`${lighter}% lighter than last time's ${input.fmt(topW)} with fewer sets. Easy work keeps your technique sharp while joints and nerves recover, so you come back stronger.`,
    targets,
    based_on,
  };
}
