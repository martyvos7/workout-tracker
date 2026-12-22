import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEdits, carryTargets } from "./live-edit.ts";
import type { SetRow } from "./types.ts";

const set = (id: string, weight_kg: number, reps: number, done = false): SetRow => ({
  id, weight_kg, reps, session_exercise_id: "e", user_id: "u", set_number: 1, set_type: "working",
  is_completed: done, completed_at: done ? "2026-12-22T00:00:00Z" : null, notes: null,
});

test("edits apply in order, leave the other number alone and skip unknown sets", () => {
  const items = [{ sets: [set("a", 50, 8, true), set("b", 50, 8)] }];
  const changed = applyEdits(items, [
    { set_id: "a", weight_kg: 55, reps: null },
    { set_id: "a", weight_kg: 57.5, reps: null },
    { set_id: "b", weight_kg: null, reps: 6 },
    { set_id: "gone", weight_kg: 1, reps: 1 },
  ]);
  assert.deepEqual(changed, ["a", "b"]);
  assert.deepEqual(items[0].sets.map((s) => [s.weight_kg, s.reps, s.is_completed]), [[57.5, 8, true], [50, 6, false]]);
});

test("an edit that matches what is already there changes nothing", () => {
  assert.deepEqual(applyEdits([{ sets: [set("a", 50, 8)] }], [{ set_id: "a", weight_kg: 50, reps: 8 }]), []);
});

test("a new weight carries to later untouched sets with the same weight, not from a done set", () => {
  const sets = [set("a", 50, 8, true), set("b", 50, 8), set("c", 50, 8), set("d", 40, 8)];
  assert.deepEqual(carryTargets(sets, sets[1]).map((s) => s.id), ["c"]);
  assert.deepEqual(carryTargets(sets, sets[0]), []);
});
