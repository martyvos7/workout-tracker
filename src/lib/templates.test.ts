import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTemplateData, schemeText, snapshotSplit, templateSummary, type SplitInput } from "./templates.ts";

const p = (exercise_id: string, sort_order: number, extra: Partial<SplitInput["days"][number]["planned"][number]> = {}) => ({
  exercise_id,
  sort_order,
  target_sets: 3,
  min_reps: 8,
  max_reps: 12,
  progression_mode: "double" as const,
  increment_kg: "2.500",
  rest_seconds: 120,
  ...extra,
});

const split: SplitInput = {
  name: " Upper / Lower ",
  days: [
    { name: "Lower", sort_order: 1, archived_at: null, planned: [p("sq", 1, { coach_cue: " Knees out " }), p("rdl", 0)] },
    { name: "Upper", sort_order: 0, archived_at: null, planned: [p("bench", 0, { target_sets: 5, min_reps: 5, max_reps: 5, progression_mode: "fixed" })] },
    { name: "Old", sort_order: 2, archived_at: "2026-01-01T00:00:00Z", planned: [p("x", 0)] },
  ],
};
const names: Record<string, string> = { sq: "Squat", rdl: "Romanian Deadlift", bench: "Bench Press" };

test("snapshotSplit keeps order, targets and cues, drops archived days", () => {
  const d = snapshotSplit(split, (id) => names[id]);
  assert.equal(d.version, 1);
  assert.equal(d.split_name, "Upper / Lower");
  assert.deepEqual(d.days.map((x) => x.name), ["Upper", "Lower"]);
  assert.deepEqual(d.days[1].exercises.map((x) => x.exercise_id), ["rdl", "sq"]);
  assert.equal(d.days[1].exercises[1].coach_cue, "Knees out");
  assert.equal(d.days[1].exercises[0].coach_cue, null);
  assert.equal(d.days[1].exercises[0].increment_kg, 2.5);
  assert.deepEqual(d.days[0].exercises[0], {
    exercise_id: "bench", exercise_name: "Bench Press", target_sets: 5, min_reps: 5, max_reps: 5,
    progression_mode: "fixed", increment_kg: 2.5, rest_seconds: 120, coach_cue: null,
  });
});

test("snapshot is a copy: editing the source split later doesn't change it", () => {
  const src: SplitInput = structuredClone(split);
  const d = snapshotSplit(src, (id) => names[id]);
  const before = JSON.stringify(d);
  src.days[0].planned[0].coach_cue = "changed";
  src.days[0].planned[0].target_sets = 9;
  src.days[0].name = "Renamed";
  assert.equal(JSON.stringify(d), before);
});

test("snapshot survives a JSON round trip unchanged", () => {
  const d = snapshotSplit(split, (id) => names[id]);
  assert.deepEqual(parseTemplateData(JSON.parse(JSON.stringify(d))), d);
});

test("parseTemplateData is defensive", () => {
  assert.deepEqual(parseTemplateData(null), { version: 1, split_name: "", days: [] });
  const d = parseTemplateData({
    days: [
      { name: "", exercises: [{ exercise_id: "a", target_sets: 99, min_reps: 12, max_reps: 3, progression_mode: "nope", increment_kg: 0, rest_seconds: -5 }, { nope: true }, "junk"] },
      "junk",
    ],
  });
  assert.equal(d.days[0].name, "Day 1");
  assert.equal(d.days[1].name, "Day 2");
  assert.deepEqual(d.days[0].exercises, [
    { exercise_id: "a", exercise_name: "Exercise", target_sets: 20, min_reps: 12, max_reps: 12, progression_mode: "double", increment_kg: 2.5, rest_seconds: 0, coach_cue: null },
  ]);
});

test("summary and scheme text", () => {
  const d = snapshotSplit(split, (id) => names[id]);
  assert.equal(templateSummary(d), "2 days · 3 exercises");
  assert.equal(templateSummary({ version: 1, split_name: "", days: [{ name: "A", exercises: [] }] }), "1 day · 0 exercises");
  assert.equal(schemeText({ target_sets: 3, min_reps: 8, max_reps: 12 }), "3 × 8–12");
  assert.equal(schemeText({ target_sets: 5, min_reps: 5, max_reps: 5 }), "5 × 5");
});
