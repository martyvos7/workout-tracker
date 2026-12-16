/**
 * Progressive overload recommendation engine.
 *
 * Deterministic and explainable by design (spec §4). Given an exercise's active
 * prescription and its recent completed history, it returns a suggested target
 * for today plus a plain-English explanation. It never forces anything: the UI
 * pre-fills these targets and the user can change every number.
 */
import type { Prescription, RecommendationSnapshot, RecommendationState, SetTarget, SetType } from "./types";

export interface HistorySet {
  weight_kg: number;
  reps: number;
  set_type: SetType;
  is_completed: boolean;
}

export interface HistoryEntry {
  /** ISO date the session started. */
  date: string;
  felt_hard: boolean;
  hold_load: boolean;
  sets: HistorySet[];
}

export interface RecommendInput {
  prescription: Omit<Prescription, "rest_seconds">;
  /** Most recent first. May include entries with no completed working sets; they are ignored. */
  history: HistoryEntry[];
  /** Consecutive notable regressions needed before suggesting a reduction. 0 disables it. */
  regressionsBeforeReduce: number;
  /** Formats a kg value for messages in the user's units, e.g. "80 kg". */
  fmt: (kg: number) => string;
  now?: Date;
}

/** Only completed working sets count. Warm-ups, drops and partials never trigger the overload rule. */
export function workingSets(sets: HistorySet[]): SetTarget[] {
  return sets
    .filter((s) => s.is_completed && s.set_type === "working" && s.reps > 0)
    .map((s) => ({ weight_kg: Number(s.weight_kg), reps: s.reps }));
}

function volume(sets: SetTarget[]): number {
  // Use |weight| so assisted (negative) loads still compare sensibly; fall back to reps for bodyweight.
  const v = sets.reduce((a, s) => a + Math.abs(s.weight_kg) * s.reps, 0);
  return v > 0 ? v : sets.reduce((a, s) => a + s.reps, 0);
}

function maxWeight(sets: SetTarget[]): number {
  return sets.reduce((m, s) => Math.max(m, s.weight_kg), -Infinity);
}

/** A "notable" regression: no load increase and working volume down at least 10%. */
export function isRegression(current: SetTarget[], previous: SetTarget[]): boolean {
  if (!current.length || !previous.length) return false;
  if (maxWeight(current) > maxWeight(previous)) return false;
  return volume(current) < volume(previous) * 0.9;
}

function uniformWeight(sets: SetTarget[]): number | null {
  if (!sets.length) return null;
  const w = sets[0].weight_kg;
  return sets.every((s) => Math.abs(s.weight_kg - w) < 0.001) ? w : null;
}

function roundKg(kg: number): number {
  return Math.round(kg * 1000) / 1000;
}

function repsPhrase(targets: SetTarget[]): string {
  const reps = targets.map((t) => t.reps);
  if (reps.every((r) => r === reps[0])) return `${reps[0]} reps on each set`;
  return `${reps.join(", ")} reps`;
}

function weightPhrase(sets: SetTarget[], fmt: (kg: number) => string): string {
  const u = uniformWeight(sets);
  if (u !== null) return fmt(u);
  return `your set weights (top ${fmt(maxWeight(sets))})`;
}

export function recommend(input: RecommendInput): RecommendationSnapshot {
  const { prescription: p, fmt } = input;
  const generated_at = (input.now ?? new Date()).toISOString();
  const entries = input.history
    .map((h) => ({ ...h, working: workingSets(h.sets) }))
    .filter((h) => h.working.length > 0);

  const snap = (
    state: RecommendationState,
    title: string,
    message: string,
    reason: string,
    targets: SetTarget[],
  ): RecommendationSnapshot => ({
    state,
    title,
    message,
    reason,
    targets,
    based_on: entries[0] ? { date: entries[0].date, sets: entries[0].working } : null,
    prescription: {
      target_sets: p.target_sets,
      min_reps: p.min_reps,
      max_reps: p.max_reps,
      progression_mode: p.progression_mode,
      increment_kg: p.increment_kg,
    },
    generated_at,
  });

  if (p.progression_mode === "manual") {
    const last = entries[0]?.working ?? [];
    return snap("manual", "Manual mode", "No automatic recommendation. Use your own target.", "Progression is set to manual for this exercise.", last.slice(0, p.target_sets));
  }

  if (!entries.length) {
    return snap(
      "new",
      "No history yet",
      "No previous data. Choose a comfortable starting weight and log your sets.",
      "There are no completed working sets for this exercise yet.",
      [],
    );
  }

  const last = entries[0];
  const lastSets = last.working;
  const prescribed = lastSets.slice(0, p.target_sets);
  const topReps = p.max_reps;
  const enoughSets = lastSets.length >= p.target_sets;
  const allAtTop = enoughSets && prescribed.every((s) => s.reps >= topReps);

  // Fill a full set list at the last-used weights (missing sets copy the last set).
  const base: SetTarget[] = Array.from({ length: p.target_sets }, (_, i) => {
    const src = prescribed[i] ?? prescribed[prescribed.length - 1];
    return { weight_kg: src.weight_kg, reps: prescribed[i] ? src.reps : Math.max(p.min_reps, Math.min(src.reps, p.max_reps)) };
  });

  // 1) Ready to increase.
  if (allAtTop && !last.felt_hard && !last.hold_load) {
    const targets = prescribed.map((s) => ({ weight_kg: roundKg(s.weight_kg + p.increment_kg), reps: p.progression_mode === "fixed" ? p.max_reps : p.min_reps }));
    const msg =
      p.progression_mode === "fixed"
        ? `You hit ${p.max_reps} reps on every set. Try ${weightPhrase(targets, fmt)} next.`
        : `You reached ${p.max_reps} reps on every set. Try ${weightPhrase(targets, fmt)} and aim for at least ${p.min_reps} reps per set.`;
    return snap("increase", "Ready to increase", msg, `All ${p.target_sets} prescribed sets reached the top of the ${p.min_reps}–${p.max_reps} range last time, so add one increment (${fmt(p.increment_kg)}).`, targets);
  }

  // 2) User asked to hold, or marked it unusually hard.
  if (last.hold_load || (allAtTop && last.felt_hard)) {
    const why = last.hold_load ? "You chose to hold the load last session." : "You reached the top of the range but marked it as unusually hard.";
    return snap("repeat", "Repeat target", `Repeat ${weightPhrase(prescribed, fmt)} and aim to match or beat last time.`, why, base);
  }

  // 3) Regressions: cautious reduction only after a configurable streak; one bad day = repeat.
  let streak = 0;
  for (let i = 0; i + 1 < entries.length; i++) {
    if (isRegression(entries[i].working, entries[i + 1].working)) streak++;
    else break;
  }
  if (input.regressionsBeforeReduce > 0 && streak >= input.regressionsBeforeReduce) {
    return snap(
      "reduce",
      "Consider reducing",
      `Performance dropped notably. Consider repeating ${weightPhrase(prescribed, fmt)} or reducing by ${fmt(p.increment_kg)}; check recovery and technique.`,
      `Volume fell by 10% or more for ${streak} sessions in a row without a load increase.`,
      base,
    );
  }
  if (streak >= 1) {
    // Aim to get back to the better previous performance at the same load.
    const prev = entries[1].working.slice(0, p.target_sets);
    const targets = base.map((t, i) => ({ weight_kg: t.weight_kg, reps: Math.min(p.max_reps, Math.max(t.reps, prev[i]?.reps ?? t.reps)) }));
    return snap("repeat", "Repeat target", `Repeat ${weightPhrase(prescribed, fmt)} and aim to match or beat last time.`, "Last session was below the one before. One off day isn't a trend, so keep the load.", targets);
  }

  // 4) Fixed reps: repeat until every set hits the target.
  if (p.progression_mode === "fixed") {
    const targets = base.map((t) => ({ weight_kg: t.weight_kg, reps: p.max_reps }));
    return snap("repeat", "Repeat target", `Repeat ${weightPhrase(prescribed, fmt)} for ${p.target_sets} × ${p.max_reps}.`, `Not every set reached ${p.max_reps} reps yet.`, targets);
  }

  // 5) Double progression: build reps. Add one total rep to the weakest set below the top.
  const targets = base.map((t) => ({ ...t }));
  if (enoughSets) {
    let idx = -1;
    for (let i = 0; i < targets.length; i++) {
      if (targets[i].reps < p.max_reps && (idx === -1 || targets[i].reps < targets[idx].reps)) idx = i;
    }
    if (idx >= 0) targets[idx].reps += 1;
  }
  const reason = enoughSets
    ? `Last time: ${prescribed.map((s) => s.reps).join(", ")} reps. Keep the load and add a rep until every set reaches ${p.max_reps}.`
    : `Only ${lastSets.length} of ${p.target_sets} prescribed sets were completed last time, so no weight increase yet.`;
  return snap("build", "Build reps", `Stay at ${weightPhrase(prescribed, fmt)}. Aim for ${repsPhrase(targets)}.`, reason, targets);
}
