import assert from "node:assert/strict";
import { test } from "node:test";

process.env.TZ = "Australia/Melbourne";
const { daysAgo, weekStart } = await import("./dates.ts");

test("a week starts on the local Monday, also east of Greenwich", () => {
  assert.equal(weekStart(new Date(2026, 11, 21, 0, 30).toISOString()), "2026-12-21"); // Monday, just after midnight
  assert.equal(weekStart(new Date(2026, 11, 27, 23, 30).toISOString()), "2026-12-21"); // Sunday night
  assert.equal(weekStart(new Date(2026, 9, 4, 12).toISOString()), "2026-09-28"); // clocks change this Sunday
});

test("days ago follow the calendar, not 24-hour blocks", () => {
  const now = new Date(2026, 11, 22, 7);
  assert.equal(daysAgo(new Date(2026, 11, 22, 6).toISOString(), now), 0);
  assert.equal(daysAgo(new Date(2026, 11, 21, 20).toISOString(), now), 1);
  assert.equal(daysAgo(new Date(2026, 11, 20, 23).toISOString(), now), 2);
});
