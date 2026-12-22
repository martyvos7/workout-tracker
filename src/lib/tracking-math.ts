/**
 * Pure logic for daily tracking (weight, steps, water) and progress photos.
 * No browser or Supabase imports, so it runs under `node --test`.
 */
import { tr } from "./i18n.ts";

export type Pose = "front" | "side" | "back" | "other";
export const poseLabel = (p: string): string => POSES.find((x) => x.value === p)?.label ?? p;
export const POSES: { value: Pose; label: string }[] = [
  { value: "front", label: tr`Front` },
  { value: "side", label: tr`Side` },
  { value: "back", label: tr`Back|view` },
];

export interface DailyMetric {
  user_id: string;
  /** Local calendar day, "YYYY-MM-DD". */
  day: string;
  weight_kg: number | null;
  steps: number | null;
  water_ml: number | null;
  updated_at?: string;
}

export interface ProgressPhoto {
  id: string;
  user_id: string;
  taken_on: string;
  pose: Pose | null;
  path: string;
  created_at: string;
}

export type MetricPatch = Partial<Pick<DailyMetric, "weight_kg" | "steps" | "water_ml">>;
export interface PendingMetric {
  user_id: string;
  day: string;
  patch: MetricPatch;
}

export const WATER_STEP_ML = 250;
export const PHOTO_MAX_PX = 1600;
export const PHOTO_QUALITY = 0.85;

// ---------------------------------------------------------------- days

const pad = (n: number) => String(n).padStart(2, "0");

/** Local calendar day of a date, "YYYY-MM-DD". */
export function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Parse "YYYY-MM-DD" as a local date at noon (safe across DST). */
export function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

export function addDays(day: string, n: number): string {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

/** Days from a to b (b - a), whole days. */
export function daysBetween(a: string, b: string): number {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86400000);
}

// ---------------------------------------------------------------- values

/** Supabase returns numeric columns as strings; normalise a row. */
export function normalizeMetric(r: Record<string, unknown>): DailyMetric {
  const n = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  return {
    user_id: String(r.user_id),
    day: String(r.day),
    weight_kg: n(r.weight_kg),
    steps: n(r.steps),
    water_ml: n(r.water_ml),
    updated_at: r.updated_at ? String(r.updated_at) : undefined,
  };
}

/** Typed weight -> kg with one decimal, or null when empty. Accepts a comma decimal. Throws on nonsense. */
export function parseWeight(input: string): number | null {
  const s = input.trim().replace(",", ".");
  if (!s) return null;
  const v = Number(s);
  if (!Number.isFinite(v) || v < 20 || v > 400) throw new Error(tr`Weight must be between 20 and 400 kg.`);
  return Math.round(v * 10) / 10;
}

/** Typed whole number (steps, ml) -> int, or null when empty. Spaces and thousands separators are ignored. */
export function parseCount(input: string, max: number, what: string): number | null {
  const s = input.trim().replace(/[\s,.']/g, "");
  if (!s) return null;
  const v = Number(s);
  if (!Number.isInteger(v) || v < 0 || v > max) throw new Error(tr`${what} must be a whole number from 0 to ${max.toLocaleString("en-AU")}.`);
  return v;
}

export function fmtKg(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : v.toFixed(1);
}

export function fmtCount(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : Math.round(v).toLocaleString("en-AU");
}

/** Water in litres for display: 2250 -> "2.25". */
export function fmtLitres(ml: number | null | undefined): string {
  if (ml === null || ml === undefined) return "—";
  const l = Math.round(ml / 10) / 100;
  return String(l);
}

export function addWater(current: number | null, step = WATER_STEP_ML): number {
  return Math.min(20000, Math.max(0, (current ?? 0) + step));
}

// ---------------------------------------------------------------- averages and trend

type Field = "weight_kg" | "steps" | "water_ml";

/**
 * Average of a field over the `days` days ending on `endDay` (inclusive), counting only days
 * that have a value. null when no day in the window has one.
 */
export function windowAverage(rows: DailyMetric[], field: Field, endDay: string, days = 7): { avg: number; count: number } | null {
  const start = addDays(endDay, -(days - 1));
  let sum = 0;
  let count = 0;
  for (const r of rows) {
    const v = r[field];
    if (v === null || r.day < start || r.day > endDay) continue;
    sum += v;
    count++;
  }
  return count ? { avg: sum / count, count } : null;
}

export interface TrendPoint {
  day: string;
  /** Logged weight that day. */
  value: number;
  /** Mean of the logged weights in the 7 days ending that day (smooths daily swings). */
  avg7: number;
}

/** Weight points within the `days` days ending on `endDay`, oldest first, each with its 7-day average. */
export function weightTrend(rows: DailyMetric[], endDay: string, days: number): TrendPoint[] {
  const start = addDays(endDay, -(days - 1));
  const withWeight = rows.filter((r) => r.weight_kg !== null).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const out: TrendPoint[] = [];
  for (const r of withWeight) {
    if (r.day < start || r.day > endDay) continue;
    const w = windowAverage(withWeight, "weight_kg", r.day, 7)!;
    out.push({ day: r.day, value: r.weight_kg!, avg7: Math.round(w.avg * 100) / 100 });
  }
  return out;
}

/** Change between the first and last 7-day average of a trend, one decimal; null with fewer than 2 points. */
export function trendChange(points: TrendPoint[]): number | null {
  if (points.length < 2) return null;
  return Math.round((points[points.length - 1].avg7 - points[0].avg7) * 10) / 10;
}

// ---------------------------------------------------------------- save queue

/** Add a change to the queue, merging with any unsent change for the same user and day (newest value wins). */
export function enqueue(queue: PendingMetric[], item: PendingMetric): PendingMetric[] {
  const i = queue.findIndex((q) => q.user_id === item.user_id && q.day === item.day);
  if (i < 0) return [...queue, { ...item, patch: { ...item.patch } }];
  const next = queue.slice();
  next[i] = { ...queue[i], patch: { ...queue[i].patch, ...item.patch } };
  return next;
}

/** Drop a sent change, unless the queue gained newer values for that day while it was in flight. */
export function dequeue(queue: PendingMetric[], sent: PendingMetric): PendingMetric[] {
  return queue.filter((q) => {
    if (q.user_id !== sent.user_id || q.day !== sent.day) return true;
    const keys = Object.keys(q.patch) as (keyof MetricPatch)[];
    return keys.some((k) => !(k in sent.patch) || sent.patch[k] !== q.patch[k]);
  });
}

/** Server rows with unsent local changes laid on top, so a failed save keeps the typed value. */
export function withPending(rows: DailyMetric[], queue: PendingMetric[], userId: string): DailyMetric[] {
  const byDay = new Map(rows.map((r) => [r.day, { ...r }]));
  for (const q of queue) {
    if (q.user_id !== userId) continue;
    const base = byDay.get(q.day) ?? { user_id: userId, day: q.day, weight_kg: null, steps: null, water_ml: null };
    byDay.set(q.day, { ...base, ...q.patch });
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

// ---------------------------------------------------------------- photos

/** Size that fits inside max x max, keeping aspect ratio and never upscaling. */
export function fitWithin(width: number, height: number, max = PHOTO_MAX_PX): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function photoPath(userId: string, photoId: string): string {
  return `${userId}/${photoId}.jpg`;
}

/** Photos grouped by day, newest day first; within a day front, side, back, other. */
export function groupByDay(photos: ProgressPhoto[]): { day: string; photos: ProgressPhoto[] }[] {
  const order: Record<string, number> = { front: 0, side: 1, back: 2, other: 3 };
  const map = new Map<string, ProgressPhoto[]>();
  for (const p of photos) map.set(p.taken_on, [...(map.get(p.taken_on) ?? []), p]);
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([day, ps]) => ({ day, photos: ps.sort((a, b) => (order[a.pose ?? "other"] - order[b.pose ?? "other"]) || a.created_at.localeCompare(b.created_at)) }));
}

/** The photo of a pose on a day (latest if several). */
export function photoFor(photos: ProgressPhoto[], day: string, pose: Pose): ProgressPhoto | null {
  const hits = photos.filter((p) => p.taken_on === day && (p.pose ?? "other") === pose);
  return hits.sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

/** Default comparison: the earliest and latest days that both have the pose. */
export function defaultCompare(photos: ProgressPhoto[], pose: Pose): { before: string; after: string } | null {
  const days = [...new Set(photos.filter((p) => (p.pose ?? "other") === pose).map((p) => p.taken_on))].sort();
  if (days.length < 2) return null;
  return { before: days[0], after: days[days.length - 1] };
}
