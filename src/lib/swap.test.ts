import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPlan, planChanged } from "./plan-sync.ts";
import { rateSessions } from "./rating.ts";
import type { HistoryEntry } from "./recommend.ts";
import { similarExercises } from "./search.ts";
import { canSwitchBack, swapExercise, switchBack } from "./swap.ts";
import type { Exercise, PlannedExercise, Profile } from "./types.ts";
import { buildItem, setFatigueBaselines, type LocalSession } from "./workout-build.ts";

const profile = { preferred_units: "kg", default_target_sets: 3, default_min_reps: 8, default_max_reps: 12, default_increment_kg: 2.5, default_rest_seconds: 90, regressions_before_reduce: 2, progression_style: "push" } as Profile;
const ex = (id: string, extra: Partial<Exercise> = {}) => ({ id, name: id, muscle_groups: [id], equipment: "barbell", movement_type: "compound", is_bodyweight: false, reps_only: false, default_increment_kg: 1, default_rest_seconds: 90, ...extra }) as Exercise;
const row = (exercise_id: string, extra: Partial<PlannedExercise> = {}): PlannedExercise => ({ id: `p-${exercise_id}`, workout_day_id: "d", user_id: "u", exercise_id, sort_order: 0, target_sets: 4, min_reps: 6, max_reps: 9, progression_mode: "double", increment_kg: 2.5, rest_seconds: 90, ...extra });
const past = (kg: number): HistoryEntry[] => [{ date: "2026-12-15T00:00:00Z", felt_hard: false, hold_load: false, sets: Array.from({ length: 4 }, () => ({ weight_kg: kg, reps: 7, set_type: "working" as const, is_completed: true })) }];
const cardio = ex("run", { muscle_groups: ["cardio"], cardio_metrics: ["distance"] });

function start(rows: PlannedExercise[], deload = false): LocalSession {
  const items = rows.map((p, i) => buildItem({ sessionId: "s", userId: "u", exercise: ex(p.exercise_id), planned: p, profile, history: past(60), sortOrder: i, deload }));
  setFatigueBaselines(items);
  return { session: { id: "s", user_id: "u", name: "Push", status: "in_progress", is_deload: deload } as LocalSession["session"], items, currentIndex: 0, plan: rows };
}
const tick = (s: LocalSession, item: number, ...sets: number[]) => sets.forEach((i) => Object.assign(s.items[item].sets[i], { is_completed: true, completed_at: "2027-01-01T00:00:00Z" }));
const names = (s: LocalSession) => s.items.map((it) => it.exercise.id);
const swap = (s: LocalSession, i: number, e: Exercise, history = past(20)) => swapExercise(s, s.items[i].se.id, e, { profile, history });

test("takes the same spot, sets and reps, with its own history and weight step", () => {
  const s = start([row("a"), row("b"), row("c")]);
  s.currentIndex = 1;
  const old = s.items[1].se.id;
  const c = swap(s, 1, ex("x"))!;
  const { se, sets } = s.items[1];
  assert.deepEqual([names(s), s.currentIndex], [["a", "x", "c"], 1]);
  assert.deepEqual([se.target_sets, se.min_reps, se.max_reps, se.increment_kg, se.sort_order, sets.length], [4, 6, 9, 1, 1, 4]);
  assert.ok(sets.every((x) => x.weight_kg >= 20 && x.weight_kg < 25 && !x.is_completed));
  assert.deepEqual([c.deleteItems, c.save.map((x) => x.id), c.deleteSets], [[old], [se.id], []]);
});

test("the plan isn't touched, and checking it doesn't undo the swap", () => {
  const plan = [row("a"), row("b")];
  const s = start(plan);
  swap(s, 0, ex("x"));
  assert.equal(planChanged(s, { name: "Push", planned: plan.map((p) => ({ ...p })) }), false);
  applyPlan(s, { name: "Push", planned: [row("a", { target_sets: 2 }), row("b", { target_sets: 2 })] }, { profile, added: new Map() });
  assert.deepEqual(names(s), ["x", "b"]);
  assert.deepEqual(s.items.map((it) => it.sets.length), [4, 2]);
});

test("done sets stay; the new exercise follows with the sets that were left", () => {
  const s = start([row("a"), row("b")]);
  tick(s, 0, 0, 1);
  s.items[0].sets[1].is_completed = false; // ticked and undone: the server has it
  const undone = s.items[0].sets[1].id;
  const c = swap(s, 0, ex("x"))!;
  assert.deepEqual([names(s), s.currentIndex], [["a", "x", "b"], 1]);
  assert.deepEqual(s.items.map((it) => it.sets.length), [1, 3, 4]);
  assert.deepEqual([c.deleteSets, c.deleteItems], [[undone], []]);
  assert.deepEqual(c.save.map((x) => [x.exercise_id, x.sort_order]), [["a", 0], ["x", 1], ["b", 2]]);
  assert.equal(s.items[0].se.target_sets, 1);
  assert.equal(s.items[0].se.recommendation_snapshot!.targets.length, 1);
  assert.equal(canSwitchBack(s, s.items[1]), false);
});

test("a replaced exercise doesn't count as skipped in the score", () => {
  const s = start([row("a")]);
  swap(s, 0, ex("x"));
  tick(s, 0, 0, 1, 2, 3);
  const r = rateSessions([{ id: "s", started_at: "2027-01-01", status: "completed", exercises: s.items.map((it) => ({ ...it.se, targets: it.se.recommendation_snapshot!.targets, sets: it.sets })) }]).get("s")!;
  assert.deepEqual(r.exercises.map((e) => [e.exercise_id, e.targetHit]), [["x", 4]]);
});

test("switching back restores the original as it was, also after a second swap", () => {
  const s = start([row("a"), row("b")]);
  s.items[0].sets[0].set_type = "warmup";
  tick(s, 0, 0);
  s.items[0].sets[1].weight_kg = 77;
  const before = structuredClone(s.items[0]);
  const warm = before.sets[0].id;
  assert.deepEqual(swap(s, 0, ex("x"))!.deleteSets, [warm]);
  swap(s, 0, ex("y"));
  assert.equal(s.items[0].replaced?.exercise.id, "a");
  const y = s.items[0].se.id;
  const c = switchBack(s, y)!;
  assert.deepEqual(s.items[0], before);
  assert.deepEqual([c.deleteItems, c.save.map((x) => x.id), c.saveSets.map((x) => x.id)], [[y], [before.se.id], [warm]]);
  // Picking the original from the list does the same.
  swap(s, 0, ex("x"));
  swap(s, 0, ex("a"));
  assert.deepEqual(s.items[0], before);
});

test("can't switch back once sets are done, or to an exercise that is in the workout again", () => {
  const s = start([row("a"), row("b")]);
  swap(s, 0, ex("x"));
  assert.equal(canSwitchBack(s, s.items[0]), true);
  tick(s, 0, 0);
  assert.equal(switchBack(s, s.items[0].se.id), null);
  s.items[0].sets[0].is_completed = false;
  s.items.push({ ...s.items[1], exercise: ex("a") });
  assert.equal(switchBack(s, s.items[0].se.id), null);
  assert.equal(swap(s, 0, ex("b")), null);
});

test("cardio is one bout; coming from cardio uses your default sets, or the original's", () => {
  const s = start([row("a")]);
  swap(s, 0, cardio, []);
  assert.deepEqual([s.items[0].sets.length, s.items[0].se.target_sets], [1, 1]);
  swap(s, 0, ex("x"));
  assert.equal(s.items[0].sets.length, 4);
  delete s.items[0].replaced;
  s.items[0].exercise = cardio;
  swap(s, 0, ex("y"));
  assert.deepEqual([s.items[0].sets.length, s.items[0].se.min_reps], [3, 8]);
});

test("strength stays strength, and a deload keeps its halved sets", () => {
  const s = start([row("a", { focus: "strength" })]);
  swap(s, 0, ex("x"));
  assert.equal(s.items[0].se.focus, "strength");
  swap(s, 0, ex("y", { reps_only: true }));
  assert.equal(s.items[0].se.focus, "hypertrophy");
  const d = start([row("a"), row("b", { target_sets: 2 })], true);
  swap(d, 0, ex("x"));
  swap(d, 1, ex("y"));
  assert.deepEqual(d.items.map((it) => it.sets.length), [2, 1]);
});

test("similar exercises share the main muscle, closest first", () => {
  const list = [ex("fly", { muscle_groups: ["chest"], movement_type: "isolation" }), ex("row", { muscle_groups: ["back", "chest"] }), ex("machine", { muscle_groups: ["chest", "triceps"] }), ex("db", { muscle_groups: ["chest", "triceps", "shoulders"] })];
  assert.deepEqual(similarExercises(list, ex("bench", { muscle_groups: ["chest", "triceps", "shoulders"] })).map((e) => e.id), ["db", "machine", "fly"]);
});
