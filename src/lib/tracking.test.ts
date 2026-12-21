import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  addWater,
  dayKey,
  defaultCompare,
  dequeue,
  enqueue,
  fitWithin,
  fmtLitres,
  groupByDay,
  normalizeMetric,
  parseCount,
  parseWeight,
  photoFor,
  photoPath,
  trendChange,
  weightTrend,
  windowAverage,
  withPending,
  type DailyMetric,
  type ProgressPhoto,
} from "./tracking-math.ts";

const U = "u1";
const m = (day: string, weight_kg: number | null, steps: number | null = null, water_ml: number | null = null): DailyMetric => ({ user_id: U, day, weight_kg, steps, water_ml });

test("day helpers work in local days across month ends", () => {
  assert.equal(dayKey(new Date(2026, 11, 21, 23, 59)), "2026-12-21");
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
});

test("windowAverage counts only logged days in the window", () => {
  const rows = [m("2026-12-14", null, 20000), m("2026-12-15", null, 8000), m("2026-12-18", null, 6000), m("2026-12-21", null, null, 2000)];
  // 7 days ending 21st = 15th..21st: steps 8000 and 6000.
  assert.deepEqual(windowAverage(rows, "steps", "2026-12-21"), { avg: 7000, count: 2 });
  assert.deepEqual(windowAverage(rows, "water_ml", "2026-12-21"), { avg: 2000, count: 1 });
  assert.equal(windowAverage(rows, "weight_kg", "2026-12-21"), null);
});

test("weightTrend keeps the window, sorts oldest first and smooths with a 7-day mean", () => {
  const rows = [m("2026-12-21", 79), m("2026-11-01", 90), m("2026-12-19", 81), m("2026-12-20", null, 5000), m("2026-12-15", 80)];
  const pts = weightTrend(rows, "2026-12-21", 30);
  assert.deepEqual(pts.map((p) => p.day), ["2026-12-15", "2026-12-19", "2026-12-21"]);
  assert.equal(pts[0].avg7, 80);
  assert.equal(pts[1].avg7, 80.5);
  assert.equal(pts[2].avg7, 80); // 80, 81, 79
  assert.equal(trendChange(pts), 0);
  // 90-day window also includes 1 Nov.
  assert.equal(weightTrend(rows, "2026-12-21", 90).length, 4);
  assert.equal(trendChange([]), null);
});

test("trendChange uses smoothed values", () => {
  const rows = [m("2026-12-01", 82), m("2026-12-02", 82.4), m("2026-12-20", 80.2), m("2026-12-21", 80.0)];
  const pts = weightTrend(rows, "2026-12-21", 30);
  assert.equal(trendChange(pts), -1.9); // 82 -> 80.1
});

test("parseWeight rounds to one decimal and validates", () => {
  assert.equal(parseWeight("80,46"), 80.5);
  assert.equal(parseWeight(" 79.94 "), 79.9);
  assert.equal(parseWeight(""), null);
  assert.throws(() => parseWeight("8"));
  assert.throws(() => parseWeight("abc"));
});

test("parseCount accepts separators and rejects decimals", () => {
  assert.equal(parseCount("12,345", 200000, "Steps"), 12345);
  assert.equal(parseCount("", 200000, "Steps"), null);
  assert.throws(() => parseCount("-1", 200000, "Steps"));
  assert.throws(() => parseCount("300000", 200000, "Steps"));
});

test("water buttons add 250 ml and clamp", () => {
  assert.equal(addWater(null), 250);
  assert.equal(addWater(1750), 2000);
  assert.equal(addWater(100, -250), 0);
  assert.equal(addWater(19900), 20000);
  assert.equal(fmtLitres(2250), "2.25");
  assert.equal(fmtLitres(null), "—");
});

test("normalizeMetric turns numeric strings into numbers", () => {
  assert.deepEqual({ ...normalizeMetric({ user_id: U, day: "2026-12-21", weight_kg: "80.40", steps: 9000, water_ml: null }), updated_at: undefined }, { ...m("2026-12-21", 80.4, 9000, null), updated_at: undefined });
});

test("queue merges per day, survives in-flight edits and overlays server rows", () => {
  let q = enqueue([], { user_id: U, day: "2026-12-21", patch: { weight_kg: 80 } });
  q = enqueue(q, { user_id: U, day: "2026-12-21", patch: { water_ml: 500 } });
  q = enqueue(q, { user_id: U, day: "2026-12-20", patch: { steps: 100 } });
  assert.equal(q.length, 2);
  assert.deepEqual(q[0].patch, { weight_kg: 80, water_ml: 500 });

  const sent = { ...q[0], patch: { ...q[0].patch } };
  // While sending, the user tapped +250 again.
  const during = enqueue(q, { user_id: U, day: "2026-12-21", patch: { water_ml: 750 } });
  assert.equal(dequeue(during, sent).length, 2, "newer value stays queued");
  assert.equal(dequeue(q, sent).length, 1, "sent value leaves the queue");

  const merged = withPending([m("2026-12-21", 81, 4000, 250)], during, U);
  assert.deepEqual(merged.map((r) => r.day), ["2026-12-20", "2026-12-21"]);
  assert.deepEqual(merged[1], { user_id: U, day: "2026-12-21", weight_kg: 80, steps: 4000, water_ml: 750 });
  assert.equal(withPending([], during, "someone-else").length, 0);
});

test("fitWithin scales the long side to 1600 and never upscales", () => {
  assert.deepEqual(fitWithin(4032, 3024), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3024, 4032), { width: 1200, height: 1600 });
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(5000, 3), { width: 1600, height: 1 });
  assert.deepEqual(fitWithin(0, 100), { width: 0, height: 0 });
});

test("photos group by day and compare by pose", () => {
  const p = (id: string, taken_on: string, pose: ProgressPhoto["pose"], created_at = "2026-12-21T10:00:00Z"): ProgressPhoto => ({ id, user_id: U, taken_on, pose, path: photoPath(U, id), created_at });
  const photos = [p("a", "2026-12-01", "side"), p("b", "2026-12-01", "front"), p("c", "2026-12-21", "front"), p("d", "2026-12-10", "back"), p("e", "2026-12-21", "front", "2026-12-21T11:00:00Z")];
  const g = groupByDay(photos);
  assert.deepEqual(g.map((x) => x.day), ["2026-12-21", "2026-12-10", "2026-12-01"]);
  assert.deepEqual(g[2].photos.map((x) => x.id), ["b", "a"]);
  assert.equal(photoFor(photos, "2026-12-21", "front")?.id, "e");
  assert.equal(photoFor(photos, "2026-12-21", "back"), null);
  assert.deepEqual(defaultCompare(photos, "front"), { before: "2026-12-01", after: "2026-12-21" });
  assert.equal(defaultCompare(photos, "back"), null);
  assert.equal(photoPath("u", "x"), "u/x.jpg");
});
