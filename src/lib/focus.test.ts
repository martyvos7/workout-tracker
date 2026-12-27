import { test } from "node:test";
import assert from "node:assert/strict";
import { deloadAdvice } from "./deload.ts";
import { applyPlan, planChanged } from "./plan-sync.ts";
import { rateSessions, type RateSession } from "./rating.ts";
import type { HistoryEntry } from "./recommend.ts";
import { snapshotSplit, parseTemplateData } from "./templates.ts";
import type { Exercise, Focus, PlannedExercise, Profile, WorkoutSession } from "./types.ts";
import { buildItem, buildPastItem, type LocalSession } from "./workout-build.ts";

const profile = { preferred_units: "kg", default_target_sets: 3, default_min_reps: 8, default_max_reps: 12, default_increment_kg: 2.5, default_rest_seconds: 90, regressions_before_reduce: 2, progression_style: "push" } as Profile;
const bench = { id: "bench", name: "Incline Barbell Bench Press", muscle_groups: ["chest"], equipment: "barbell", movement_type: "compound", is_bodyweight: false, reps_only: false } as Exercise;
const plan = (extra: Partial<PlannedExercise> = {}): PlannedExercise => ({ id: "p", workout_day_id: "d", user_id: "u", exercise_id: "bench", sort_order: 0, target_sets: 3, min_reps: 8, max_reps: 12, progression_mode: "double", increment_kg: 2.5, rest_seconds: 90, ...extra });
const strength = (extra: Partial<PlannedExercise> = {}) => plan({ focus: "strength", min_reps: 3, max_reps: 6, ...extra });
const past = (day: number, w: number, reps: number, focus?: Focus): HistoryEntry => ({ date: `2026-12-${String(day).padStart(2, "0")}T00:00:00Z`, felt_hard: false, hold_load: false, focus, sets: Array.from({ length: 3 }, () => ({ weight_kg: w, reps, set_type: "working" as const, is_completed: true })) });
const build = (planned: PlannedExercise, history: HistoryEntry[], extra: { deload?: boolean; exercise?: Exercise } = {}) => buildItem({ sessionId: "s", userId: "u", exercise: extra.exercise ?? bench, planned, profile, history, sortOrder: 0, deload: extra.deload });

const mixed = [past(20, 70, 9), past(18, 90, 4, "strength"), past(15, 70, 8, "hypertrophy")];

test("each focus follows its own last session, not the most recent one", () => {
  const heavy = build(strength(), mixed);
  assert.equal(heavy.se.recommendation_snapshot!.based_on!.date, mixed[1].date);
  assert.deepEqual(heavy.sets.map((x) => x.weight_kg), [90, 90, 90]);
  assert.deepEqual(heavy.history, [mixed[1]]);
  assert.equal(heavy.se.focus, "strength");
  const light = build(plan({ focus: "hypertrophy" }), [past(21, 90, 4, "strength"), ...mixed]);
  assert.equal(light.se.recommendation_snapshot!.based_on!.date, mixed[0].date);
  assert.deepEqual(light.sets.map((x) => x.weight_kg), [70, 70, 70]);
});

test("the first strength session starts from an estimate, heavier with fewer reps", () => {
  const rec = build(strength(), [past(20, 80, 10)]).se.recommendation_snapshot!;
  assert.equal(rec.title, "First strength session");
  assert.deepEqual(rec.targets, Array(3).fill({ weight_kg: 85, reps: 5 }));
  assert.equal(rec.based_on, null);
});

test("no estimate for manual mode, bodyweight sets or a brand new exercise", () => {
  assert.deepEqual(build(strength({ progression_mode: "manual" }), [past(20, 80, 10)]).se.recommendation_snapshot!.targets, []);
  assert.deepEqual(build(strength(), [past(20, 0, 10)]).se.recommendation_snapshot!.targets, []);
  assert.equal(build(strength(), []).se.recommendation_snapshot!.title, "No history yet");
});

test("a deload before the first strength session is still lighter than usual", () => {
  const t = build(strength(), [past(20, 80, 10)], { deload: true }).se.recommendation_snapshot!.targets;
  assert.ok(t.length && t.every((x) => x.weight_kg > 0 && x.weight_kg < 80));
});

const running = (planned: PlannedExercise): LocalSession => ({ session: { id: "s", user_id: "u", name: "Push", status: "in_progress" } as LocalSession["session"], items: [build(planned, mixed)], currentIndex: 0, plan: [planned] });

test("switching the focus in the plan during a workout switches what it compares with, and back", () => {
  const s = running(plan());
  const heavy = { name: "Push", planned: [strength()] };
  assert.ok(planChanged(s, heavy));
  applyPlan(s, heavy, { profile, added: new Map() });
  assert.equal(s.items[0].se.focus, "strength");
  assert.deepEqual(s.items[0].sets.map((x) => x.weight_kg), [90, 90, 90]);
  assert.equal(s.items[0].history[0].date, mixed[1].date);
  applyPlan(s, { name: "Push", planned: [plan()] }, { profile, added: new Map() });
  assert.deepEqual(s.items[0].sets.map((x) => x.weight_kg), [70, 70, 70]);
  assert.equal(s.items[0].history.length, 2);
});

test("an exercise finished today keeps its focus when the plan changes for next time", () => {
  const s = running(plan());
  for (const x of s.items[0].sets) Object.assign(x, { is_completed: true, completed_at: "2026-12-22T00:00:00Z" });
  applyPlan(s, { name: "Push", planned: [strength()] }, { profile, added: new Map() });
  assert.equal(s.items[0].se.focus, "hypertrophy");
  assert.equal(s.items[0].se.min_reps, 8);
});

test("a plan saved on the phone before focus existed is not seen as changed", () => {
  assert.equal(planChanged(running(plan()), { name: "Push", planned: [plan({ focus: "hypertrophy" })] }), false);
});

const rated = (id: string, day: number, w: number, reps: number, focus?: Focus): RateSession => ({
  id, started_at: `2026-12-${String(day).padStart(2, "0")}T10:00:00Z`, status: "completed",
  exercises: [{ exercise_id: "bench", focus, status: "done", target_sets: 3, min_reps: 3, targets: null, sets: [1, 2, 3].map((n) => ({ weight_kg: w, reps, set_type: "working", is_completed: true, set_number: n })) }],
});

test("ratings compare with the last session of the same focus", () => {
  const r = rateSessions([rated("a", 1, 70, 10), rated("b", 3, 90, 5, "strength"), rated("c", 5, 70, 11, "hypertrophy"), rated("d", 7, 92.5, 5, "strength")]);
  assert.deepEqual(["a", "b", "c", "d"].map((id) => r.get(id)!.exercises[0].trend), ["new", "new", "up", "up"]);
});

test("a lift that improves on both kinds of days doesn't count as stalled", () => {
  const all = Array.from({ length: 24 }, (_, i): RateSession => {
    const heavy = i % 2 === 1;
    const s = rated(String(i), 1, heavy ? 90 + i : 60 + i, heavy ? 3 : 8, heavy ? "strength" : "hypertrophy");
    return { ...s, started_at: new Date(Date.UTC(2026, 10, 1 + i * 2, 10)).toISOString() };
  });
  const a = deloadAdvice(all, new Date(Date.UTC(2026, 11, 19)));
  assert.deepEqual([a.lifts, a.stalled], [2, 0]);
});

test("templates keep strength and leave the default out", () => {
  const p = (id: string, focus?: Focus) => ({ ...plan(), exercise_id: id, focus });
  const data = snapshotSplit({ name: "UL", days: [{ name: "Upper", sort_order: 0, archived_at: null, planned: [p("a", "strength"), p("b", "hypertrophy")] }] }, (id) => id);
  assert.deepEqual(parseTemplateData(JSON.parse(JSON.stringify(data))).days[0].exercises.map((x) => x.focus), ["strength", undefined]);
});

test("an exercise added to a finished workout starts from the time before it, done and without a target", () => {
  const session = { id: "s", user_id: "client", started_at: "2026-12-10T00:00:00Z", completed_at: "2026-12-10T01:00:00Z" } as WorkoutSession;
  const e = buildPastItem({ session, exercise: bench, profile, history: [past(20, 90, 5), past(5, 60, 9)], sortOrder: 4 });
  assert.deepEqual([e.user_id, e.sort_order, e.status, e.recommendation_snapshot], ["client", 4, "done", null]);
  assert.deepEqual(e.sets.map((x) => [x.user_id, x.weight_kg, x.reps, x.is_completed, x.completed_at]), [["client", 60, 9, true, "2026-12-10T01:00:00Z"]]);
  const run = { ...bench, id: "run", name: "Treadmill Run", cardio_metrics: ["speed"] } as Exercise;
  assert.deepEqual(buildPastItem({ session, exercise: run, profile, history: [], sortOrder: 0 }).sets.map((x) => [x.duration_sec, x.is_completed]), [[1200, true]]);
});
