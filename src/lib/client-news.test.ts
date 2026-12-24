import { test } from "node:test";
import assert from "node:assert/strict";
import { clientNews, type NewsInput } from "./client-news.ts";

const now = new Date("2026-12-23T10:00:00");
const nothing: NewsInput = { now, schedule: null, checkins: [], metrics: [], lastFoodDay: null, hasTargets: false, intakeAt: null, splits: [] };
const weigh = (day: string, weight_kg: number) => ({ user_id: "a", day, weight_kg, steps: null, water_ml: null, updated_at: "" }) as unknown as NewsInput["metrics"][number];

test("a new client: says what is missing", () => {
  const n = clientNews(nothing);
  assert.deepEqual(n.plan, { text: "No plan yet", hot: true });
  assert.equal(n.nutrition.text, "No targets set yet");
  assert.equal(n.body.text, "No weight logged lately");
  assert.equal(n.intake.text, "Not filled in yet");
  assert.equal(n.checkins.hot, false);
});

test("weight compares week averages two weeks apart", () => {
  const body = (metrics: NewsInput["metrics"]) => clientNews({ ...nothing, metrics }).body.text;
  assert.equal(body([weigh("2026-12-05", 82), weigh("2026-12-08", 82), weigh("2026-12-20", 81.2), weigh("2026-12-23", 81.6)]), "Weight down 0.6 kg in 2 weeks");
  assert.equal(body([weigh("2026-12-08", 80), weigh("2026-12-23", 81)]), "Weight up 1.0 kg in 2 weeks");
  assert.equal(body([weigh("2026-12-08", 80), weigh("2026-12-23", 80.04)]), "Weight steady over 2 weeks");
  assert.match(body([weigh("2026-12-20", 80), weigh("2026-12-22", 79.5)]), /^79\.5 kg on /);
});

test("food log: counts days since the last entry", () => {
  const food = (lastFoodDay: string) => clientNews({ ...nothing, lastFoodDay }).nutrition;
  assert.equal(food("2026-12-23").text, "Food logged today");
  assert.equal(food("2026-12-22").text, "Food logged yesterday");
  assert.deepEqual(food("2026-12-20"), { text: "No food logged for 3 days", hot: true });
  assert.equal(food("2026-10-20").hot, false);
});

test("check-ins waiting for the trainer come first", () => {
  const n = clientNews({ ...nothing, checkins: [{ due_on: "2026-12-21", status: "submitted" }, { due_on: "2026-12-14", status: "reviewed" }] });
  assert.deepEqual(n.checkins, { text: "1 check-in waiting for you", hot: true });
});
