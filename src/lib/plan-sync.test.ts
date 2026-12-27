import { test } from "node:test";
import assert from "node:assert/strict";
import { addedExercises, applyPlan, planChanged } from "./plan-sync.ts";
import type { HistoryEntry } from "./recommend.ts";
import type { Exercise, PlannedExercise, Profile } from "./types.ts";
import { buildItem, setFatigueBaselines, type LocalSession } from "./workout-build.ts";

const profile = { preferred_units: "kg", default_target_sets: 3, default_min_reps: 8, default_max_reps: 12, default_increment_kg: 2.5, default_rest_seconds: 90, regressions_before_reduce: 2, progression_style: "push" } as Profile;
const ex = (id: string, extra: Partial<Exercise> = {}) => ({ id, name: id, muscle_groups: [id], equipment: "barbell", movement_type: "compound", is_bodyweight: false, reps_only: false, default_increment_kg: 2.5, default_rest_seconds: 90, ...extra }) as Exercise;
const row = (exercise_id: string, extra: Partial<PlannedExercise> = {}): PlannedExercise => ({ id: `p-${exercise_id}`, workout_day_id: "d", user_id: "u", exercise_id, sort_order: 0, target_sets: 4, min_reps: 8, max_reps: 12, progression_mode: "double", increment_kg: 2.5, rest_seconds: 90, ...extra });
const past: HistoryEntry[] = [{ date: "2026-12-15T00:00:00Z", felt_hard: false, hold_load: false, sets: Array.from({ length: 4 }, () => ({ weight_kg: 60, reps: 9, set_type: "working" as const, is_completed: true })) }];

function start(rows: PlannedExercise[], opts: { deload?: boolean; history?: HistoryEntry[] } = {}): LocalSession {
  const items = rows.map((p, i) => buildItem({ sessionId: "s", userId: "u", exercise: ex(p.exercise_id), planned: p, profile, history: opts.history ?? past, sortOrder: i, deload: opts.deload }));
  setFatigueBaselines(items);
  return { session: { id: "s", user_id: "u", name: "Push", status: "in_progress", is_deload: opts.deload } as LocalSession["session"], items, currentIndex: 0, plan: rows };
}
const tick = (s: LocalSession, item: number, ...sets: number[]) => sets.forEach((i) => Object.assign(s.items[item].sets[i], { is_completed: true, completed_at: "2026-12-22T00:00:00Z" }));
const apply = (s: LocalSession, planned: PlannedExercise[], added: string[] = []) => applyPlan(s, { name: "Push", planned }, { profile, added: new Map(added.map((id) => [id, { exercise: ex(id), history: past }])) });
const names = (s: LocalSession) => s.items.map((it) => it.exercise.id);

test("fewer sets in the plan drops sets that aren't done, and keeps the logged ones", () => {
  const s = start([row("a"), row("b")]);
  tick(s, 0, 0, 1);
  const kept = s.items[0].sets.slice(0, 3).map((x) => x.id);
  const c = apply(s, [row("a", { target_sets: 3 }), row("b")]);
  assert.deepEqual(s.items[0].sets.map((x) => x.id), kept);
  assert.equal(s.items[0].se.target_sets, 3);
  assert.equal(s.items[0].se.recommendation_snapshot!.targets.length, 3);
  assert.equal(s.items[1].sets.length, 4);
  assert.deepEqual([c.names, c.save.map((x) => x.id), c.deleteSets], [["a"], [s.items[0].se.id], []]);
  apply(s, [row("a", { target_sets: 1 }), row("b")]);
  assert.equal(s.items[0].sets.length, 2);
  assert.ok(s.items[0].sets.every((x) => x.is_completed));
});

test("a dropped set that was ticked and undone is also deleted on the server", () => {
  const s = start([row("a")]);
  tick(s, 0, 3);
  const last = s.items[0].sets[3];
  last.is_completed = false;
  assert.deepEqual(apply(s, [row("a", { target_sets: 3 })]).deleteSets, [last.id]);
});

test("more sets adds rows, at the weight you're using today", () => {
  const s = start([row("a")]);
  for (const x of s.items[0].sets) x.weight_kg = 70;
  apply(s, [row("a", { target_sets: 6 })]);
  assert.deepEqual(s.items[0].sets.map((x) => x.weight_kg), [70, 70, 70, 70, 70, 70]);
  assert.deepEqual(s.items[0].sets.map((x) => x.set_number), [1, 2, 3, 4, 5, 6]);
});

test("a new rep range moves pre-filled reps, not logged or typed ones", () => {
  const s = start([row("a", { progression_mode: "fixed", min_reps: 10, max_reps: 10 })]);
  tick(s, 0, 0);
  s.items[0].sets[1].reps = 7;
  apply(s, [row("a", { progression_mode: "fixed", min_reps: 12, max_reps: 12 })]);
  assert.deepEqual(s.items[0].sets.map((x) => x.reps), [10, 7, 12, 12]);
});

test("nothing changed in the plan leaves edits made in the workout alone", () => {
  const plan = [row("a"), row("b")];
  const s = start(plan);
  s.items[0].sets.pop();
  s.items.pop();
  assert.equal(planChanged(s, { name: "Push", planned: plan.map((p) => ({ ...p })) }), false);
  const c = apply(s, [row("a", { rest_seconds: 60 }), row("b")]);
  assert.equal(s.items[0].sets.length, 3);
  assert.deepEqual(names(s), ["a"]);
  assert.deepEqual(c.names, ["a"]);
});

test("a swapped exercise takes the old one's place; you stay on that spot", () => {
  const s = start([row("a"), row("b"), row("c")]);
  s.currentIndex = 1;
  const b = s.items[1].se.id;
  const plan = [row("a"), row("x", { id: "p-b" }), row("c")];
  assert.deepEqual(addedExercises(s, plan), ["x"]);
  const c = apply(s, plan, ["x"]);
  assert.deepEqual(names(s), ["a", "x", "c"]);
  assert.equal(s.currentIndex, 1);
  assert.equal(c.save.find((x) => x.id === b)?.status, "skipped");
  assert.deepEqual(s.items.map((it) => it.se.sort_order), [0, 1, 2]);
});

test("an exercise with logged sets stays when the plan drops or swaps it", () => {
  const s = start([row("a"), row("b")]);
  tick(s, 0, 0);
  apply(s, [row("x", { id: "p-a" }), row("b")], ["x"]);
  assert.deepEqual(names(s), ["a", "x", "b"]);
  apply(s, [row("b")]);
  assert.deepEqual(names(s), ["a", "b"]);
});

test("added exercises follow the plan's order and removals keep you on the same exercise", () => {
  const s = start([row("a"), row("b"), row("c")]);
  s.currentIndex = 2;
  apply(s, [row("b"), row("x"), row("c")], ["x"]);
  assert.deepEqual(names(s), ["b", "x", "c"]);
  assert.equal(names(s)[s.currentIndex], "c");
});

test("a new plan order moves the exercises you haven't started", () => {
  const s = start([row("a"), row("b"), row("c")]);
  tick(s, 0, 0);
  apply(s, [row("c"), row("b"), row("a")]);
  assert.deepEqual(names(s), ["a", "c", "b"]);
});

test("a deload workout keeps its halved sets", () => {
  const s = start([row("a")], { deload: true });
  assert.equal(s.items[0].sets.length, 2);
  assert.deepEqual(apply(s, [row("a", { target_sets: 3 })]).names, []);
  apply(s, [row("a", { target_sets: 2 })]);
  assert.equal(s.items[0].sets.length, 1);
});

test("a workout already running before this existed picks up changed targets", () => {
  const s = start([row("a"), row("b")]);
  delete s.plan;
  assert.deepEqual(addedExercises(s, [row("a"), row("b"), row("x")]), []);
  apply(s, [row("a", { target_sets: 2 }), row("b")]);
  assert.deepEqual(s.items.map((it) => it.sets.length), [2, 4]);
});

test("removing every exercise leaves an empty workout, and one can be added again", () => {
  const s = start([row("a")]);
  apply(s, []);
  assert.deepEqual([names(s), s.currentIndex], [[], 0]);
  apply(s, [row("a")], ["a"]);
  assert.deepEqual([names(s), s.currentIndex], [["a"], 0]);
});
