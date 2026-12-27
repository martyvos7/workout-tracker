/**
 * Plan edits made while a workout is running (by you, or by your trainer) carry over into it.
 * Only what changed in the plan since the workout last matched it is applied, so changes made in
 * the workout itself stay. Logged sets are never touched.
 */
import { focusOf } from "./focus.ts";
import type { HistoryEntry } from "./recommend.ts";
import type { Exercise, PlannedExercise, Profile, SessionExercise } from "./types.ts";
import { uid } from "./uid.ts";
import { applyFatigue, buildItem, isCardio, prefill, setFatigueBaselines, type LocalItem, type LocalSession } from "./workout-build.ts";

const FIELDS = ["target_sets", "min_reps", "max_reps", "progression_mode", "increment_kg", "rest_seconds"] as const;
type Targets = Pick<PlannedExercise, (typeof FIELDS)[number] | "focus">;
const sameTargets = (a: Targets, b: Targets) => focusOf(a) === focusOf(b) && FIELDS.every((f) => a[f] === b[f]);

export interface PlanDay {
  name: string;
  planned: PlannedExercise[];
}
export interface PlanChange {
  /** Names of the exercises that changed, for the message on screen. */
  names: string[];
  /** Exercise rows to save, including removed ones (as skipped). */
  save: SessionExercise[];
  /** Removed sets that were saved on the server before. */
  deleteSets: string[];
  renamed: boolean;
}

/** The plan the workout last matched. Workouts from before this was kept: assume the same exercises, with the workout's own targets. */
function baseline(s: LocalSession, plan: PlannedExercise[]): PlannedExercise[] {
  if (s.plan) return s.plan;
  return plan.map((p) => {
    const se = s.items.find((it) => it.exercise.id === p.exercise_id)?.se;
    if (!se || s.session.is_deload) return p;
    return { ...p, target_sets: se.target_sets, min_reps: se.min_reps, max_reps: se.max_reps, progression_mode: se.progression_mode, increment_kg: se.increment_kg, rest_seconds: se.rest_seconds, focus: focusOf(se) };
  });
}

/** True when the plan day is no longer what the workout was last matched with. */
export function planChanged(s: LocalSession, day: PlanDay): boolean {
  const base = s.plan;
  return (
    !base ||
    day.name !== s.session.name ||
    base.length !== day.planned.length ||
    day.planned.some((p, i) => p.id !== base[i].id || p.exercise_id !== base[i].exercise_id || !sameTargets(p, base[i]))
  );
}

/** Exercises the plan gained that the workout doesn't have yet. */
export function addedExercises(s: LocalSession, plan: PlannedExercise[]): string[] {
  const known = new Set([...baseline(s, plan).map((p) => p.exercise_id), ...s.items.map((it) => it.exercise.id)]);
  return plan.map((p) => p.exercise_id).filter((id) => !known.has(id));
}

const logged = (it: LocalItem) => it.sets.some((x) => x.is_completed || x.completed_at);

/** Give one exercise the plan's targets. Returns false when it already had them. */
function retarget(it: LocalItem, planned: PlannedExercise, profile: Profile, deload: boolean, deleteSets: string[]): boolean {
  const { se } = it;
  // Already finished today: it stays logged as what it was. A new focus is for next time.
  const allDone = it.sets.length > 0 && it.sets.every((x) => x.is_completed);
  if (allDone && focusOf(planned) !== focusOf(se)) return false;
  const everything = [...it.history, ...(it.otherHistory ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  const next = buildItem({ sessionId: se.session_id, userId: se.user_id, exercise: it.exercise, planned, profile, history: everything, sortOrder: se.sort_order, deload });
  if (sameTargets(se, next.se)) return false;
  const old = { rec: se.recommendation_snapshot, minReps: se.min_reps, sets: se.target_sets, history: it.history };
  const history = next.history;
  it.history = history;
  it.otherHistory = next.otherHistory;
  se.focus = next.se.focus;
  for (const f of FIELDS) Object.assign(se, { [f]: next.se[f] });
  if (isCardio(it.exercise)) return true;

  const rec = next.se.recommendation_snapshot;
  if (rec && old.rec) rec.fatigue_baseline = old.rec.fatigue_baseline;
  se.recommendation_snapshot = rec;

  // Pre-filled numbers follow the new targets; anything you typed yourself stays.
  const working = it.sets.filter((x) => x.set_type === "working");
  working.forEach((row, i) => {
    if (row.is_completed || row.completed_at) return;
    const was = prefill(old.rec, old.history, old.minReps, i);
    const now = prefill(rec, history, se.min_reps, i);
    if (Math.abs(row.weight_kg - was.weight_kg) < 0.001) row.weight_kg = now.weight_kg;
    if (row.reps === was.reps) row.reps = now.reps;
  });

  if (old.sets !== se.target_sets) {
    for (let i = working.length - 1; i >= 0 && working.length > se.target_sets; i--) {
      if (working[i].is_completed) continue;
      const [gone] = working.splice(i, 1);
      it.sets.splice(it.sets.indexOf(gone), 1);
      if (gone.completed_at) deleteSets.push(gone.id);
    }
    while (working.length < se.target_sets) {
      const i = working.length;
      const fill = prefill(rec, history, se.min_reps, i);
      const last = working[i - 1];
      // Using another weight than the target today? Then the extra set does too.
      const ownWeight = last && Math.abs(last.weight_kg - prefill(rec, history, se.min_reps, i - 1).weight_kg) >= 0.001;
      const row = {
        id: uid(),
        session_exercise_id: se.id,
        user_id: se.user_id,
        set_number: it.sets.reduce((m, x) => Math.max(m, x.set_number), 0) + 1,
        weight_kg: ownWeight ? last.weight_kg : fill.weight_kg,
        reps: fill.reps,
        set_type: "working" as const,
        is_completed: false,
        completed_at: null,
        notes: null,
      };
      working.push(row);
      it.sets.push(row);
    }
  }
  if (old.rec?.fatigue) applyFatigue(it, { ...old.rec.fatigue });
  return true;
}

/** Brings the running workout in line with the plan day, in place. */
export function applyPlan(
  s: LocalSession,
  day: PlanDay,
  opts: { profile: Profile; added: Map<string, { exercise: Exercise; history: HistoryEntry[] }> },
): PlanChange {
  const plan = day.planned;
  const base = baseline(s, plan);
  const deload = !!s.session.is_deload;
  const change: PlanChange = { names: [], save: [], deleteSets: [], renamed: day.name !== s.session.name };
  const touched = new Set<LocalItem>();
  const itemOf = (exerciseId: string) => s.items.find((it) => it.exercise.id === exerciseId);
  const inPlan = new Set(plan.map((p) => p.exercise_id));
  const inBase = new Map(base.map((p) => [p.exercise_id, p]));
  const orderBefore = s.items.map((it) => it.se.id);
  let current: LocalItem | undefined = s.items[s.currentIndex];

  s.session.name = day.name;

  // Changed targets.
  for (const p of plan) {
    const was = inBase.get(p.exercise_id);
    const it = itemOf(p.exercise_id);
    if (!it || (was && sameTargets(was, p))) continue;
    if (retarget(it, p, opts.profile, deload, change.deleteSets)) {
      touched.add(it);
      change.names.push(it.exercise.name);
    }
  }

  // New order: exercises you haven't started swap places among themselves.
  const shared = plan.map((p) => p.exercise_id).filter((id) => inBase.has(id));
  const sharedBefore = base.map((p) => p.exercise_id).filter((id) => inPlan.has(id));
  if (shared.some((id, i) => id !== sharedBefore[i])) {
    const open = (it: LocalItem) => shared.includes(it.exercise.id) && !logged(it);
    const sorted = s.items.filter(open).sort((a, b) => shared.indexOf(a.exercise.id) - shared.indexOf(b.exercise.id));
    s.items = s.items.map((it) => (open(it) ? sorted.shift()! : it));
  }

  // Added or swapped in: in the old exercise's place, else after the exercise before it in the plan.
  plan.forEach((p, i) => {
    const extra = opts.added.get(p.exercise_id);
    if (inBase.has(p.exercise_id) || itemOf(p.exercise_id) || !extra) return;
    const it = buildItem({ sessionId: s.session.id, userId: s.session.user_id, exercise: extra.exercise, planned: p, profile: opts.profile, history: extra.history, sortOrder: 0, deload });
    const replaced = base.find((b) => b.id === p.id && !inPlan.has(b.exercise_id));
    const before = [replaced?.exercise_id, ...plan.slice(0, i).map((x) => x.exercise_id).reverse()].map((id) => id && itemOf(id)).find(Boolean);
    s.items.splice(before ? s.items.indexOf(before) + 1 : 0, 0, it);
    if (!current) current = it;
    touched.add(it);
    change.names.push(it.exercise.name);
  });

  // Taken out of the plan: gone here too, unless you already logged sets for it.
  let at = Math.max(0, current ? s.items.indexOf(current) : 0);
  for (const id of inBase.keys()) {
    const it = inPlan.has(id) ? undefined : itemOf(id);
    if (!it || logged(it)) continue;
    const i = s.items.indexOf(it);
    s.items.splice(i, 1);
    if (i < at) at--;
    // Saved as skipped rather than deleted, like removing it in the workout itself.
    change.save.push({ ...it.se, status: "skipped" });
    change.names.push(it.exercise.name);
  }
  s.currentIndex = Math.max(0, Math.min(at, s.items.length - 1));

  s.items.forEach((it, i) => {
    if (it.se.sort_order === i) return;
    it.se.sort_order = i;
    touched.add(it);
  });
  // What normally comes before each exercise follows the plan's order, not today's.
  const reordered = s.items.some((it, i) => it.se.id !== orderBefore[i]);
  if (change.names.length || reordered) setFatigueBaselines(plan.map((p) => itemOf(p.exercise_id)).filter((it) => it !== undefined));

  s.plan = plan;
  change.save.push(...[...touched].map((it) => ({ ...it.se })));
  return change;
}
