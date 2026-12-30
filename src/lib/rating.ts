/**
 * Strict workout ratings. Each exercise in a session scores 0–100:
 *  - up to 50 for hitting the targets you were set (the engine's per-set targets when recorded,
 *    otherwise the plan's sets x minimum reps, which is easier so it's capped lower),
 *  - up to 50 for beating the last time you did that exercise (top set and total work).
 * Skipped exercises score 0. The session score is the average, graded harshly.
 * Cardio (time-based bouts, no weight/reps) has no targets or progress semantics and is ignored.
 */
import { tr } from "./i18n.ts";
import type { Focus } from "./types.ts";
import { freshEquivalent } from "./prefatigue.ts";

export interface RateSet {
  weight_kg: number;
  reps: number;
  set_type: string;
  is_completed: boolean;
  set_number: number;
  /** Cardio bouts carry a duration and log 0 kg × 0 reps. */
  duration_sec?: number | null;
}

export interface RateExercise {
  exercise_id: string;
  /** Strength sessions are only compared with strength sessions (missing = hypertrophy). */
  focus?: Focus;
  status: string;
  target_sets: number | null;
  min_reps: number | null;
  targets: { weight_kg: number; reps: number }[] | null;
  sets: RateSet[];
  /** Set when the caller knows the exercise is cardio; otherwise inferred from the sets. */
  cardio?: boolean;
  /** Marked "felt hard" while logging (used by deload advice). */
  felt_hard?: boolean | null;
  /** Extra fatigue from doing it out of order; progress is judged as if fresh. */
  fatigue_pct?: number | null;
}

export interface RateSession {
  id: string;
  started_at: string;
  status: string;
  /** Same exercise on the same plan day is compared first (Upper's bench isn't Push's bench). */
  workout_day_id?: string | null;
  /** Deload days aren't rated and never become "last time". */
  is_deload?: boolean | null;
  /** Set by the trainer; shown instead of the calculated score. */
  trainer_score?: number | null;
  exercises: RateExercise[];
}

export type Trend = "up" | "same" | "down" | "new";
export type Grade = "S" | "A" | "B" | "C" | "D" | "F";

export interface ExerciseRating {
  exercise_id: string;
  score: number;
  targetHit: number; // sets that met target
  targetTotal: number;
  trend: Trend;
  skipped: boolean;
}

export interface Rating {
  score: number;
  grade: Grade;
  label: string;
  exercises: ExerciseRating[];
}

const TARGET_PTS = 50;
const PROGRESS_PTS = 50;
/** Without the engine's exact targets, "min reps on every set" is too easy to earn full marks. */
const FALLBACK_TARGET_CAP = 0.85;

const strength = (w: number, r: number) => (w > 0 ? w * (1 + Math.min(r, 15) / 30) : r);
const work = (w: number, r: number) => (w > 0 ? w * r : r);

const working = (sets: RateSet[]) =>
  sets.filter((s) => s.is_completed && s.set_type !== "warmup" && s.reps > 0).sort((a, b) => a.set_number - b.set_number);

/** Cardio: flagged, or every completed non-warm-up set is a timed bout with no weight or reps. */
export function isCardioExercise(ex: RateExercise): boolean {
  if (ex.cardio) return true;
  const done = (ex.sets ?? []).filter((s) => s.is_completed && s.set_type !== "warmup");
  return done.length > 0 && done.every((s) => s.weight_kg === 0 && s.reps === 0 && (s.duration_sec ?? 0) > 0);
}

export function gradeFor(score: number): { grade: Grade; label: string } {
  if (score >= 94) return { grade: "S", label: tr`Beast mode` };
  if (score >= 84) return { grade: "A", label: tr`Strong` };
  if (score >= 70) return { grade: "B", label: tr`Solid` };
  if (score >= 56) return { grade: "C", label: tr`Average` };
  if (score >= 40) return { grade: "D", label: tr`Under par` };
  return { grade: "F", label: tr`Off day` };
}

function targetScore(ex: RateExercise, done: RateSet[]): { pts: number; hit: number; total: number } {
  const t = ex.targets?.filter((x) => x.reps > 0) ?? [];
  if (t.length) {
    let sum = 0;
    let hit = 0;
    t.forEach((tg, i) => {
      const s = done[i];
      if (!s) return;
      if (s.weight_kg >= tg.weight_kg - 0.01 && s.reps >= tg.reps) {
        sum += 1;
        hit += 1;
      } else {
        // Strict: shortfalls are punished hard (cubed).
        sum += Math.min(1, strength(s.weight_kg, s.reps) / strength(tg.weight_kg, tg.reps)) ** 3;
      }
    });
    return { pts: (TARGET_PTS * sum) / t.length, hit, total: t.length };
  }
  const total = Math.max(1, ex.target_sets ?? done.length);
  const min = Math.max(1, ex.min_reps ?? 1);
  let sum = 0;
  let hit = 0;
  for (let i = 0; i < total; i++) {
    const s = done[i];
    if (!s) continue;
    if (s.reps >= min) {
      sum += 1;
      hit += 1;
    } else sum += (s.reps / min) ** 2;
  }
  return { pts: (TARGET_PTS * FALLBACK_TARGET_CAP * sum) / total, hit, total };
}

function progressScore(done: RateSet[], prev: RateSet[] | undefined): { pts: number; trend: Trend } {
  if (!prev?.length) return { pts: 30, trend: "new" };
  const best = Math.max(...done.map((s) => strength(s.weight_kg, s.reps)));
  const prevBest = Math.max(...prev.map((s) => strength(s.weight_kg, s.reps)));
  const vol = done.reduce((a, s) => a + work(s.weight_kg, s.reps), 0);
  const prevVol = prev.reduce((a, s) => a + work(s.weight_kg, s.reps), 0);
  const d = prevBest > 0 ? best / prevBest - 1 : 0;
  const v = prevVol > 0 ? vol / prevVol - 1 : 0;
  const held = d >= -0.001;
  if (held && (d >= 0.025 || v >= 0.06)) return { pts: 50, trend: "up" };
  if (held && (d >= 0.01 || v >= 0.03)) return { pts: 45, trend: "up" };
  if (held && (d > 0.001 || v > 0.005)) return { pts: 38, trend: "up" };
  if (d >= -0.005 && v >= -0.02) return { pts: 26, trend: "same" };
  if (d >= -0.03 && v >= -0.1) return { pts: 12, trend: "down" };
  return { pts: 0, trend: "down" };
}

function freshDone(done: RateSet[], pct: number | null | undefined): RateSet[] {
  if (!pct) return done;
  const eq = freshEquivalent(done, pct);
  return done.map((s, i) => ({ ...s, reps: eq[i].reps }));
}

/** Rates every completed session, comparing each exercise with its previous appearance (with the same focus). */
export function rateSessions(sessions: RateSession[]): Map<string, Rating> {
  const out = new Map<string, Rating>();
  const last = new Map<string, RateSet[]>();
  const ordered = [...sessions].filter((s) => s.exercises).sort((a, b) => a.started_at.localeCompare(b.started_at));
  for (const s of ordered) {
    if (s.status !== "completed" || s.is_deload) continue;
    const rated: ExerciseRating[] = [];
    const seen: [string, RateSet[]][] = [];
    for (const ex of s.exercises) {
      if (isCardioExercise(ex)) continue;
      const lift = `${ex.exercise_id}:${ex.focus ?? "hypertrophy"}`;
      const done = working(ex.sets ?? []);
      if (!done.length) {
        // Planned but nothing logged counts against you; an empty extra row doesn't.
        if (ex.status === "skipped" || (ex.target_sets ?? 0) > 0)
          rated.push({ exercise_id: ex.exercise_id, score: 0, targetHit: 0, targetTotal: ex.targets?.length || ex.target_sets || 0, trend: "down", skipped: true });
        continue;
      }
      const tg = targetScore(ex, done);
      // Targets were already lowered for pre-fatigue; "vs last time" compares fresh-equivalents.
      const fresh = freshDone(done, ex.fatigue_pct);
      const pr = progressScore(fresh, (s.workout_day_id && last.get(`${s.workout_day_id}:${lift}`)) || last.get(lift));
      rated.push({ exercise_id: ex.exercise_id, score: Math.round(tg.pts + pr.pts), targetHit: tg.hit, targetTotal: tg.total, trend: pr.trend, skipped: false });
      seen.push([lift, fresh]);
    }
    seen.forEach(([id, d]) => {
      last.set(id, d);
      if (s.workout_day_id) last.set(`${s.workout_day_id}:${id}`, d);
    });
    if (!rated.length || rated.every((r) => r.skipped)) continue;
    const score = Math.round(rated.reduce((a, r) => a + r.score, 0) / rated.length);
    out.set(s.id, { score, ...gradeFor(score), exercises: rated });
  }
  return out;
}

/** The scores people see: the calculated ones, with the trainer's own score where they set one. */
export function shownRatings(sessions: RateSession[]): Map<string, Rating> {
  const out = rateSessions(sessions);
  for (const s of sessions) {
    if (s.trainer_score == null || s.status !== "completed") continue;
    out.set(s.id, { score: s.trainer_score, ...gradeFor(s.trainer_score), exercises: out.get(s.id)?.exercises ?? [] });
  }
  return out;
}

export const GRADE_STYLE: Record<Grade, string> = {
  S: "bg-gradient-to-br from-[#ff6b5e] via-[#ef233c] to-[#a4161a] text-white",
  A: "bg-accent text-black",
  B: "bg-accent/25 text-accent",
  C: "bg-surface-2 text-ink",
  D: "bg-[#f59e0b]/20 text-[#f59e0b]",
  F: "bg-[#ef4444]/20 text-[#ef4444]",
};

/** Text colour for the score number. */
export const RATING_TEXT: Record<Grade, string> = {
  S: "bg-gradient-to-br from-[#ff6b5e] via-[#ef233c] to-[#a4161a] bg-clip-text text-transparent",
  A: "text-accent",
  B: "text-accent/80",
  C: "text-ink",
  D: "text-[#f59e0b]",
  F: "text-[#ef4444]",
};
