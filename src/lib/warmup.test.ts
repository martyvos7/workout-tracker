import { test } from "node:test";
import assert from "node:assert/strict";
import { needsWarmup, warmupPlan, type WarmupExercise } from "./warmup.ts";

const squat: WarmupExercise = { movement_type: "compound", equipment: "barbell", muscle_groups: ["quads", "glutes"] };
const bench: WarmupExercise = { movement_type: "compound", equipment: "barbell", muscle_groups: ["chest", "triceps"] };
const pulldown: WarmupExercise = { movement_type: "compound", equipment: "cable", muscle_groups: ["back", "biceps"] };
const curl: WarmupExercise = { movement_type: "isolation", equipment: "dumbbell", muscle_groups: ["biceps"] };
const pullup: WarmupExercise = { movement_type: "compound", equipment: "bodyweight", muscle_groups: ["back"], is_bodyweight: true };
const base = { increment: 2.5, lastWarmupCount: null, alreadyWarm: false };

test("only loaded compounds get warm-ups", () => {
  assert.equal(needsWarmup(curl), false);
  assert.equal(needsWarmup(pullup), false);
  assert.equal(needsWarmup(pulldown), true);
  assert.equal(warmupPlan({ ...base, exercise: curl, workingKg: 15 }), null);
});

test("heavy squat ramps from the empty bar in 4 sets", () => {
  const p = warmupPlan({ ...base, exercise: squat, workingKg: 160 })!;
  assert.deepEqual(p.sets.map((s) => s.weight_kg), [20, 80, 107.5, 135]);
  assert.equal(p.sets[0].reps, 10);
  assert.ok(p.sets.every((s) => s.weight_kg < 160));
});

test("100 kg bench: bar, then even jumps", () => {
  assert.deepEqual(warmupPlan({ ...base, exercise: bench, workingKg: 97.5 })!.sets.map((s) => `${s.weight_kg}x${s.reps}`), ["20x10", "50x6", "82.5x2"]);
});

test("moderate bench gets 3 sets, all on 2.5 kg plates", () => {
  const p = warmupPlan({ ...base, exercise: bench, workingKg: 80 })!;
  assert.equal(p.sets.length, 3);
  assert.ok(p.sets.every((s) => s.weight_kg % 2.5 === 0 && s.weight_kg < 80));
});

test("lat pulldown at 85 kg gets 3 cable sets, rounded to the stack", () => {
  const p = warmupPlan({ ...base, exercise: pulldown, workingKg: 85, increment: 5 })!;
  assert.deepEqual(p.sets.map((s) => s.weight_kg), [35, 50, 70]);
});

test("already warm muscles: one quick feeler", () => {
  const p = warmupPlan({ ...base, exercise: bench, workingKg: 100, alreadyWarm: true })!;
  assert.equal(p.sets.length, 2);
  assert.match(p.note, /already warm/);
});

test("follows how many warm-ups you did last time, within reason", () => {
  assert.equal(warmupPlan({ ...base, exercise: bench, workingKg: 80, lastWarmupCount: 1 })!.sets.length, 3);
  assert.equal(warmupPlan({ ...base, exercise: bench, workingKg: 80, lastWarmupCount: 5 })!.sets.length, 5);
});

test("no working weight yet: empty-bar starter for barbell, guidance for machines", () => {
  assert.deepEqual(warmupPlan({ ...base, exercise: squat, workingKg: 0 })!.sets, [{ weight_kg: 20, reps: 10 }]);
  const m = warmupPlan({ ...base, exercise: pulldown, workingKg: 0 })!;
  assert.equal(m.sets.length, 0);
});
