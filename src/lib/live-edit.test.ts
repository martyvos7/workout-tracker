import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEdits, carryTargets } from "./live-edit.ts";
import type { SetRow } from "./types.ts";

const set = (id: string, weight_kg: number, reps: number, done = false): SetRow => ({
  id, weight_kg, reps, session_exercise_id: "e", user_id: "u", set_number: 1, set_type: "working",
  is_completed: done, completed_at: done ? "2026-12-22T00:00:00Z" : null, notes: null,
});

test("edits apply in order, leave the other number alone and skip unknown sets", () => {
  const items = [{ id: "e", sets: [set("a", 50, 8, true), set("b", 50, 8)] }];
  const changed = applyEdits(items, [
    { set_id: "a", weight_kg: 55, reps: null },
    { set_id: "a", weight_kg: 57.5, reps: null },
    { set_id: "b", weight_kg: null, reps: 6 },
    { set_id: "gone", weight_kg: 1, reps: 1 },
  ], "u");
  assert.deepEqual(changed, ["a", "b"]);
  assert.deepEqual(items[0].sets.map((s) => [s.weight_kg, s.reps, s.is_completed]), [[57.5, 8, true], [50, 6, false]]);
});

test("an edit that matches what is already there changes nothing", () => {
  assert.deepEqual(applyEdits([{ id: "e", sets: [set("a", 50, 8)] }], [{ set_id: "a", weight_kg: 50, reps: 8 }], "u"), []);
});

test("a new weight carries to later untouched sets with the same weight, not from a done set", () => {
  const sets = [set("a", 50, 8, true), set("b", 50, 8), set("c", 50, 8), set("d", 40, 8)];
  assert.deepEqual(carryTargets(sets, sets[1]).map((s) => s.id), ["c"]);
  assert.deepEqual(carryTargets(sets, sets[0]), []);
});

test("an added set goes last, can be edited afterwards and is never added twice", () => {
  const items = [{ id: "e", sets: [set("a", 50, 8, true)] }];
  const add = { set_id: "n", item_id: "e", weight_kg: 50, reps: 8 };
  assert.deepEqual(applyEdits(items, [add, { set_id: "n", weight_kg: 55, reps: null }], "u"), ["n"]);
  applyEdits(items, [{ ...add, weight_kg: 55 }, { ...add, set_id: "m", item_id: "gone" }], "u");
  assert.deepEqual(items[0].sets.map((s) => [s.id, s.set_number, s.weight_kg, s.reps, s.is_completed]), [["a", 1, 50, 8, true], ["n", 2, 55, 8, false]]);
});

test("added exercises are left to the phone", () => {
  assert.deepEqual(applyEdits([], [{ set_id: null, exercise_id: "x", weight_kg: null, reps: null }], "u"), []);
});
