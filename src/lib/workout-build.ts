/** The parts of a workout that need no storage or network: its shape on this phone, targets and pre-filled sets. */
import { deloadPrescription, deloadSets } from "./deload.ts";
import { firstFocusSession, focusOf, splitHistory } from "./focus.ts";
import { assessFatigue, fatigueUnits, fatiguedTargets, type FatigueInfo } from "./prefatigue.ts";
import { recommend, type HistoryEntry } from "./recommend.ts";
import type { Exercise, PlannedExercise, Prescription, Profile, RecommendationSnapshot, SessionExercise, SetRow, SetTarget, WorkoutSession } from "./types.ts";
import { fmtWeight } from "./units.ts";
import { uid } from "./uid.ts";

export interface LocalItem {
  se: SessionExercise;
  exercise: Exercise;
  sets: SetRow[];
  /** Past sessions with the same focus, most recent first: this is "last time". */
  history: HistoryEntry[];
  /** Past sessions with the other focus. */
  otherHistory?: HistoryEntry[];
  /** The exercise this one stands in for today, as it was left (see swap.ts). Only kept on this phone. */
  replaced?: LocalItem;
}

export interface LocalSession {
  session: WorkoutSession;
  items: LocalItem[];
  currentIndex: number;
  /** Last trainer edit applied here, saved with the sets so none is applied twice. */
  liveEditId?: number;
  /** The plan day as last applied here, so only later plan edits change the workout (see plan-sync.ts). */
  plan?: PlannedExercise[];
}

export const isCardio = (ex: Pick<Exercise, "cardio_metrics">) => Boolean(ex.cardio_metrics);

type CardioPatch = Pick<SetRow, "duration_sec" | "distance_km" | "speed_kmh" | "incline_pct" | "level">;

/** Starting numbers for a new cardio bout: last session's first completed bout, else 20 min and blanks at 0. */
export function cardioDefaults(ex: Exercise, history: HistoryEntry[]): CardioPatch {
  const last = history.find((h) => h.sets.some((s) => s.is_completed && s.duration_sec))?.sets.find((s) => s.is_completed && s.duration_sec);
  const metrics = ex.cardio_metrics ?? [];
  // Sensible first-time starting points so the steppers aren't all at 0.
  const FIRST: Record<string, number> = { distance: 0, speed: ex.name.toLowerCase().includes("walk") ? 5 : 9, incline: 10, level: 8 };
  const pick = (m: string, v: number | null | undefined) => (metrics.includes(m as never) ? (last ? (v ?? 0) : FIRST[m]) : null);
  return {
    duration_sec: last?.duration_sec || 20 * 60,
    distance_km: pick("distance", last?.distance_km),
    speed_kmh: pick("speed", last?.speed_kmh),
    incline_pct: pick("incline", last?.incline_pct),
    level: pick("level", last?.level),
  };
}

function prescriptionFor(ex: Exercise, planned: PlannedExercise | null, profile: Profile): Prescription {
  if (planned) {
    return {
      target_sets: planned.target_sets,
      min_reps: planned.min_reps,
      max_reps: planned.max_reps,
      progression_mode: planned.progression_mode,
      increment_kg: Number(planned.increment_kg),
      rest_seconds: planned.rest_seconds,
    };
  }
  return {
    target_sets: profile.default_target_sets,
    min_reps: profile.default_min_reps,
    max_reps: profile.default_max_reps,
    progression_mode: "double",
    increment_kg: ex.default_increment_kg ?? profile.default_increment_kg,
    rest_seconds: ex.default_rest_seconds ?? profile.default_rest_seconds,
  };
}

/** What the working set at index i starts out with: today's target, else last time's set, else just the rep minimum. */
export function prefill(rec: RecommendationSnapshot | null, history: HistoryEntry[], minReps: number, i: number): SetTarget {
  const targets = rec?.targets ?? [];
  const last = history[0]?.sets.filter((s) => s.is_completed && s.set_type === "working")[i];
  const t = targets[i] ?? targets[targets.length - 1] ?? last;
  return { weight_kg: t?.weight_kg ?? 0, reps: t?.reps ?? minReps };
}

/** Build the session-exercise row plus pre-filled (never completed) set rows from the recommendation. */
export function buildItem(params: {
  sessionId: string;
  userId: string;
  exercise: Exercise;
  planned: PlannedExercise | null;
  profile: Profile;
  /** All past sessions, whatever their focus. */
  history: HistoryEntry[];
  sortOrder: number;
  /** Deload day: about half the sets, lighter weight, same reps. */
  deload?: boolean;
}): LocalItem {
  const { exercise, planned, profile } = params;
  const focus = focusOf(planned);
  const { same: history, other: otherHistory } = splitHistory(params.history, focus);
  const normal = prescriptionFor(exercise, planned, profile);
  const cardio = isCardio(exercise);
  const deload = !!params.deload && !cardio;
  const p = deload ? { ...normal, target_sets: deloadSets(normal.target_sets) } : normal;
  const fmt = (kg: number) => fmtWeight(kg, profile.preferred_units);
  // Cardio has no progression engine: no recommendation snapshot, one bout to start.
  const rec = cardio
    ? null
    : deload
      ? deloadPrescription({ prescription: normal, history: history.length ? history : otherHistory, exercise, fmt })
      : (!history.length && !exercise.reps_only && firstFocusSession({ focus, prescription: p, other: otherHistory, fmt })) ||
        recommend({
          prescription: p,
          history,
          regressionsBeforeReduce: profile.regressions_before_reduce,
          fmt,
          exercise,
          style: profile.progression_style ?? "push",
        });
  const se: SessionExercise = {
    id: uid(),
    session_id: params.sessionId,
    user_id: params.userId,
    exercise_id: exercise.id,
    sort_order: params.sortOrder,
    ...p,
    recommendation_snapshot: rec,
    notes: null,
    felt_hard: false,
    hold_load: false,
    status: "pending",
    focus,
  };
  if (cardio) {
    const bout: SetRow = {
      id: uid(),
      session_exercise_id: se.id,
      user_id: params.userId,
      set_number: 1,
      weight_kg: 0,
      reps: 0,
      set_type: "working",
      is_completed: false,
      completed_at: null,
      notes: null,
      ...cardioDefaults(exercise, history),
    };
    return { se, exercise, sets: [bout], history, otherHistory };
  }
  const count = Math.max(p.target_sets, rec?.targets.length ?? 0);
  const sets: SetRow[] = Array.from({ length: count }, (_, i) => {
    const t = prefill(rec, history, p.min_reps, i);
    return {
      id: uid(),
      session_exercise_id: se.id,
      user_id: params.userId,
      set_number: i + 1,
      weight_kg: t.weight_kg,
      reps: t.reps,
      set_type: "working",
      is_completed: false,
      completed_at: null,
      notes: null,
    };
  });
  return { se, exercise, sets, history, otherHistory };
}

/**
 * An exercise added to a workout that is already over: one done set, starting from what was lifted the
 * time before that workout. No recommendation, because nobody was aiming for a target.
 */
export function buildPastItem(params: { session: WorkoutSession; exercise: Exercise; profile: Profile; history: HistoryEntry[]; sortOrder: number }): SessionExercise & { sets: SetRow[] } {
  const { session, exercise } = params;
  const it = buildItem({
    sessionId: session.id,
    userId: session.user_id,
    exercise,
    planned: null,
    profile: params.profile,
    history: params.history.filter((h) => h.date < session.started_at),
    sortOrder: params.sortOrder,
  });
  const set: SetRow = {
    ...it.sets[0],
    ...(isCardio(exercise) ? {} : prefill(null, it.history, it.se.min_reps, 0)),
    is_completed: true,
    completed_at: session.completed_at ?? session.started_at,
  };
  return { ...it.se, recommendation_snapshot: null, status: "done", sets: [set] };
}

/**
 * Pre-fatigue baseline: the overlapping work that normally comes before each exercise in the plan
 * order (all earlier planned sets done). Doing more than that first lowers today's targets.
 */
export function setFatigueBaselines(items: LocalItem[], only?: LocalItem) {
  items.forEach((it, i) => {
    if (only && it !== only) return;
    const rec = it.se.recommendation_snapshot;
    if (!rec || isCardio(it.exercise)) return;
    const before = items.slice(0, i).filter((o) => !isCardio(o.exercise)).map((o) => ({ name: o.exercise.name, muscle_groups: o.exercise.muscle_groups, sets: o.se.target_sets }));
    rec.fatigue_baseline = Math.round(fatigueUnits(it.exercise.muscle_groups, before) * 100) / 100;
  });
}

/**
 * Pre-fatigue for the exercise at idx, or null when it doesn't apply (cardio, deload, manual,
 * already started). Compares the overlapping sets already logged today with the plan baseline.
 */
export function fatigueFor(local: LocalSession, idx: number): FatigueInfo | null {
  const it = local.items[idx];
  const rec = it?.se.recommendation_snapshot;
  if (!it || !rec || local.session.is_deload || isCardio(it.exercise) || rec.state === "manual" || rec.state === "deload") return null;
  if (it.sets.some((x) => x.is_completed && x.set_type === "working")) return null;
  const done = local.items
    .filter((o) => o !== it && !isCardio(o.exercise))
    .map((o) => ({ name: o.exercise.name, muscle_groups: o.exercise.muscle_groups, sets: o.sets.filter((x) => x.is_completed && x.set_type === "working").length }))
    .filter((o) => o.sets > 0);
  let baseline = rec.fatigue_baseline;
  if (baseline === undefined) {
    // Workouts started before baselines existed: use the current list order.
    const before = local.items.slice(0, idx).filter((o) => !isCardio(o.exercise)).map((o) => ({ name: o.exercise.name, muscle_groups: o.exercise.muscle_groups, sets: o.se.target_sets }));
    baseline = fatigueUnits(it.exercise.muscle_groups, before);
  }
  return assessFatigue(it.exercise.muscle_groups, done, baseline);
}

/**
 * Store the fatigue on the item and swap its targets (and untouched pre-filled sets) between the
 * fresh targets and the fatigue-adjusted ones. Returns false when nothing changed.
 */
export function applyFatigue(it: LocalItem, info: FatigueInfo): boolean {
  const rec = it.se.recommendation_snapshot;
  if (!rec) return false;
  const prev = rec.fatigue;
  if (prev && prev.pct === info.pct && prev.units === info.units && prev.baseline === info.baseline && !!prev.off === !!info.off) return false;
  const fresh = rec.fresh_targets ?? rec.targets;
  const old = rec.targets;
  const next = info.off || !info.pct ? fresh.map((t) => ({ ...t })) : fatiguedTargets(fresh, info.pct, it.se);
  rec.fresh_targets = fresh;
  rec.targets = next;
  rec.fatigue = { ...info, off: info.off || undefined };
  const rows = it.sets.filter((x) => x.set_type === "working");
  rows.forEach((row, j) => {
    const o = old[j] ?? old[old.length - 1];
    const n = next[j] ?? next[next.length - 1];
    if (!o || !n || row.is_completed || row.completed_at) return;
    // Only pre-filled numbers move; anything you typed yourself stays.
    if (Math.abs(row.weight_kg - o.weight_kg) < 0.001 && row.reps === o.reps) {
      row.weight_kg = n.weight_kg;
      row.reps = n.reps;
    }
  });
  return true;
}
