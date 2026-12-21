import { tr, locale } from "./i18n.ts";
export function fmtDate(iso: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }): string {
  return new Date(iso).toLocaleDateString(locale(), opts);
}

export function fmtDateLong(iso: string): string {
  return new Date(iso).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export function relativeDays(iso: string): string {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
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

/** Monday-start ISO week key, e.g. "2026-12-14". */
export function weekStart(iso: string): string {
  const d = new Date(iso);
  const day = (d.getDay() + 6) % 7;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - day);
  return d.toISOString().slice(0, 10);
}
