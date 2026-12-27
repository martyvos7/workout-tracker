/** What is new with one client, as one short line per row of their page (pure; reads are in client-news-data.ts). */
import { checkinStatus, statusText, toDay, type CheckinSchedule } from "./checkins.ts";
import { fmtDate } from "./dates.ts";
import { tr } from "./i18n.ts";
import { addDays, daysBetween, windowAverage, type DailyMetric } from "./tracking-math.ts";

export interface NewsInput {
  now: Date;
  schedule: CheckinSchedule | null;
  checkins: { due_on: string; status: "submitted" | "reviewed" }[];
  /** The last four weeks. */
  metrics: DailyMetric[];
  /** Newest day with food in the log. */
  lastFoodDay: string | null;
  hasTargets: boolean;
  intakeAt: string | null;
  /** Active splits, the current one first. */
  splits: { name: string; days: number }[];
}
export interface NewsLine {
  text: string;
  /** Something the trainer probably wants to act on. */
  hot?: boolean;
}
export type News = Record<"checkins" | "nutrition" | "body" | "intake" | "plan", NewsLine>;

const kg = (n: number) => Math.abs(n).toFixed(1);

function body(metrics: DailyMetric[], today: string): NewsLine {
  const weights = metrics.filter((m) => m.weight_kg !== null);
  if (!weights.length) return { text: tr`No weight logged lately` };
  // Averages of a week, so one heavy dinner doesn't count as news.
  const now = windowAverage(metrics, "weight_kg", today);
  const before = windowAverage(metrics, "weight_kg", addDays(today, -14));
  if (now && before) {
    const change = Math.round((now.avg - before.avg) * 10) / 10;
    if (change === 0) return { text: tr`Weight steady over 2 weeks` };
    return { text: change < 0 ? tr`Weight down ${kg(change)} kg in 2 weeks` : tr`Weight up ${kg(change)} kg in 2 weeks` };
  }
  const last = weights.reduce((a, b) => (b.day > a.day ? b : a));
  return { text: tr`${last.weight_kg!.toFixed(1)} kg on ${fmtDate(`${last.day}T12:00:00`)}` };
}

function food(lastDay: string | null, hasTargets: boolean, today: string): NewsLine {
  if (!hasTargets && !lastDay) return { text: tr`No targets set yet` };
  if (!lastDay) return { text: tr`No food logged yet` };
  const n = daysBetween(lastDay, today);
  if (n <= 0) return { text: tr`Food logged today` };
  if (n === 1) return { text: tr`Food logged yesterday` };
  return { text: tr`No food logged for ${n} days`, hot: n >= 3 && n <= 28 };
}

export function clientNews(x: NewsInput): News {
  const today = toDay(x.now);
  const waiting = x.checkins.filter((c) => c.status === "submitted").length;
  const st = checkinStatus(x.schedule, x.now, Object.fromEntries(x.checkins.map((c) => [c.due_on, c.status])));
  const split = x.splits[0];
  return {
    checkins: waiting
      ? { text: waiting === 1 ? tr`1 check-in waiting for you` : tr`${waiting} check-ins waiting for you`, hot: true }
      : { text: statusText(st, x.now), hot: st.state === "overdue" },
    nutrition: food(x.lastFoodDay, x.hasTargets, today),
    body: body(x.metrics, today),
    intake: x.intakeAt ? { text: tr`Filled in on ${fmtDate(x.intakeAt)}` } : { text: tr`Not filled in yet` },
    plan: !split
      ? { text: tr`No plan yet`, hot: true }
      : { text: split.days === 1 ? tr`${split.name} · ${split.days} day` : tr`${split.name} · ${split.days} days` },
  };
}
