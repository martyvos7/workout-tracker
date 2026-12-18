import { test } from "node:test";
import assert from "node:assert/strict";
import { bestByDay, localDay, outcome, type Challenge } from "./challenge-score.ts";

const sess = (id: string, started_at: string, reps: number) => ({
  id,
  started_at,
  status: "completed",
  exercises: [{ exercise_id: "e", status: "done", target_sets: 1, min_reps: 8, targets: null, sets: [{ weight_kg: 50, reps, set_type: "working", is_completed: true, set_number: 1 }] }],
});

test("bestByDay keeps the best rated workout per local day and skips old days", () => {
  const out = bestByDay([sess("a", "2026-12-10T10:00:00", 8), sess("b", "2026-12-12T09:00:00", 6), sess("c", "2026-12-12T18:00:00", 10)], "2026-12-11");
  assert.equal(out.length, 1);
  assert.equal(out[0].day, "2026-12-12");
  assert.ok(out[0].score > 0 && out[0].score <= 100);
});

test("outcome: live today, decided after, no workout counts as 0", () => {
  const c: Challenge = { id: "1", friend_id: "f", username: "x", day: "2026-12-17", status: "accepted", direction: "outgoing", my_score: 70, their_score: null };
  assert.equal(outcome(c, "2026-12-17"), "live");
  assert.equal(outcome(c, "2026-12-18"), "win");
  assert.equal(outcome({ ...c, my_score: 60, their_score: 60 }, "2026-12-18"), "draw");
  assert.equal(outcome({ ...c, status: "pending" }, "2026-12-18"), "pending");
  assert.equal(localDay(new Date(2026, 0, 5)), "2026-01-05");
});
