/** Which workout day comes up on Today: main split first, then weekdays, else the days in order (pure logic, no I/O). */
import { locale } from "./i18n.ts";

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

interface DayLike {
  id: string;
  archived_at: string | null;
  weekdays?: number[];
}
interface SplitLike<D extends DayLike> {
  id: string;
  archived_at: string | null;
  is_main?: boolean;
  days: D[];
}
interface SessionLike {
  workout_day_id: string | null;
  started_at: string;
}

export interface NextUp<S, D> {
  split: S;
  day: D;
  /** Days from today: 0 = today. Null when the split has no weekdays, so its days just follow each other. */
  inDays: number | null;
  /** Nothing is planned for today (as opposed to: today's workout is already done). */
  restDay: boolean;
}

/** 1 = Monday … 7 = Sunday, in local time. */
export const isoWeekday = (d: Date) => ((d.getDay() + 6) % 7) + 1;

/** "Monday" / "Mon" in the app's language. */
export function weekdayName(weekday: number, style: "long" | "short" = "long"): string {
  // 5 January 2026 is a Monday. English is spelled out: without it the device's language would be used.
  return new Date(2026, 0, 4 + weekday, 12).toLocaleDateString(locale("en-AU"), { weekday: style });
}

const live = <T extends { archived_at: string | null }>(rows: T[]) => rows.filter((r) => !r.archived_at);

/** `completed`: finished workouts, newest first. */
export function nextUp<D extends DayLike, S extends SplitLike<D>>(allSplits: (S & { days: D[] })[], completed: SessionLike[], now = new Date()): NextUp<S & { days: D[] }, D> | null {
  const splits = live(allSplits).filter((s) => live(s.days).length > 0);
  const lastSplit = splits.find((s) => s.days.some((d) => d.id === completed[0]?.workout_day_id));
  const split = splits.find((s) => s.is_main) ?? lastSplit ?? splits.find((s) => live(s.days).some((d) => d.weekdays?.length)) ?? splits[0];
  if (!split) return null;
  const days = live(split.days);

  if (days.some((d) => d.weekdays?.length)) {
    const today = isoWeekday(now);
    const on = (weekday: number) => days.filter((d) => d.weekdays?.includes(weekday));
    const planned = on(today);
    const doneToday = new Set(completed.filter((c) => new Date(c.started_at).toDateString() === now.toDateString()).map((c) => c.workout_day_id));
    const open = planned.find((d) => !doneToday.has(d.id));
    if (open) return { split, day: open, inDays: 0, restDay: false };
    // Up to 7: with a single planned weekday that is done, the next one is a week away.
    for (let i = 1; i <= 7; i++) {
      const [day] = on(((today - 1 + i) % 7) + 1);
      if (day) return { split, day, inDays: i, restDay: planned.length === 0 };
    }
  }

  // No weekdays: the day after the last one done in this split, wrapping around. A main split keeps
  // its place when other workouts are done in between; otherwise only the very last workout counts.
  const lastDone = (split.is_main ? completed : completed.slice(0, 1)).find((c) => split.days.some((d) => d.id === c.workout_day_id));
  const i = days.findIndex((d) => d.id === lastDone?.workout_day_id);
  return { split, day: days[(i + 1) % days.length], inDays: null, restDay: false };
}

/**
 * Put `dayId` on a weekday (null = rest day). A weekday holds one workout, so whichever day had it
 * loses it. Returns only the days that change, losers first.
 */
export function assignWeekday(days: DayLike[], weekday: number, dayId: string | null): { id: string; weekdays: number[] }[] {
  const lose = days.filter((d) => d.id !== dayId && d.weekdays?.includes(weekday)).map((d) => ({ id: d.id, weekdays: d.weekdays!.filter((w) => w !== weekday) }));
  const gain = days.filter((d) => d.id === dayId && !d.weekdays?.includes(weekday)).map((d) => ({ id: d.id, weekdays: [...(d.weekdays ?? []), weekday].sort((a, b) => a - b) }));
  return [...lose, ...gain];
}
