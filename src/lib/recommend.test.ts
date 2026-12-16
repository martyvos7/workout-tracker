// Run with: npm test  (Node's built-in test runner with type stripping)
import { test } from "node:test";
import assert from "node:assert/strict";
import { exerciseProfile, recommend, type HistoryEntry } from "./recommend.ts";
import { detectPRs } from "./records.ts";

import type { ProgressionMode } from "./types.ts";
const P: { target_sets: number; min_reps: number; max_reps: number; progression_mode: ProgressionMode; increment_kg: number } = { target_sets: 3, min_reps: 8, max_reps: 12, progression_mode: "double", increment_kg: 2.5 };
const fmt = (kg: number) => `${kg} kg`;
const entry = (w: number | number[], reps: number[], extra: Partial<HistoryEntry> = {}, date = "2026-12-10T10:00:00Z"): HistoryEntry => ({
  date,
  felt_hard: false,
  hold_load: false,
  sets: reps.map((r, i) => ({ weight_kg: Array.isArray(w) ? w[i] : w, reps: r, set_type: "working", is_completed: true })),
  ...extra,
});
const run = (history: HistoryEntry[], p = P, n = 2) => recommend({ prescription: p, history, regressionsBeforeReduce: n, fmt });

test("spec row 1: 80 × 8,8,7 → stay at 80, aim 8,8,8", () => {
  const r = run([entry(80, [8, 8, 7])]);
  assert.equal(r.state, "build");
  assert.ok(r.targets.every((t) => t.weight_kg === 80 && t.reps >= 8));
});

test("spec row 2: 80 × 10,9,8 → stay at 80 and add reps", () => {
  const r = run([entry(80, [10, 9, 8])]);
  assert.equal(r.state, "build");
  const total = r.targets.reduce((a, t) => a + t.reps, 0);
  assert.ok(total > 27, "adds reps");
  assert.ok(r.targets.every((t) => t.weight_kg === 80));
});

test("spec row 3: 80 × 12,12,12 → suggest 82.5, at least 8 reps", () => {
  const r = run([entry(80, [12, 12, 12])]);
  assert.equal(r.state, "increase");
  assert.ok(r.targets.every((t) => t.weight_kg === 82.5 && t.reps >= 8 && t.reps <= 12));
  assert.match(r.message, /82.5 kg/);
});

test("spec row 4: 82.5 × 8,8,7 → stay at 82.5", () => {
  const r = run([entry(82.5, [8, 8, 7])]);
  assert.equal(r.state, "build");
  assert.ok(r.targets.every((t) => t.weight_kg === 82.5));
});

test("no history → new", () => {
  assert.equal(run([]).state, "new");
});

test("manual mode → no automatic recommendation", () => {
  assert.equal(run([entry(80, [12, 12, 12])], { ...P, progression_mode: "manual" }).state, "manual");
});

test("fewer completed sets than prescribed never increases", () => {
  const r = run([entry(80, [12, 12])]);
  assert.equal(r.state, "build");
  assert.equal(r.targets.length, 3);
  assert.ok(r.targets.every((t) => t.weight_kg === 80));
});

test("marked unusually hard blocks the increase", () => {
  assert.equal(run([entry(80, [12, 12, 12], { felt_hard: true })]).state, "repeat");
});

test("hold load blocks the increase", () => {
  assert.equal(run([entry(80, [12, 12, 12], { hold_load: true })]).state, "repeat");
});

test("warm-up and drop sets don't trigger the overload rule", () => {
  const e = entry(80, [8, 8, 8]);
  e.sets.push({ weight_kg: 60, reps: 12, set_type: "warmup", is_completed: true }, { weight_kg: 60, reps: 12, set_type: "drop", is_completed: true });
  const r = run([e]);
  assert.equal(r.state, "build");
  // Incomplete sets are ignored too.
  const e2 = entry(80, [12, 12, 12]);
  e2.sets[2].is_completed = false;
  assert.equal(run([e2]).state, "build");
});

test("one poor session → repeat, not reduce", () => {
  const r = run([entry(80, [6, 6, 5], {}, "2026-12-12T10:00:00Z"), entry(80, [10, 9, 9], {}, "2026-12-08T10:00:00Z")]);
  assert.equal(r.state, "repeat");
  assert.ok(r.targets.every((t) => t.weight_kg === 80));
});

test("repeated regressions → cautious reduce suggestion; disabled when 0", () => {
  const h = [entry(80, [5, 5, 5], {}, "2026-12-14"), entry(80, [7, 7, 6], {}, "2026-12-10"), entry(80, [10, 10, 9], {}, "2026-12-06")];
  const r = run(h);
  assert.equal(r.state, "reduce");
  assert.match(r.message, /Consider/);
  assert.notEqual(run(h, P, 0).state, "reduce");
});

test("mixed weights are preserved set by set", () => {
  const r = run([entry([80, 77.5, 75], [10, 10, 10])]);
  assert.deepEqual(r.targets.map((t) => t.weight_kg), [80, 77.5, 75]);
  const inc = run([entry([80, 77.5, 75], [12, 12, 12])]);
  assert.deepEqual(inc.targets.map((t) => t.weight_kg), [82.5, 80, 77.5]);
});

test("fixed reps: increase only when all sets hit the target", () => {
  const F = { ...P, progression_mode: "fixed" as const, min_reps: 5, max_reps: 5 };
  assert.equal(run([entry(100, [5, 5, 4])], F).state, "repeat");
  const r = run([entry(100, [5, 5, 5])], F);
  assert.equal(r.state, "increase");
  assert.deepEqual(r.targets[0], { weight_kg: 102.5, reps: 5 });
});

test("decimal increments", () => {
  const r = run([entry(40, [12, 12, 12])], { ...P, increment_kg: 1.25 });
  assert.equal(r.targets[0].weight_kg, 41.25);
});

test("PR detection", () => {
  const prior = [{ weight_kg: 80, reps: 8 }, { weight_kg: 80, reps: 7 }];
  const prs = detectPRs([{ weight_kg: 82.5, reps: 8 }], prior);
  assert.ok(prs.some((p) => p.kind === "weight"));
  assert.ok(prs.some((p) => p.kind === "e1rm"));
  assert.ok(detectPRs([{ weight_kg: 80, reps: 9 }], prior).some((p) => p.kind === "reps"));
  assert.equal(detectPRs([{ weight_kg: 80, reps: 8 }], []).length, 0);
});

// ---------------------------------------------------------------------------
// Exercise-aware progression (v2)
// ---------------------------------------------------------------------------
const bench = { movement_type: "compound" as const, muscle_groups: ["chest", "triceps"] };
const squat = { movement_type: "compound" as const, muscle_groups: ["quads", "glutes"] };
const lateral = { movement_type: "isolation" as const, muscle_groups: ["shoulders"] };
const go = (h: HistoryEntry[], p: typeof P, exercise: object, style: "conservative" | "standard" | "push") =>
  recommend({ prescription: p, history: h, regressionsBeforeReduce: 2, fmt, exercise, style });

test("exercise profiles", () => {
  assert.equal(exerciseProfile(bench).kind, "upper_compound");
  assert.equal(exerciseProfile(squat).kind, "lower_compound");
  assert.equal(exerciseProfile(lateral).kind, "small_isolation");
  assert.equal(exerciseProfile({ movement_type: "isolation", muscle_groups: ["quads"] }).kind, "large_isolation");
});

test("lateral raises: a 25% dumbbell jump is not suggested at the top of the range; push reps first", () => {
  const p = { ...P, min_reps: 10, max_reps: 15, increment_kg: 2 };
  const r = go([entry(8, [15, 15, 15])], p, lateral, "push");
  assert.equal(r.state, "build");
  assert.equal(r.title, "Push reps first");
  assert.ok(r.targets.every((t) => t.weight_kg === 8 && t.reps > 15));
});

test("lateral raises: once reps clearly outgrow the weight, the jump is taken and reps reset", () => {
  const p = { ...P, min_reps: 10, max_reps: 15, increment_kg: 2 };
  const r = go([entry(8, [18, 18, 18])], p, lateral, "push");
  assert.equal(r.state, "increase");
  assert.equal(r.targets[0].weight_kg, 10);
  assert.ok(r.targets[0].reps < 15);
});

test("big lower-body lift with momentum can jump two increments on push, one on conservative", () => {
  const h = [entry(100, [12, 12, 12], {}, "2026-12-14"), entry(97.5, [12, 11, 11], {}, "2026-12-10"), entry(95, [12, 11, 10], {}, "2026-12-06")];
  assert.equal(go(h, P, squat, "push").targets[0].weight_kg, 105);
  assert.equal(go(h, P, squat, "conservative").targets[0].weight_kg, 102.5);
});

test("upper compound never jumps more than ~5% even on push", () => {
  const r = go([entry(80, [15, 15, 15])], P, bench, "push");
  assert.equal(r.state, "increase");
  assert.ok(r.targets[0].weight_kg <= 82.5);
});

test("predicted reps after a jump stay inside the rep range", () => {
  for (const style of ["conservative", "standard", "push"] as const) {
    const r = go([entry(80, [12, 12, 12])], P, bench, style);
    assert.ok(r.targets.every((t) => t.reps >= 8 && t.reps <= 12), style);
  }
});

test("heavy set-to-set drop-off consolidates reps before adding weight", () => {
  const r = go([entry(80, [14, 12, 9])], P, bench, "push");
  assert.notEqual(r.state, "increase");
});

test("push adds more reps per session than conservative", () => {
  const total = (s: "conservative" | "push") => go([entry(80, [9, 9, 9])], P, bench, s).targets.reduce((a, t) => a + t.reps, 0);
  assert.ok(total("push") > total("conservative"));
});

test("bodyweight: reps first, then added load", () => {
  const bw = { movement_type: "compound" as const, muscle_groups: ["back"], is_bodyweight: true };
  assert.equal(go([entry(0, [12, 12, 12])], P, bw, "standard").state, "build");
  assert.equal(go([entry(0, [14, 14, 14])], P, bw, "standard").state, "increase");
});

test("bodyweight reps-only: never adds load, keeps adding reps", () => {
  const bw = { movement_type: "compound" as const, muscle_groups: ["back"], is_bodyweight: true, reps_only: true };
  for (const reps of [[8, 7, 6], [14, 14, 14], [25, 25, 25]]) {
    const r = go([entry(0, reps)], P, bw, "push");
    assert.equal(r.state, "build");
    assert.ok(r.targets.every((t) => t.weight_kg === 0));
    assert.ok(r.targets.reduce((a, t) => a + t.reps, 0) > reps.reduce((a, b) => a + b, 0));
  }
});
