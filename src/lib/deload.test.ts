import { test } from "node:test";
import assert from "node:assert/strict";
import { deloadAdvice, deloadPrescription, deloadSets, type DeloadSession } from "./deload.ts";

const NOW = new Date("2026-12-20T09:00:00"); // a Sunday
const fmt = (kg: number) => `${kg} kg`;

/** `weeks` of training, `perWeek` sessions each, ending this week. `best(i)` = top weight on the i-th session (oldest first). */
function block(weeks: number, perWeek: number, best: (i: number, total: number) => number, opts: { feltHard?: (i: number, total: number) => boolean; gapWeeksAgo?: number } = {}): DeloadSession[] {
  const out: DeloadSession[] = [];
  const total = weeks * perWeek;
  let i = 0;
  for (let w = weeks - 1; w >= 0; w--) {
    for (let d = 0; d < perWeek; d++) {
      const date = new Date(NOW);
      date.setDate(NOW.getDate() - 6 - w * 7 + d * 2); // Mon, Wed, Fri...
      const kg = best(i, total);
      out.push({
        id: `s${i}`,
        started_at: date.toISOString(),
        status: "completed",
        workout_day_id: "day",
        exercises: ["bench", "squat", "row"].map((id) => ({
          exercise_id: id,
          status: "done",
          target_sets: 3,
          min_reps: 6,
          targets: null,
          felt_hard: opts.feltHard?.(i, total) ?? false,
          sets: [1, 2, 3].map((n) => ({ weight_kg: kg, reps: 8, set_type: "working", is_completed: true, set_number: n })),
        })),
      });
      i++;
    }
  }
  return out;
}

test("too early in a block: no suggestion", () => {
  const a = deloadAdvice(block(3, 3, () => 100), NOW);
  assert.equal(a.level, "none");
  assert.equal(a.weeks, 3);
});

test("4-7 weeks of steady progress: no suggestion", () => {
  const a = deloadAdvice(block(6, 3, (i) => 80 + i * 1), NOW);
  assert.equal(a.level, "none");
});

test("week 5 with stalled lifts: suggested early", () => {
  // Progress for a while, then flat for the last several sessions.
  const a = deloadAdvice(block(5, 3, (i) => Math.min(80 + i * 2, 100)), NOW);
  assert.notEqual(a.level, "none");
  assert.ok(a.reasons.some((r) => r.includes("lifts")));
});

test("8+ weeks always suggests, even while progressing", () => {
  const a = deloadAdvice(block(8, 3, (i) => 80 + i), NOW);
  assert.equal(a.level, "due");
  assert.match(a.reasons[0], /8 weeks/);
});

test("8+ weeks and stalled: overdue", () => {
  const a = deloadAdvice(block(9, 3, (i) => Math.min(80 + i * 2, 110)), NOW);
  assert.equal(a.level, "overdue");
});

test("a recent deload silences it, and a deload resets the block", () => {
  const s = block(9, 3, (i) => Math.min(80 + i * 2, 110));
  s[s.length - 2].is_deload = true; // 3 days ago-ish
  assert.equal(deloadAdvice(s, NOW).level, "none");
});

test("a week off counts as a break", () => {
  const s = block(9, 3, (i) => Math.min(80 + i * 2, 110)).filter((x) => {
    const days = (NOW.getTime() - new Date(x.started_at).getTime()) / 86400000;
    return days < 20 || days > 28; // drop the week 3 weeks ago
  });
  const a = deloadAdvice(s, NOW);
  assert.ok(a.weeks <= 3);
  assert.equal(a.level, "none");
});

test("deload sets follow 3-4 -> 1-2", () => {
  assert.equal(deloadSets(1), 1);
  assert.equal(deloadSets(2), 1);
  assert.equal(deloadSets(3), 2);
  assert.equal(deloadSets(4), 2);
  assert.equal(deloadSets(6), 2);
});

const pres = { target_sets: 4, min_reps: 6, max_reps: 10, progression_mode: "double" as const, increment_kg: 2.5 };
const hist = (kg: number, reps: number) => [{ date: "2026-12-18", felt_hard: false, hold_load: false, sets: [1, 2, 3].map(() => ({ weight_kg: kg, reps, set_type: "working" as const, is_completed: true })) }];

test("compound: 75% of the weight, rounded down to the plate step, 2 sets, no more reps than usual", () => {
  const r = deloadPrescription({ prescription: pres, history: hist(100, 8), exercise: { movement_type: "compound", muscle_groups: ["chest"] }, fmt });
  assert.equal(r.state, "deload");
  assert.equal(r.targets.length, 2);
  assert.equal(r.prescription.target_sets, 2);
  assert.deepEqual(r.targets[0], { weight_kg: 75, reps: 8 });
  assert.match(r.message, /4–5 reps/);
});

test("isolation: 80%", () => {
  const r = deloadPrescription({ prescription: { ...pres, increment_kg: 1 }, history: hist(20, 12), exercise: { movement_type: "isolation", muscle_groups: ["biceps"] }, fmt });
  assert.equal(r.targets[0].weight_kg, 16);
  assert.ok(r.targets[0].reps <= 10);
});

test("weight stays between 70 and 85%", () => {
  for (const kg of [22.5, 47.5, 61, 100, 142.5, 200]) {
    const w = deloadPrescription({ prescription: pres, history: hist(kg, 8), exercise: { movement_type: "compound", muscle_groups: ["quads"] }, fmt }).targets[0].weight_kg;
    assert.ok(w / kg >= 0.68 && w / kg <= 0.85, `${kg} -> ${w}`);
  }
});

test("bodyweight: stop 4-5 reps short", () => {
  const r = deloadPrescription({ prescription: pres, history: hist(0, 12), exercise: { reps_only: true }, fmt });
  assert.equal(r.targets.length, 2);
  assert.equal(r.targets[0].reps, 7);
  assert.equal(r.targets[0].weight_kg, 0);
});

test("no history: easy sets, no targets", () => {
  const r = deloadPrescription({ prescription: pres, history: [], fmt });
  assert.equal(r.targets.length, 0);
  assert.equal(r.prescription.target_sets, 2);
});
