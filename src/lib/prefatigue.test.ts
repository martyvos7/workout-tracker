// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { assessFatigue, fatiguedTargets, freshEquivalent, overlap } from "./prefatigue.ts";
import { recommend, type HistoryEntry } from "./recommend.ts";
import { rateSessions, type RateSession } from "./rating.ts";

const INCLINE = ["chest", "shoulders", "triceps"];
const FLY = { name: "Cable Fly", muscle_groups: ["chest"], sets: 3 };

test("overlap: same primary is full, helpers count less", () => {
  assert.equal(overlap(INCLINE, ["chest"]), 1);
  assert.equal(overlap(["triceps"], INCLINE), 0.5);
  assert.equal(overlap(INCLINE, ["triceps"]), 0.35);
  assert.equal(overlap(INCLINE, ["quads"]), 0);
});

test("flys before incline press (normally first) lowers targets a few %", () => {
  const f = assessFatigue(INCLINE, [FLY], 0);
  assert.ok(f.pct > 0.05 && f.pct < 0.09, String(f.pct));
  assert.deepEqual(f.after, ["Cable Fly"]);
  const t = fatiguedTargets([{ weight_kg: 60, reps: 10 }, { weight_kg: 60, reps: 10 }], f.pct, { min_reps: 6, increment_kg: 2.5 });
  assert.ok(t.every((x) => x.weight_kg === 60 && x.reps >= 7 && x.reps <= 9), JSON.stringify(t));
});

test("doing the plan in order means no adjustment", () => {
  assert.equal(assessFatigue(INCLINE, [FLY], 3).pct, 0);
  assert.equal(assessFatigue(INCLINE, [{ name: "Squat", muscle_groups: ["quads"], sets: 4 }], 0).pct, 0);
});

test("weight steps down when reps would fall below the range", () => {
  const t = fatiguedTargets([{ weight_kg: 80, reps: 8 }], 0.1, { min_reps: 8, increment_kg: 2.5 });
  assert.ok(t[0].weight_kg < 80 && t[0].weight_kg >= 72, JSON.stringify(t));
});

test("fresh equivalent adds back what fatigue took, never less", () => {
  const eq = freshEquivalent([{ weight_kg: 60, reps: 8 }], 0.065);
  assert.ok(eq[0].reps >= 10 && eq[0].reps <= 11, JSON.stringify(eq));
});

const P = { target_sets: 3, min_reps: 6, max_reps: 10, progression_mode: "double" as const, increment_kg: 2.5 };
const entry = (reps: number[], date: string, fatigue_pct = 0): HistoryEntry => ({ date, felt_hard: false, hold_load: false, fatigue_pct, sets: reps.map((r) => ({ weight_kg: 60, reps: r, set_type: "working", is_completed: true })) });
const run = (h: HistoryEntry[]) => recommend({ prescription: P, history: h, regressionsBeforeReduce: 2, fmt: (k) => `${k} kg`, style: "push" });

test("a weak pre-fatigued day is ignored, not a regression", () => {
  const r = run([entry([6, 5, 5], "2026-12-19", 0.07), entry([9, 8, 8], "2026-12-15")]);
  assert.notEqual(r.state, "reduce");
  assert.equal(r.title, "Build reps");
  assert.ok(r.targets.reduce((a, t) => a + t.reps, 0) > 25, JSON.stringify(r.targets));
});

test("hitting adjusted targets while pre-fatigued still progresses", () => {
  const r = run([entry([8, 8, 8], "2026-12-19", 0.07), entry([9, 9, 8], "2026-12-15")]);
  // 8s while tired ≈ 10s fresh → top of range → heavier next time.
  assert.equal(r.state, "increase");
});

test("rating: progress vs last time uses fresh-equivalent reps", () => {
  const mk = (id: string, day: string, reps: number[], fatigue_pct = 0): RateSession => ({
    id, started_at: day, status: "completed",
    exercises: [{ exercise_id: "inc", status: "done", target_sets: 3, min_reps: 6, targets: null, fatigue_pct, sets: reps.map((r, i) => ({ weight_kg: 60, reps: r, set_type: "working", is_completed: true, set_number: i + 1 })) }],
  });
  const plain = rateSessions([mk("a", "2026-12-10", [9, 9, 9]), mk("b", "2026-12-12", [8, 8, 8])]).get("b")!;
  const tired = rateSessions([mk("a", "2026-12-10", [9, 9, 9]), mk("b", "2026-12-12", [8, 8, 8], 0.07)]).get("b")!;
  assert.equal(plain.exercises[0].trend, "down");
  assert.equal(tired.exercises[0].trend, "up");
});
