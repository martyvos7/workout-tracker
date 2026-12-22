import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  answerText,
  buildAnswers,
  checkinPeriod,
  checkinStatus,
  closesAt,
  DEFAULT_FORM,
  latestDueOn,
  mean,
  nextDueAfter,
  normalizeQuestions,
  pickVoiceMime,
  toDay,
  validateAnswers,
  weekdayOf,
  type Question,
} from "./checkins.ts";

// 2026-12-21 is a Monday.
const at = (day: string, h = 0, m = 0) => {
  const [y, mo, d] = day.split("-").map(Number);
  return new Date(y, mo - 1, d, h, m);
};
const weekly = (weekday: number, window_hours = 48, created_at: string | null = "2026-11-01T12:00:00") => ({ frequency: "weekly" as const, weekday, window_hours, active: true, created_at });
const daily = (window_hours = 12) => ({ frequency: "daily" as const, weekday: null, window_hours, active: true, created_at: "2026-11-01T12:00:00" });

test("calendar helpers", () => {
  assert.equal(weekdayOf("2026-12-21"), 1);
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
  assert.equal(toDay(at("2026-12-21", 23, 59)), "2026-12-21");
  assert.deepEqual(checkinPeriod("2026-12-21").days, ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"]);
});

test("latest and next due dates", () => {
  assert.equal(latestDueOn(weekly(1), "2026-12-21"), "2026-12-21"); // due day itself
  assert.equal(latestDueOn(weekly(1), "2026-12-23"), "2026-12-21");
  assert.equal(latestDueOn(weekly(0), "2026-12-21"), "2026-12-20"); // Sunday before
  assert.equal(latestDueOn(weekly(2), "2026-12-21"), "2026-12-15"); // Tuesday last week
  assert.equal(nextDueAfter(weekly(1), "2026-12-21"), "2026-12-28");
  assert.equal(nextDueAfter(weekly(5), "2026-12-21"), "2026-12-25");
  assert.equal(latestDueOn(daily(), "2026-12-21"), "2026-12-21");
  assert.equal(nextDueAfter(daily(), "2026-12-31"), "2027-01-01");
});

test("window: open from due date start for window_hours, then overdue", () => {
  const s = weekly(1, 48);
  assert.equal(closesAt("2026-12-21", 48).getTime(), at("2026-12-23").getTime());
  let st = checkinStatus(s, at("2026-12-21", 0, 0), {});
  assert.equal(st.state, "open");
  assert.equal(st.dueOn, "2026-12-21");
  st = checkinStatus(s, at("2026-12-22", 23, 59), {});
  assert.equal(st.state, "open");
  st = checkinStatus(s, at("2026-12-23", 0, 0), {});
  assert.equal(st.state, "overdue");
  assert.equal(st.dueOn, "2026-12-21");
  // Still the same (late) check-in until the next due date arrives.
  st = checkinStatus(s, at("2026-12-27", 22), {});
  assert.equal(st.state, "overdue");
  st = checkinStatus(s, at("2026-12-28", 1), {});
  assert.equal(st.state, "open");
  assert.equal(st.dueOn, "2026-12-28");
});

test("submitted / reviewed check-ins point at the next one", () => {
  const s = weekly(1, 24);
  let st = checkinStatus(s, at("2026-12-24"), { "2026-12-21": "submitted" });
  assert.equal(st.state, "submitted");
  assert.equal(st.nextDueOn, "2026-12-28");
  st = checkinStatus(s, at("2026-12-24"), { "2026-12-21": "reviewed" });
  assert.equal(st.state, "reviewed");
  // An older check-in doesn't count for this week.
  st = checkinStatus(s, at("2026-12-24"), { "2026-12-14": "reviewed" });
  assert.equal(st.state, "overdue");
});

test("a new schedule waits for its first due date", () => {
  // Set up on Wednesday for Mondays: not overdue for the Monday that already passed.
  const s = weekly(1, 48, at("2026-12-23", 10).toISOString());
  const st = checkinStatus(s, at("2026-12-24", 9), {});
  assert.equal(st.state, "upcoming");
  assert.equal(st.dueOn, "2026-12-28");
  // Set up on the due day itself: open right away.
  assert.equal(checkinStatus(weekly(1, 48, at("2026-12-21", 8).toISOString()), at("2026-12-21", 9), {}).state, "open");
});

test("daily schedules and inactive/missing schedules", () => {
  assert.equal(checkinStatus(daily(12), at("2026-12-21", 11), {}).state, "open");
  assert.equal(checkinStatus(daily(12), at("2026-12-21", 13), {}).state, "overdue");
  assert.equal(checkinStatus(daily(12), at("2026-12-22", 1), { "2026-12-21": "submitted" }).state, "open");
  assert.equal(checkinStatus(null, at("2026-12-21"), {}).state, "off");
  assert.equal(checkinStatus({ ...weekly(1), active: false }, at("2026-12-21"), {}).state, "off");
});

test("answers: validation and snapshot", () => {
  const qs: Question[] = [
    { id: "e", type: "scale", label: "Energy", required: true },
    { id: "p", type: "yesno", label: "Plan?", required: true },
    { id: "n", type: "number", label: "Steps", required: false },
    { id: "t", type: "text", label: "Notes", required: false },
  ];
  assert.deepEqual(validateAnswers(qs, {}), { e: "Required", p: "Required" });
  assert.deepEqual(validateAnswers(qs, { e: 11, p: false, n: Number.NaN }), { e: "Pick 1 to 10", n: "Enter a number" });
  assert.deepEqual(validateAnswers(qs, { e: 7, p: false, t: "  " }), {});
  const a = buildAnswers(qs, { e: 7, p: true, t: "  good  " });
  assert.deepEqual(a, [
    { id: "e", label: "Energy", type: "scale", value: 7 },
    { id: "p", label: "Plan?", type: "yesno", value: true },
    { id: "n", label: "Steps", type: "number", value: null },
    { id: "t", label: "Notes", type: "text", value: "good" },
  ]);
  assert.equal(answerText(a[0]), "7/10");
  assert.equal(answerText(a[1]), "Yes");
  assert.equal(answerText(a[2]), "—");
});

test("form builder normalization", () => {
  assert.equal(normalizeQuestions(DEFAULT_FORM.questions).ok, true);
  assert.deepEqual(normalizeQuestions([]), { ok: false, error: "Add at least one question." });
  assert.equal(normalizeQuestions([{ id: "a", type: "text", label: "  ", required: false }]).ok, false);
  assert.equal(normalizeQuestions([{ id: "a", type: "text", label: "x", required: false }, { id: "a", type: "text", label: "y", required: false }]).ok, false);
});

test("misc", () => {
  assert.equal(mean([1, null, 3, undefined]), 2);
  assert.equal(mean([]), null);
  assert.deepEqual(pickVoiceMime((t) => t === "audio/mp4"), { mime: "audio/mp4", ext: "mp4" });
  assert.deepEqual(pickVoiceMime(() => true), { mime: "audio/webm;codecs=opus", ext: "webm" });
  assert.equal(pickVoiceMime(() => false), null);
});
