import { test } from "node:test";
import assert from "node:assert/strict";
import { rateSessions, shownRatings, type RateSession } from "./rating.ts";

const set = (w: number, r: number, n: number) => ({ weight_kg: w, reps: r, set_type: "working", is_completed: true, set_number: n });
const sess = (id: string, day: number, reps: number[], w = 60, targets: { weight_kg: number; reps: number }[] | null = null): RateSession => ({
  id,
  started_at: `2026-12-${String(day).padStart(2, "0")}T10:00:00Z`,
  status: "completed",
  exercises: [{ exercise_id: "bench", status: "done", target_sets: 3, min_reps: 8, targets, sets: reps.map((r, i) => set(w, r, i + 1)) }],
});

test("beating last time and hitting targets scores top marks", () => {
  const r = rateSessions([sess("a", 1, [8, 8, 8]), sess("b", 3, [10, 10, 9], 60, [{ weight_kg: 60, reps: 10 }, { weight_kg: 60, reps: 10 }, { weight_kg: 60, reps: 9 }])]);
  assert.equal(r.get("b")!.score, 100);
  assert.equal(r.get("b")!.grade, "S");
});

test("matching last time is only average-ish", () => {
  const r = rateSessions([sess("a", 1, [8, 8, 8]), sess("b", 3, [8, 8, 8])]);
  assert.ok(r.get("b")!.score < 72, `got ${r.get("b")!.score}`);
});

test("missing targets and going backwards is rated harshly", () => {
  const r = rateSessions([sess("a", 1, [10, 10, 9]), sess("b", 3, [7, 6], 60, [{ weight_kg: 62.5, reps: 8 }, { weight_kg: 62.5, reps: 8 }, { weight_kg: 62.5, reps: 8 }])]);
  assert.equal(r.get("b")!.grade, "F");
});

test("a skipped planned exercise drags the score down", () => {
  const a = sess("a", 1, [8, 8, 8]);
  const b = sess("b", 3, [9, 9, 9]);
  b.exercises.push({ exercise_id: "fly", status: "skipped", target_sets: 3, min_reps: 10, targets: null, sets: [] });
  const r = rateSessions([a, b]);
  assert.ok(r.get("b")!.score <= 50);
});

test("in-progress sessions are not rated", () => {
  const s = sess("a", 1, [8, 8, 8]);
  s.status = "in_progress";
  assert.equal(rateSessions([s]).size, 0);
});

test("cardio bouts are ignored when rating", () => {
  const a = sess("a", 1, [8, 8, 8]);
  const b = sess("b", 3, [9, 9, 9]);
  const plain = rateSessions([sess("a", 1, [8, 8, 8]), sess("b", 3, [9, 9, 9])]).get("b")!;
  b.exercises.push({
    exercise_id: "incline-walk",
    status: "done",
    target_sets: 1,
    min_reps: 0,
    targets: null,
    sets: [{ weight_kg: 0, reps: 0, set_type: "working", is_completed: true, set_number: 1, duration_sec: 1800 }],
  });
  const r = rateSessions([a, b]).get("b")!;
  assert.equal(r.score, plain.score);
  assert.equal(r.exercises.length, 1);
  assert.ok(!r.exercises.some((e) => e.exercise_id === "incline-walk"));
});

test("a cardio-only session is not rated", () => {
  const s: RateSession = {
    id: "c",
    started_at: "2026-12-05T10:00:00Z",
    status: "completed",
    exercises: [{ exercise_id: "run", status: "done", target_sets: 1, min_reps: 0, targets: null, sets: [{ weight_kg: 0, reps: 0, set_type: "working", is_completed: true, set_number: 1, duration_sec: 600 }] }],
  };
  assert.equal(rateSessions([s]).size, 0);
});

test("a trainer's score replaces the calculated one, also on workouts that aren't rated", () => {
  const list = [{ ...sess("a", 1, [8, 8, 8]), trainer_score: 90 }, sess("b", 3, [8, 8, 8]), { ...sess("c", 5, [8, 8, 8]), is_deload: true, trainer_score: 0 }];
  const calc = rateSessions(list);
  const r = shownRatings(list);
  assert.equal(r.get("a")!.score, 90);
  assert.equal(r.get("a")!.grade, "A");
  assert.equal(r.get("a")!.exercises.length, 1);
  assert.equal(r.get("b")!.score, calc.get("b")!.score);
  assert.equal(r.get("c")!.score, 0);
});
