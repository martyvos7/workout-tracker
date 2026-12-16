import { test } from "node:test";
import assert from "node:assert/strict";
import { searchExercises } from "./search.ts";

const ex = (name: string, equipment: string, muscles: string[]) => ({ name, equipment, muscle_groups: muscles });
const lib = [
  ex("Dumbbell Triceps Kickback", "dumbbell", ["triceps"]),
  ex("Cable Triceps Kickback", "cable", ["triceps"]),
  ex("Cable Glute Kickback", "cable", ["glutes"]),
  ex("Glute Kickback Machine", "machine", ["glutes"]),
  ex("Dumbbell Bench Press", "dumbbell", ["chest"]),
  ex("Barbell Bench Press", "barbell", ["chest"]),
  ex("Lateral Raise", "dumbbell", ["shoulders"]),
  ex("Pull-up (Bodyweight)", "bodyweight", ["back", "biceps"]),
  ex("Weighted Pull-up", "bodyweight", ["back", "biceps"]),
  ex("Leg Press", "machine", ["quads"]),
];
const names = (q: string) => searchExercises(lib, q).map((e) => e.name);

test("kick back finds every kickback", () => {
  for (const q of ["kick back", "kickback", "kickbacks", "kikback"]) assert.equal(names(q).filter((n) => n.includes("Kickback")).length, 4, q);
});
test("dumbell (typo) finds dumbbell exercises", () => {
  const r = names("dumbell");
  assert.ok(r.includes("Dumbbell Bench Press") && r.includes("Lateral Raise") && r.includes("Dumbbell Triceps Kickback"));
  assert.ok(!r.includes("Leg Press"));
});
test("words in any order, synonyms, hyphens", () => {
  assert.deepEqual(names("press bench db"), ["Dumbbell Bench Press"]);
  assert.ok(names("pullup").includes("Pull-up (Bodyweight)"));
  assert.ok(names("latteral").includes("Lateral Raise"));
  assert.equal(names("glute kick")[0].includes("Glute"), true);
});
test("closest first", () => {
  assert.equal(names("leg press")[0], "Leg Press");
});

const lib2 = [
  ...lib,
  ex("Back Squat", "barbell", ["quads", "glutes"]),
  ex("Deadlift", "barbell", ["back", "hamstrings"]),
  ex("Triceps Pushdown", "cable", ["triceps"]),
  ex("Dumbbell Shoulder Press", "dumbbell", ["shoulders"]),
];
const names2 = (q: string) => searchExercises(lib2, q).map((e) => e.name);
test("common spelling mistakes", () => {
  const cases: [string, string][] = [
    ["lateral rasie", "Lateral Raise"],
    ["latral raise", "Lateral Raise"],
    ["tricep", "Triceps Pushdown"],
    ["tricep pushdwon", "Triceps Pushdown"],
    ["benchpress", "Barbell Bench Press"],
    ["bench pres", "Barbell Bench Press"],
    ["sqaut", "Back Squat"],
    ["deadlfit", "Deadlift"],
    ["pulup", "Weighted Pull-up"],
    ["sholder press", "Dumbbell Shoulder Press"],
    ["dumbel", "Dumbbell Bench Press"],
  ];
  for (const [q, want] of cases) assert.ok(names2(q).includes(want), `${q} -> ${names2(q).join(", ")}`);
  assert.equal(names2("lateral rasie")[0], "Lateral Raise");
});
