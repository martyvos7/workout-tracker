/** Replace an exercise in the running workout only. The plan is never touched, so next time it is back to normal. */
import { focusOf } from "./focus.ts";
import type { HistoryEntry } from "./recommend.ts";
import type { Exercise, PlannedExercise, Profile, SessionExercise, SetRow } from "./types.ts";
import { buildItem, isCardio, setFatigueBaselines, type LocalItem, type LocalSession } from "./workout-build.ts";

export interface SwapChange {
  /** Exercise rows to save. */
  save: SessionExercise[];
  /** Done sets to save again: the ones that come back when you switch back. */
  saveSets: SetRow[];
  /** Sets and exercises that are no longer part of the workout. */
  deleteSets: string[];
  deleteItems: string[];
}

const doneWorking = (it: LocalItem) => it.sets.filter((x) => x.is_completed && x.set_type !== "warmup");
/** Sets the server may know: only rows that were ever completed are sent. */
const sent = (sets: SetRow[]) => sets.filter((x) => x.completed_at);

/** True when the exercise this one stands in for can come back: nothing logged here yet, and it isn't in the workout again. */
export const canSwitchBack = (s: LocalSession, it: LocalItem) =>
  !!it.replaced && !doneWorking(it).length && !s.items.some((x) => x.exercise.id === it.replaced!.exercise.id);

/** What the new exercise should do: the old one's sets, reps and focus, with its own weight step. */
function slotFor(from: LocalItem, ex: Exercise, sets: number, profile: Profile, deload: boolean): PlannedExercise | null {
  // Cardio has no sets and reps to take over.
  if (isCardio(from.exercise)) return null;
  const { se } = from;
  return {
    id: "",
    workout_day_id: "",
    user_id: se.user_id,
    exercise_id: ex.id,
    sort_order: se.sort_order,
    // A deload workout's sets are already halved, and building the exercise halves them again.
    target_sets: isCardio(ex) ? 1 : deload ? sets * 2 : sets,
    min_reps: se.min_reps,
    max_reps: se.max_reps,
    progression_mode: se.progression_mode,
    increment_kg: ex.default_increment_kg ?? profile.default_increment_kg,
    rest_seconds: se.rest_seconds,
    focus: isCardio(ex) || ex.reps_only ? "hypertrophy" : focusOf(se),
  };
}

/**
 * Puts `ex` in the place of an exercise, in place. With sets already done, the old exercise stays with
 * those sets and the new one follows with the sets that were left. Returns null when it can't be done
 * (the exercise is gone, or the new one is already in the workout).
 */
export function swapExercise(s: LocalSession, itemId: string, ex: Exercise, opts: { profile: Profile; history: HistoryEntry[] }): SwapChange | null {
  const at = s.items.findIndex((x) => x.se.id === itemId);
  const old = s.items[at];
  if (!old || s.items.some((x) => x.exercise.id === ex.id)) return null;
  if (old.replaced?.exercise.id === ex.id && canSwitchBack(s, old)) return switchBack(s, itemId);

  const deload = !!s.session.is_deload;
  const done = doneWorking(old);
  const from = done.length ? old : (old.replaced ?? old);
  const left = old.sets.filter((x) => x.set_type !== "warmup" && !x.is_completed).length;
  const planned = slotFor(from, ex, done.length ? Math.max(1, left) : from.se.target_sets, opts.profile, deload);
  const it = buildItem({ sessionId: s.session.id, userId: s.session.user_id, exercise: ex, planned, profile: opts.profile, history: opts.history, sortOrder: at, deload });
  const change: SwapChange = { save: [], saveSets: [], deleteSets: [], deleteItems: [] };

  if (done.length) {
    const gone = old.sets.filter((x) => !x.is_completed);
    change.deleteSets = sent(gone).map((x) => x.id);
    old.sets = old.sets.filter((x) => x.is_completed);
    // Only judged on what you did of it: the rest moved to the new exercise.
    old.se.target_sets = Math.min(old.se.target_sets, done.length);
    const rec = old.se.recommendation_snapshot;
    if (rec) {
      rec.targets = rec.targets.slice(0, done.length);
      if (rec.fresh_targets) rec.fresh_targets = rec.fresh_targets.slice(0, done.length);
    }
    s.items.splice(at + 1, 0, it);
    if (s.currentIndex >= at) s.currentIndex++;
    change.save.push(old.se);
  } else {
    it.se.notes = old.se.notes;
    it.replaced = from;
    s.items[at] = it;
    change.deleteSets = sent(old.sets).map((x) => x.id);
    change.deleteItems = [old.se.id];
  }
  setFatigueBaselines(s.items, it);
  s.items.forEach((x, i) => {
    if (x !== it && x.se.sort_order === i) return;
    x.se.sort_order = i;
    if (!change.save.includes(x.se)) change.save.push(x.se);
  });
  return change;
}

/** Brings the original exercise back just as it was left. */
export function switchBack(s: LocalSession, itemId: string): SwapChange | null {
  const at = s.items.findIndex((x) => x.se.id === itemId);
  const cur = s.items[at];
  if (!cur?.replaced || !canSwitchBack(s, cur)) return null;
  const back = cur.replaced;
  back.se.sort_order = at;
  s.items[at] = back;
  return { save: [back.se], saveSets: sent(back.sets), deleteSets: sent(cur.sets).map((x) => x.id), deleteItems: [cur.se.id] };
}
