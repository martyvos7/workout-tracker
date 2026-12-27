/**
 * Progressive overload recommendation engine (v2).
 *
 * Deterministic and explainable (spec §4). Grounded in common evidence-based practice:
 *  - Double progression inside a rep range: build reps first, add load once every working set
 *    reaches the top of the range. Hypertrophy is similar across a wide rep range when sets are
 *    taken close to failure, so adding reps is real progress, not just a waiting room.
 *  - Load jumps are judged *relative* to the current weight. A 2.5 kg jump on an 80 kg bench is
 *    ~3%, but a 2 kg jump on 8 kg lateral raises is 25%. Small isolation lifts therefore progress
 *    mostly through reps and only jump when reps have clearly outgrown the weight.
 *  - Rep-at-load predictions use the Epley e1RM relationship (reps = 30·(e1RM/W − 1)) so a jump is
 *    only suggested when you're predicted to still land inside your rep range.
 *  - Set-to-set drop-off is a fatigue / proximity-to-failure proxy: a big drop means the load is
 *    already demanding, so reps are consolidated before adding weight.
 *  - Momentum: when your estimated 1RM has risen two sessions running, the "push" style allows a
 *    bigger jump (still capped per exercise type).
 *  - One bad day = repeat; reductions need a configurable streak of regressions.
 * The user can always override every number.
 */
import { tr } from "./i18n.ts";
import { freshEquivalent } from "./prefatigue.ts";
import type { Focus, Prescription, RecommendationSnapshot, RecommendationState, SetTarget, SetType } from "./types";

export type ProgressionStyle = "conservative" | "standard" | "push";

export interface HistorySet {
  weight_kg: number;
  reps: number;
  set_type: SetType;
  is_completed: boolean;
  /** Cardio bouts only (weight/reps are 0 there). */
  duration_sec?: number | null;
  distance_km?: number | null;
  speed_kmh?: number | null;
  incline_pct?: number | null;
  level?: number | null;
}

export interface HistoryEntry {
  /** ISO date the session started. */
  date: string;
  felt_hard: boolean;
  hold_load: boolean;
  sets: HistorySet[];
  /** Extra fatigue that session from doing the exercise out of order (0–0.15). */
  fatigue_pct?: number | null;
  /** Strength or hypertrophy that day (missing = hypertrophy). */
  focus?: Focus;
}

export interface ExerciseTraits {
  name?: string;
  movement_type?: "compound" | "isolation" | "other";
  muscle_groups?: string[];
  equipment?: string;
  is_bodyweight?: boolean;
  /** Bodyweight-only: never suggest load, progress by reps. */
  reps_only?: boolean;
  /** Cardio: no load progression; recommend() returns an empty manual snapshot. */
  cardio_metrics?: readonly string[] | null;
}

export interface RecommendInput {
  prescription: Omit<Prescription, "rest_seconds">;
  /** Most recent first. Entries with no completed working sets are ignored. */
  history: HistoryEntry[];
  /** Consecutive notable regressions needed before suggesting a reduction. 0 disables it. */
  regressionsBeforeReduce: number;
  /** Formats a kg value for messages in the user's units, e.g. "80 kg". */
  fmt: (kg: number) => string;
  exercise?: ExerciseTraits;
  style?: ProgressionStyle;
  now?: Date;
}

// ---------------------------------------------------------------------------
// Exercise profiles
// ---------------------------------------------------------------------------
export type ProfileKind = "lower_compound" | "upper_compound" | "large_isolation" | "small_isolation";

export interface ExerciseProfile {
  kind: ProfileKind;
  label: string;
  /** Largest relative load jump in one step for "standard"; push ×1.5, conservative ×0.75. */
  maxJumpPct: number;
  /** Extra reps above the range top required before a "big" relative jump. */
  overshoot: number;
  /** Max number of increments in a single jump. */
  maxSteps: number;
}

const SMALL_MUSCLES = ["shoulders", "biceps", "triceps", "forearms", "calves", "core", "upper back", "abs", "rear delts"];
const LOWER_MUSCLES = ["quads", "glutes", "hamstrings"];

export function exerciseProfile(ex?: ExerciseTraits): ExerciseProfile {
  const muscles = (ex?.muscle_groups ?? []).map((m) => m.toLowerCase());
  if (ex?.movement_type !== "isolation") {
    const lower = muscles.some((m) => LOWER_MUSCLES.includes(m));
    return lower
      ? { kind: "lower_compound", label: tr`a big lower-body lift`, maxJumpPct: 0.05, overshoot: 0, maxSteps: 3 }
      : { kind: "upper_compound", label: tr`an upper-body compound`, maxJumpPct: 0.035, overshoot: 0, maxSteps: 2 };
  }
  const primary = muscles[0];
  const small = !primary || SMALL_MUSCLES.includes(primary);
  return small
    ? { kind: "small_isolation", label: tr`a small isolation lift`, maxJumpPct: 0.08, overshoot: 2, maxSteps: 1 }
    : { kind: "large_isolation", label: tr`an isolation lift`, maxJumpPct: 0.06, overshoot: 1, maxSteps: 2 };
}

const STYLE = {
  conservative: { jumpMult: 0.75, repBuffer: 2, repsPerSet: 0.34, momentumSteps: 0, extraCeiling: 0 },
  standard: { jumpMult: 1, repBuffer: 1, repsPerSet: 0.5, momentumSteps: 0, extraCeiling: 0 },
  push: { jumpMult: 1.5, repBuffer: 0, repsPerSet: 1, momentumSteps: 1, extraCeiling: 1 },
} as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
/** Only completed working sets count. Warm-ups, drops, partials and failure sets never trigger the overload rule. */
export function workingSets(sets: HistorySet[]): SetTarget[] {
  return sets
    .filter((s) => s.is_completed && s.set_type === "working" && s.reps > 0)
    .map((s) => ({ weight_kg: Number(s.weight_kg), reps: s.reps }));
}

/** Epley estimate, used up to 20 reps for higher-rep isolation work. */
export function epley(w: number, reps: number): number {
  if (w <= 0 || reps <= 0) return 0;
  return reps === 1 ? w : w * (1 + Math.min(reps, 20) / 30);
}

/** Inverse Epley: reps you'd expect at weight w given an e1RM. */
export function predictReps(e1rm: number, w: number): number {
  if (w <= 0 || e1rm <= 0) return 0;
  return Math.max(0, 30 * (e1rm / w - 1));
}

function bestE1rm(sets: SetTarget[]): number {
  return sets.reduce((m, s) => Math.max(m, epley(s.weight_kg, s.reps)), 0);
}

function volume(sets: SetTarget[]): number {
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

const roundKg = (kg: number) => Math.round(kg * 1000) / 1000;
const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;

function repsPhrase(targets: SetTarget[]): string {
  const reps = targets.map((t) => t.reps);
  if (reps.every((r) => r === reps[0])) return tr`${reps[0]} reps on each set`;
  return tr`${reps.join(", ")} reps`;
}

function weightPhrase(sets: SetTarget[], fmt: (kg: number) => string): string {
  const u = uniformWeight(sets);
  if (u !== null) return fmt(u);
  return tr`your set weights (top ${fmt(maxWeight(sets))})`;
}

/** Distribute `add` extra reps, weakest sets first, never above `cap`. */
function addReps(base: SetTarget[], add: number, cap: number): SetTarget[] {
  const t = base.map((s) => ({ ...s }));
  for (let n = 0; n < add; n++) {
    let idx = -1;
    for (let i = 0; i < t.length; i++) if (t[i].reps < cap && (idx === -1 || t[i].reps < t[idx].reps)) idx = i;
    if (idx < 0) break;
    t[idx].reps++;
  }
  return t;
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------
export function recommend(input: RecommendInput): RecommendationSnapshot {
  const { prescription: p, fmt } = input;
  const styleName: ProgressionStyle = input.style ?? "standard";
  const style = STYLE[styleName];
  const prof = exerciseProfile(input.exercise);
  const generated_at = (input.now ?? new Date()).toISOString();
  if (input.exercise?.cardio_metrics) {
    // Cardio has no load progression: log time and machine numbers freely.
    return {
      state: "manual",
      title: tr`Cardio`,
      message: tr`Log time and machine settings.`,
      reason: "",
      targets: [],
      based_on: null,
      prescription: { target_sets: p.target_sets, min_reps: p.min_reps, max_reps: p.max_reps, progression_mode: p.progression_mode, increment_kg: p.increment_kg },
      generated_at,
    };
  }
  const raw = input.history.map((h) => ({ ...h, actual: workingSets(h.sets) })).filter((h) => h.actual.length > 0);
  // Pre-fatigued sessions (exercise done out of order) are judged as if you'd been fresh. If even
  // that falls short of the session before, the session is left out: a busy gym isn't a regression.
  const entries = raw
    .map((h) => ({ ...h, working: freshEquivalent(h.actual, h.fatigue_pct ?? 0) }))
    .filter((h, i, all) => {
      if (!h.fatigue_pct) return true;
      const prev = all.slice(i + 1).find((x) => !x.fatigue_pct) ?? all[i + 1];
      return !prev || !isRegression(h.working.slice(0, input.prescription.target_sets), prev.working.slice(0, input.prescription.target_sets));
    });

  const snap = (state: RecommendationState, title: string, message: string, reason: string, targets: SetTarget[]): RecommendationSnapshot => ({
    state,
    title,
    message,
    reason,
    targets,
    based_on: entries[0] ? { date: entries[0].date, sets: entries[0].actual } : null,
    prescription: { target_sets: p.target_sets, min_reps: p.min_reps, max_reps: p.max_reps, progression_mode: p.progression_mode, increment_kg: p.increment_kg },
    generated_at,
  });

  if (p.progression_mode === "manual") {
    return snap("manual", tr`Manual mode`, tr`No automatic recommendation. Use your own target.`, tr`Progression is set to manual for this exercise.`, (entries[0]?.actual ?? []).slice(0, p.target_sets));
  }
  if (!entries.length) {
    return input.exercise?.reps_only
      ? snap("new", tr`No history yet`, tr`No previous data. Do as many clean reps as you can on each set.`, tr`There are no completed working sets for this exercise yet.`, [])
      : snap("new", tr`No history yet`, tr`No previous data. Choose a comfortable starting weight and log your sets.`, tr`There are no completed working sets for this exercise yet.`, []);
  }

  const last = entries[0];
  const lastSets = last.working;
  const prescribed = lastSets.slice(0, p.target_sets);
  const enoughSets = lastSets.length >= p.target_sets;
  const topW = maxWeight(prescribed);
  const bodyweightish = topW <= 0;

  // Full set list at last-used weights (missing sets copy the last set).
  const base: SetTarget[] = Array.from({ length: p.target_sets }, (_, i) => {
    const src = prescribed[i] ?? prescribed[prescribed.length - 1];
    return { weight_kg: src.weight_kg, reps: prescribed[i] ? src.reps : Math.max(p.min_reps, Math.min(src.reps, p.max_reps)) };
  });

  // Fatigue proxy: rep drop from first to last working set.
  const firstReps = prescribed[0].reps;
  const lastReps = prescribed[prescribed.length - 1].reps;
  const heavyDrop = prescribed.length > 1 && firstReps - lastReps >= Math.max(3, Math.ceil(firstReps * 0.3));

  // Relative size of one increment for this lift.
  const relStep = bodyweightish ? Infinity : p.increment_kg / topW;
  const jumpCap = prof.maxJumpPct * style.jumpMult;
  // A single step is "big" relative to the profile; style only scales multi-step jumps (and loosens push).
  const bigJump = relStep > prof.maxJumpPct * Math.max(1, style.jumpMult);
  const ceiling = p.max_reps + (bigJump || bodyweightish ? Math.max(prof.overshoot, 2) + style.extraCeiling : 0);
  const allAtTop = enoughSets && prescribed.every((s) => s.reps >= p.max_reps);
  const allAtCeiling = enoughSets && prescribed.every((s) => s.reps >= ceiling);

  // Momentum: best e1RM rose two sessions running.
  const e1 = entries.slice(0, 3).map((e) => bestE1rm(e.working.slice(0, p.target_sets)));
  const momentum = e1.length >= 3 && e1[0] > e1[1] && e1[1] > e1[2];

  // --- Holds and regressions take priority ------------------------------------------------
  if (last.hold_load || (allAtTop && last.felt_hard)) {
    const why = last.hold_load ? tr`You chose to hold the load last session.` : tr`You reached the top of the range but marked it as unusually hard.`;
    return snap("repeat", tr`Repeat target`, tr`Repeat ${weightPhrase(prescribed, fmt)} and aim to match or beat last time.`, why, base);
  }
  let streak = 0;
  for (let i = 0; i + 1 < entries.length; i++) {
    if (isRegression(entries[i].working, entries[i + 1].working)) streak++;
    else break;
  }
  if (input.regressionsBeforeReduce > 0 && streak >= input.regressionsBeforeReduce) {
    return snap(
      "reduce",
      tr`Consider reducing`,
      tr`Performance dropped notably. Consider repeating ${weightPhrase(prescribed, fmt)} or reducing by ${fmt(p.increment_kg)}; check recovery and technique.`,
      tr`Volume fell by 10% or more for ${streak} sessions in a row without a load increase.`,
      base,
    );
  }
  if (streak >= 1) {
    const prev = entries[1].working.slice(0, p.target_sets);
    const targets = base.map((t, i) => ({ weight_kg: t.weight_kg, reps: Math.min(Math.max(ceiling, p.max_reps), Math.max(t.reps, prev[i]?.reps ?? t.reps)) }));
    return snap("repeat", tr`Repeat target`, tr`Repeat ${weightPhrase(prescribed, fmt)} and aim to match or beat last time.`, tr`Last session was below the one before. One off day isn't a trend, so keep the load.`, targets);
  }

  // --- Fixed reps: load is the only lever ---------------------------------------------------
  if (p.progression_mode === "fixed") {
    if (allAtTop) {
      const targets = prescribed.map((s) => ({ weight_kg: roundKg(s.weight_kg + p.increment_kg), reps: p.max_reps }));
      return snap("increase", tr`Ready to increase`, tr`You hit ${p.max_reps} reps on every set. Try ${weightPhrase(targets, fmt)} next.`, tr`All ${p.target_sets} sets reached ${p.max_reps} reps, so add one increment (${fmt(p.increment_kg)}).`, targets);
    }
    const targets = base.map((t) => ({ weight_kg: t.weight_kg, reps: p.max_reps }));
    return snap("repeat", tr`Repeat target`, tr`Repeat ${weightPhrase(prescribed, fmt)} for ${p.target_sets} × ${p.max_reps}.`, tr`Not every set reached ${p.max_reps} reps yet.`, targets);
  }

  // --- Double progression: add load or add reps? -------------------------------------------
  const e1rm = bestE1rm(prescribed);

  /** Predicted per-set reps at a heavier weight, carrying over last session's drop-off pattern. */
  const predictAt = (w: number): number[] => {
    const first = Math.floor(predictReps(e1rm, w)) - style.repBuffer;
    return Array.from({ length: p.target_sets }, (_, i) => {
      const r = (prescribed[i] ?? prescribed[prescribed.length - 1]).reps;
      const lostFrac = (firstReps - r) / Math.max(1, firstReps);
      return Math.max(0, Math.round(first * (1 - lostFrac)));
    });
  };

  const readyForLoad = allAtTop && (!bigJump || allAtCeiling) && !heavyDrop;

  if (readyForLoad && !bodyweightish) {
    const overshot = prescribed.every((s) => s.reps >= p.max_reps + 2) && styleName !== "conservative";
    const steps = Math.min(prof.maxSteps, 1 + (momentum ? style.momentumSteps : 0) + (overshot ? 1 : 0));
    let chosen: { k: number; reps: number[] } | null = null;
    for (let k = steps; k >= 1; k--) {
      const w = topW + k * p.increment_kg;
      const reps = predictAt(w);
      const okRange = Math.min(...reps) >= p.min_reps;
      const okSize = k === 1 || (k * p.increment_kg) / topW <= jumpCap;
      if (okRange && okSize) {
        chosen = { k, reps };
        break;
      }
    }
    if (chosen) {
      const add = chosen.k * p.increment_kg;
      const targets = Array.from({ length: p.target_sets }, (_, i) => {
        const src = prescribed[i] ?? prescribed[prescribed.length - 1];
        return { weight_kg: roundKg(src.weight_kg + add), reps: Math.min(p.max_reps, Math.max(p.min_reps, chosen!.reps[i])) };
      });
      const volNow = volume(prescribed);
      const volNext = volume(targets);
      const volNote = volNext >= volNow * 0.97 ? tr`about the same total volume or more` : tr`${pct(1 - volNext / volNow)} less volume but heavier`;
      const why = chosen.k > 1 ? (momentum ? tr`: you've improved two sessions in a row` : tr`: you beat the top of the range by 2+ reps`) : "";
      const jumpNote = chosen.k > 1 ? tr` (+${fmt(add)}, ${chosen.k} steps${why})` : "";
      return snap(
        "increase",
        tr`Ready to increase`,
        tr`You reached ${p.max_reps}+ reps on every set. Try ${weightPhrase(targets, fmt)}${jumpNote} for ${repsPhrase(targets)}.`,
        tr`Your best set estimates a ${fmt(Math.round(e1rm * 10) / 10)} 1RM. At ${fmt(roundKg(topW + add))} that predicts about ${chosen.reps[0]} reps on set 1, inside your ${p.min_reps}–${p.max_reps} range, for ${volNote}. ${bigJump ? tr`You pushed reps to ${ceiling}+ first, so this ${pct(add / topW)} jump still lands in range.` : tr`A ${pct(add / topW)} jump suits ${prof.label}.`}`,
        targets,
      );
    }
    // Reps have reached the extended ceiling but even one step won't land in range (e.g. 2 kg on
    // 8 kg dumbbells). More reps forever isn't useful, so take the step and rebuild from lower reps.
    if (bigJump && allAtCeiling) {
      const w = roundKg(topW + p.increment_kg);
      const reps = predictAt(w).map((r) => Math.max(1, r + style.repBuffer));
      const targets = Array.from({ length: p.target_sets }, (_, i) => ({ weight_kg: roundKg((prescribed[i] ?? prescribed[prescribed.length - 1]).weight_kg + p.increment_kg), reps: Math.min(p.max_reps, reps[i]) }));
      return snap(
        "increase",
        tr`Ready to increase`,
        tr`You've outgrown ${fmt(topW)} (${ceiling}+ reps every set). Move up to ${weightPhrase(targets, fmt)} and expect about ${repsPhrase(targets)}, then build back up.`,
        tr`The step (${fmt(p.increment_kg)}, ${pct(relStep)}) is big for ${prof.label}, so reps will start below your ${p.min_reps}–${p.max_reps} range. That's expected; add reps each session until you're back in range. A smaller increment (lighter dumbbells or microplates) would make this smoother.`,
        targets,
      );
    }
    // Otherwise no jump lands inside the range yet: keep pushing reps.
  }

  const repsOnly = !!input.exercise?.reps_only;
  if (repsOnly) {
    const repTargets = addReps(base.map((s) => ({ ...s, weight_kg: 0 })), enoughSets ? Math.max(1, Math.round(p.target_sets * style.repsPerSet)) : 0, 999);
    const strong = prescribed.every((s) => s.reps >= Math.max(ceiling, 15));
    return snap(
      "build",
      tr`Add reps`,
      tr`Bodyweight. Aim for ${repsPhrase(repTargets)}.`,
      !enoughSets
        ? tr`Only ${lastSets.length} of ${p.target_sets} sets were completed last time. Get all sets in first.`
        : strong
          ? tr`Last time: ${prescribed.map((s) => s.reps).join(", ")} reps. Bodyweight work progresses by reps. You're strong here; the weighted version is a good next step.`
          : tr`Last time: ${prescribed.map((s) => s.reps).join(", ")} reps. Bodyweight work progresses by reps: beat last time, weakest sets first.`,
      repTargets,
    );
  }

  if (bodyweightish && allAtCeiling) {
    const targets = base.map((s) => ({ weight_kg: roundKg(s.weight_kg + p.increment_kg), reps: p.min_reps }));
    return snap(
      "increase",
      tr`Ready to increase`,
      tr`You're at ${ceiling}+ reps on every set. Add ${fmt(p.increment_kg)} (or use less assistance) and aim for ${p.min_reps}+ reps.`,
      tr`Bodyweight lifts progress through reps first; at ${ceiling}+ reps per set it's time to add load.`,
      targets,
    );
  }

  // Build reps: how many depends on style; weakest sets first evens out drop-off.
  const cap = Math.max(p.max_reps, allAtTop || bigJump || bodyweightish ? ceiling : p.max_reps);
  const addTotal = enoughSets ? Math.max(1, Math.round(p.target_sets * style.repsPerSet)) : 0;
  const targets = addReps(base, addTotal, cap);
  let title = tr`Build reps`;
  let reason: string;
  if (!enoughSets) reason = tr`Only ${lastSets.length} of ${p.target_sets} prescribed sets were completed last time, so no weight increase yet.`;
  else if (allAtTop && heavyDrop)
    reason = tr`You hit the top of the range, but reps fell from ${firstReps} to ${lastReps} across sets, a sign the load is already near your limit. Even out the sets before adding weight.`;
  else if (allAtTop && (bigJump || bodyweightish)) {
    title = tr`Push reps first`;
    reason = bodyweightish
      ? tr`Bodyweight work: keep adding reps until every set reaches ${ceiling}, then add load.`
      : tr`The next weight step (${fmt(p.increment_kg)}) is a ${pct(relStep)} jump, too big for ${prof.label} to stay in your rep range. Push every set to ${ceiling} reps first so the jump lands around ${p.min_reps}–${p.max_reps}.`;
  } else reason = tr`Last time: ${prescribed.map((s) => s.reps).join(", ")} reps. Keep the load and add reps (weakest sets first) until every set reaches ${p.max_reps}${bigJump ? tr`, then ${ceiling}` : ""}.`;
  return snap("build", title, tr`Stay at ${weightPhrase(prescribed, fmt)}. Aim for ${repsPhrase(targets)}.`, reason, targets);
}
