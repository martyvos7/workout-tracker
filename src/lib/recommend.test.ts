// Run with: npm test  (Node's built-in test runner with type stripping)
import { test } from "node:test";
import assert from "node:assert/strict";
import { recommend, type HistoryEntry } from "./recommend.ts";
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
  assert.deepEqual(r.targets, [{ weight_kg: 80, reps: 8 }, { weight_kg: 80, reps: 8 }, { weight_kg: 80, reps: 8 }]);
});

test("spec row 2: 80 × 10,9,8 → stay at 80 and add reps", () => {
  const r = run([entry(80, [10, 9, 8])]);
  assert.equal(r.state, "build");
  assert.deepEqual(r.targets.map((t) => t.reps), [10, 9, 9]);
  assert.ok(r.targets.every((t) => t.weight_kg === 80));
});

test("spec row 3: 80 × 12,12,12 → suggest 82.5, at least 8 reps", () => {
  const r = run([entry(80, [12, 12, 12])]);
  assert.equal(r.state, "increase");
  assert.deepEqual(r.targets, [{ weight_kg: 82.5, reps: 8 }, { weight_kg: 82.5, reps: 8 }, { weight_kg: 82.5, reps: 8 }]);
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
  const r = run([entry(20, [12, 12, 12])], { ...P, increment_kg: 1.25 });
  assert.equal(r.targets[0].weight_kg, 21.25);
});

test("PR detection", () => {
  const prior = [{ weight_kg: 80, reps: 8 }, { weight_kg: 80, reps: 7 }];
  const prs = detectPRs([{ weight_kg: 82.5, reps: 8 }], prior);
  assert.ok(prs.some((p) => p.kind === "weight"));
  assert.ok(prs.some((p) => p.kind === "e1rm"));
  assert.ok(detectPRs([{ weight_kg: 80, reps: 9 }], prior).some((p) => p.kind === "reps"));
  assert.equal(detectPRs([{ weight_kg: 80, reps: 8 }], []).length, 0);
});
