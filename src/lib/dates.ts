import { tr, locale } from "./i18n.ts";
export function fmtDate(iso: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }): string {
  return new Date(iso).toLocaleDateString(locale(), opts);
}

export function fmtDateLong(iso: string): string {
  return new Date(iso).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

/** Whole calendar days from a moment until now, in local time: last night's workout is 1 day ago this morning. */
export function daysAgo(iso: string, now = new Date()): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  return day(now) - day(new Date(iso));
}

export function relativeDays(iso: string): string {
  const d = daysAgo(iso);
  if (d <= 0) return tr`today`;
  if (d === 1) return tr`yesterday`;
  if (d < 7) return tr`${d} days ago`;
  if (d < 14) return tr`last week`;
  return fmtDate(iso);
}

export function durationMin(startIso: string, endIso: string | null): number {
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  return Math.max(0, Math.round((end - new Date(startIso).getTime()) / 60000));
}

/** The local Monday of the week, e.g. "2026-12-14". */
export function weekStart(iso: string): string {
  const d = new Date(iso);
  const day = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - day);
  // Not toISOString: east of Greenwich that turns Monday midnight into Sunday.
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
