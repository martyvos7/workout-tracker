import assert from "node:assert/strict";
import { test } from "node:test";

process.env.TZ = "Australia/Melbourne";
const { assignWeekday, isoWeekday, nextUp, weekdayName } = await import("./schedule.ts");

const day = (id: string, weekdays?: number[], archived = false) => ({ id, weekdays, archived_at: archived ? "2026-01-01" : null });
const split = (id: string, days: ReturnType<typeof day>[], is_main?: boolean, archived = false) => ({ id, days, is_main, archived_at: archived ? "2026-01-01" : null });
const did = (id: string | null, at: Date) => ({ workout_day_id: id, started_at: at.toISOString() });
/** December 2026: the 21st is a Monday, the 27th a Sunday. */
const dec = (date: number, hour = 12, minute = 0) => new Date(2026, 11, date, hour, minute);
/** "split/day in N", with "rest" on rest days. */
const show = (r: ReturnType<typeof nextUp>) => r && `${r.split.id}/${r.day.id} in ${r.inDays}${r.restDay ? " rest" : ""}`;

test("weekdays run from Monday to Sunday in local time", () => {
  assert.equal(isoWeekday(dec(21, 0, 30)), 1); // still Sunday in UTC
  assert.equal(isoWeekday(dec(27, 23, 30)), 7);
  assert.equal(weekdayName(1), "Monday");
  assert.equal(weekdayName(7), "Sunday");
  assert.equal(weekdayName(7, "short"), "Sun");
});

test("without a main split or weekdays: the day after the last workout, wrapping; also on old saved plans", () => {
  const splits = [split("s", [day("a"), day("b")]), split("t", [day("c"), day("d")])];
  assert.equal(show(nextUp(splits, [], dec(21))), "s/a in null");
  assert.equal(show(nextUp(splits, [did("c", dec(20)), did("a", dec(19))], dec(21))), "t/d in null");
  assert.equal(show(nextUp(splits, [did("d", dec(20))], dec(21))), "t/c in null");
  // An empty workout starts over at the first day.
  assert.equal(show(nextUp(splits, [did(null, dec(20)), did("a", dec(19))], dec(21))), "s/a in null");
});

test("the main split is followed, and keeps its place when other workouts are done", () => {
  const splits = [split("s", [day("a"), day("b")]), split("t", [day("c"), day("d")], true)];
  assert.equal(show(nextUp(splits, [], dec(21))), "t/c in null");
  assert.equal(show(nextUp(splits, [did("a", dec(20)), did(null, dec(19)), did("c", dec(18))], dec(21))), "t/d in null");
});

test("archived days and splits never come up", () => {
  assert.equal(nextUp([], [], dec(21)), null);
  assert.equal(nextUp([split("s", [day("a", [1])], true, true), split("t", [day("b", [1], true)])], [], dec(21)), null);
  assert.equal(show(nextUp([split("s", [day("a", [1])], true, true), split("t", [day("b")])], [], dec(21))), "t/b in null");
  assert.equal(show(nextUp([split("s", [day("a", [1], true), day("b", [3])], true)], [], dec(21))), "s/b in 2 rest");
  // Only an archived day has a weekday: the days just follow each other.
  assert.equal(show(nextUp([split("s", [day("a", [1], true), day("b"), day("c")], true)], [did("b", dec(20))], dec(21))), "s/c in null");
});

test("a day comes up on its weekdays, with rest days in between", () => {
  const splits = [split("s", [day("glutes", [1, 6]), day("pull", [2]), day("back", [7])], true)];
  assert.equal(show(nextUp(splits, [], dec(21, 0, 30))), "s/glutes in 0");
  assert.equal(show(nextUp(splits, [], dec(22))), "s/pull in 0");
  assert.equal(show(nextUp(splits, [], dec(23))), "s/glutes in 3 rest");
  assert.equal(show(nextUp(splits, [], dec(26))), "s/glutes in 0");
  assert.equal(show(nextUp(splits, [], dec(27, 23, 30))), "s/back in 0");
});

test("a day done today makes way for the next one, by the local calendar", () => {
  const splits = [split("s", [day("glutes", [1, 6]), day("back", [7])], true)];
  assert.equal(show(nextUp(splits, [did("glutes", dec(21, 0, 30))], dec(21, 20))), "s/glutes in 5");
  assert.equal(show(nextUp(splits, [did("back", dec(27, 8))], dec(27, 20))), "s/glutes in 1");
  // Same day in UTC, but it was yesterday here.
  assert.equal(show(nextUp([split("s", [day("a", [1, 2])], true)], [did("a", dec(21, 23))], dec(22, 7))), "s/a in 0");
  // Something else done today doesn't count.
  assert.equal(show(nextUp(splits, [did(null, dec(21, 8)), did("back", dec(21, 7))], dec(21, 20))), "s/glutes in 0");
});

test("the only planned weekday, done today, is next in a week", () => {
  const splits = [split("s", [day("a", [7]), day("b")], true)];
  assert.equal(show(nextUp(splits, [did("a", dec(27, 8))], dec(27, 20))), "s/a in 7");
});

test("two days on one weekday both come up", () => {
  const splits = [split("s", [day("a", [1]), day("b", [1])], true)];
  assert.equal(show(nextUp(splits, [did("a", dec(21, 8))], dec(21, 20))), "s/b in 0");
});

test("without a main split, a split with weekdays is picked up after an empty workout", () => {
  const splits = [split("s", [day("a")]), split("t", [day("b", [1])])];
  assert.equal(show(nextUp(splits, [did(null, dec(20))], dec(21))), "t/b in 0");
  assert.equal(show(nextUp(splits, [did("a", dec(20))], dec(21))), "s/a in null");
});

test("assignWeekday moves, clears and leaves alone", () => {
  const days = [day("a", [1, 6]), day("b", [2]), day("c")];
  assert.deepEqual(assignWeekday(days, 1, "b"), [{ id: "a", weekdays: [6] }, { id: "b", weekdays: [1, 2] }]);
  assert.deepEqual(assignWeekday(days, 7, "c"), [{ id: "c", weekdays: [7] }]);
  assert.deepEqual(assignWeekday(days, 2, null), [{ id: "b", weekdays: [] }]);
  assert.deepEqual(assignWeekday(days, 1, "a"), []);
  assert.deepEqual(assignWeekday(days, 4, null), []);
  assert.deepEqual(days[0].weekdays, [1, 6]); // the plan on screen isn't changed
});
