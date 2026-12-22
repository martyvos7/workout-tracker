/**
 * Check-ins: types and pure logic (no Supabase here so node tests can run it).
 * Dates are local calendar days as "YYYY-MM-DD". Weekdays follow Date.getDay(): 0 = Sunday … 6 = Saturday.
 * A check-in is due on its due date: it opens at the start of that day and stays open for window_hours,
 * after which it is overdue (still allowed, just late) until the next due date comes round.
 */
import { tr, locale } from "./i18n.ts";

export type QuestionType = "text" | "scale" | "yesno" | "number";

export interface Question {
  id: string;
  type: QuestionType;
  label: string;
  required: boolean;
}

export type AnswerValue = string | number | boolean | null;

/** Stored on the check-in as a snapshot, so later form edits don't change past check-ins. */
export interface Answer {
  id: string;
  label: string;
  type: QuestionType;
  value: AnswerValue;
}

export interface CheckinForm {
  id: string;
  trainer_id: string;
  name: string;
  questions: Question[];
  created_at: string;
  updated_at: string;
}

export interface CheckinSchedule {
  client_id: string;
  trainer_id: string;
  form_id: string;
  frequency: "weekly" | "daily";
  weekday: number | null;
  window_hours: number;
  active: boolean;
  created_at: string;
  updated_at?: string;
}

export interface Checkin {
  id: string;
  client_id: string;
  trainer_id: string;
  form_id: string | null;
  due_on: string;
  submitted_at: string;
  answers: Answer[];
  status: "submitted" | "reviewed";
  reviewed_at: string | null;
}

export interface CheckinFeedback {
  id: string;
  checkin_id: string;
  author_id: string;
  body: string;
  voice_path: string | null;
  created_at: string;
}

export const QUESTION_TYPES: { value: QuestionType; label: string }[] = [
  { value: "scale", label: "1–10" },
  { value: "yesno", label: tr`Yes / no` },
  { value: "number", label: tr`Number` },
  { value: "text", label: tr`Text` },
];

export const WEEKDAYS = [tr`Sunday`, tr`Monday`, tr`Tuesday`, tr`Wednesday`, tr`Thursday`, tr`Friday`, tr`Saturday`];

/** Starter form for a trainer who has none yet. */
export const DEFAULT_FORM: { name: string; questions: Question[] } = {
  name: tr`Weekly check-in`,
  questions: [
    { id: "energy", type: "scale", label: tr`Energy this week`, required: true },
    { id: "sleep", type: "scale", label: tr`Sleep quality`, required: true },
    { id: "stress", type: "scale", label: tr`Stress level`, required: true },
    { id: "hunger", type: "scale", label: tr`Hunger`, required: false },
    { id: "plan", type: "yesno", label: tr`Did you stick to the plan?`, required: true },
    { id: "sessions", type: "number", label: tr`Workouts done`, required: false },
    { id: "win", type: "text", label: tr`Best thing about this week`, required: false },
    { id: "hard", type: "text", label: tr`What was hard?`, required: false },
    { id: "next", type: "text", label: tr`Anything for me to know or change?`, required: false },
  ],
};

// ---------------------------------------------------------------------------
// Calendar days
// ---------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, "0");

/** Local calendar day of a moment. */
export function toDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local midnight at the start of a day. */
export function dayStart(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(day: string, n: number): string {
  const d = dayStart(day);
  d.setDate(d.getDate() + n);
  return toDay(d);
}

export function weekdayOf(day: string): number {
  return dayStart(day).getDay();
}

/** The 7 days ending on (and including) the due date: what a check-in looks back over. */
export function checkinPeriod(dueOn: string): { from: string; to: string; days: string[] } {
  const days = Array.from({ length: 7 }, (_, i) => addDays(dueOn, i - 6));
  return { from: days[0], to: dueOn, days };
}

// ---------------------------------------------------------------------------
// Due / window logic
// ---------------------------------------------------------------------------

type ScheduleLike = Pick<CheckinSchedule, "frequency" | "weekday" | "window_hours" | "active"> & { created_at?: string | null };

/** Latest due date on or before `today`. */
export function latestDueOn(s: ScheduleLike, today: string): string {
  if (s.frequency === "daily") return today;
  const wd = s.weekday ?? 1;
  return addDays(today, -((weekdayOf(today) - wd + 7) % 7));
}

/** First due date strictly after `day`. */
export function nextDueAfter(s: ScheduleLike, day: string): string {
  if (s.frequency === "daily") return addDays(day, 1);
  const wd = s.weekday ?? 1;
  const diff = (wd - weekdayOf(day) + 7) % 7;
  return addDays(day, diff === 0 ? 7 : diff);
}

/** When a check-in due on `dueOn` stops being on time. */
export function closesAt(dueOn: string, windowHours: number): Date {
  return new Date(dayStart(dueOn).getTime() + windowHours * 3600_000);
}

export type CheckinState = "off" | "upcoming" | "open" | "overdue" | "submitted" | "reviewed";

export interface CheckinStatus {
  state: CheckinState;
  /** The check-in the client should fill now (or just filled). For "upcoming", the next due date. */
  dueOn: string | null;
  /** End of the on-time window for dueOn. */
  closesAt: Date | null;
  /** The due date after dueOn. */
  nextDueOn: string | null;
}

/**
 * Where the client stands right now.
 * `done` maps due dates that already have a check-in to its status.
 * A schedule set up after the most recent due date starts at the next one (no instant "overdue").
 */
export function checkinStatus(s: ScheduleLike | null, now: Date, done: Record<string, "submitted" | "reviewed">): CheckinStatus {
  if (!s || !s.active) return { state: "off", dueOn: null, closesAt: null, nextDueOn: null };
  const today = toDay(now);
  const due = latestDueOn(s, today);
  const since = s.created_at ? toDay(new Date(s.created_at)) : null;
  const next = nextDueAfter(s, due);
  if (done[due]) return { state: done[due], dueOn: due, closesAt: closesAt(due, s.window_hours), nextDueOn: next };
  if (since && due < since) return { state: "upcoming", dueOn: next, closesAt: closesAt(next, s.window_hours), nextDueOn: nextDueAfter(s, next) };
  const close = closesAt(due, s.window_hours);
  return { state: now < close ? "open" : "overdue", dueOn: due, closesAt: close, nextDueOn: next };
}

const fmtDay = (day: string) => dayStart(day).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" });
const fmtWhen = (d: Date) => d.toLocaleString(locale(), { weekday: "short", hour: "numeric", minute: "2-digit" });

/** Short line for the hub row / trainer screen. */
export function statusText(st: CheckinStatus, now: Date = new Date()): string {
  switch (st.state) {
    case "off":
      return tr`No check-ins scheduled`;
    case "upcoming":
      return tr`Next one ${fmtDay(st.dueOn!)}`;
    case "open":
      return st.dueOn === toDay(now) ? tr`Due today · open until ${fmtWhen(st.closesAt!)}` : tr`Due · open until ${fmtWhen(st.closesAt!)}`;
    case "overdue":
      return tr`Overdue since ${fmtWhen(st.closesAt!)}`;
    case "submitted":
      return tr`Sent · next one ${fmtDay(st.nextDueOn!)}`;
    case "reviewed":
      return tr`Reviewed · next one ${fmtDay(st.nextDueOn!)}`;
  }
}

export function scheduleText(s: Pick<CheckinSchedule, "frequency" | "weekday" | "window_hours">): string {
  const when = s.frequency === "daily" ? tr`Every day` : tr`Every ${WEEKDAYS[s.weekday ?? 1]}`;
  return tr`${when} · ${s.window_hours}h to fill in`;
}

// ---------------------------------------------------------------------------
// Forms and answers
// ---------------------------------------------------------------------------

/** Clean up a form from the builder; returns an error message or the tidy questions. */
export function normalizeQuestions(qs: Question[]): { ok: true; questions: Question[] } | { ok: false; error: string } {
  const out: Question[] = [];
  const ids = new Set<string>();
  for (const q of qs) {
    const label = q.label.trim();
    if (!label) return { ok: false, error: tr`Every question needs a label.` };
    if (label.length > 200) return { ok: false, error: tr`Keep questions under 200 characters.` };
    if (!QUESTION_TYPES.some((t) => t.value === q.type)) return { ok: false, error: tr`Unknown question type.` };
    if (!q.id || ids.has(q.id)) return { ok: false, error: tr`Duplicate question.` };
    ids.add(q.id);
    out.push({ id: q.id, type: q.type, label, required: !!q.required });
  }
  if (out.length === 0) return { ok: false, error: tr`Add at least one question.` };
  if (out.length > 40) return { ok: false, error: tr`40 questions at most.` };
  return { ok: true, questions: out };
}

const isEmpty = (v: AnswerValue | undefined) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** Check values against the form; returns question id -> error. */
export function validateAnswers(qs: Question[], values: Record<string, AnswerValue>): Record<string, string> {
  const errs: Record<string, string> = {};
  for (const q of qs) {
    const v = values[q.id];
    if (isEmpty(v)) {
      if (q.required) errs[q.id] = tr`Required`;
      continue;
    }
    if (q.type === "scale" && !(typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 10)) errs[q.id] = tr`Pick 1 to 10`;
    if (q.type === "number" && !(typeof v === "number" && Number.isFinite(v))) errs[q.id] = tr`Enter a number`;
    if (q.type === "yesno" && typeof v !== "boolean") errs[q.id] = tr`Pick yes or no`;
    if (q.type === "text" && typeof v === "string" && v.length > 2000) errs[q.id] = tr`Too long`;
  }
  return errs;
}

/** Snapshot answers in form order. */
export function buildAnswers(qs: Question[], values: Record<string, AnswerValue>): Answer[] {
  return qs.map((q) => {
    const v = values[q.id];
    return { id: q.id, label: q.label, type: q.type, value: isEmpty(v) ? null : typeof v === "string" ? v.trim() : (v ?? null) };
  });
}

/** Back from a snapshot to editable values. */
export function answersToValues(answers: Answer[]): Record<string, AnswerValue> {
  return Object.fromEntries(answers.map((a) => [a.id, a.value]));
}

export function answerText(a: Pick<Answer, "type" | "value">): string {
  if (a.value === null || a.value === undefined || a.value === "") return "—";
  if (a.type === "yesno") return a.value ? tr`Yes` : tr`No`;
  if (a.type === "scale") return `${a.value}/10`;
  return String(a.value);
}

/** Mean of the numbers present, or null. */
export function mean(xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Voice note file type MediaRecorder should use (webm where supported, mp4 on Safari). */
export function pickVoiceMime(isSupported: (t: string) => boolean): { mime: string; ext: "webm" | "mp4" } | null {
  for (const [mime, ext] of [
    ["audio/webm;codecs=opus", "webm"],
    ["audio/webm", "webm"],
    ["audio/mp4", "mp4"],
  ] as const) {
    if (isSupported(mime)) return { mime, ext };
  }
  return null;
}

export const voicePath = (clientId: string, feedbackId: string, ext: "webm" | "mp4") => `${clientId}/${feedbackId}.${ext}`;
