/**
 * Clients list search and filters (BIZ-2).
 * Pure filter logic here; loadCheckinFlags reads check-in schedules and submissions for the list.
 */
import { tr } from "./i18n.ts";
import { checkinStatus, type CheckinSchedule, type CheckinState } from "./checkins.ts";

export type ClientFilter = "all" | "review" | "overdue" | "quiet";

export const CLIENT_FILTERS: { value: ClientFilter; label: string }[] = [
  { value: "all", label: tr`All` },
  { value: "review", label: tr`To review` },
  { value: "overdue", label: tr`Overdue` },
  { value: "quiet", label: tr`Quiet` },
];

export interface CheckinFlags {
  /** Submitted check-ins the trainer hasn't reviewed yet. */
  toReview: number;
  /** Current check-in state from the client's schedule ("off" when there is none). */
  state: CheckinState;
}

export interface FilterableClient {
  client_id: string;
  username: string;
  workouts_7d: number;
  live_since: string | null;
}

/** "Quiet" = no workout in the last 7 days and not training right now. */
export const isQuiet = (c: FilterableClient) => !c.live_since && c.workouts_7d === 0;

export function filterClients<T extends FilterableClient>(list: T[], query: string, filter: ClientFilter, flags: Record<string, CheckinFlags>): T[] {
  const q = query.trim().toLowerCase();
  return list.filter((c) => {
    if (q && !c.username.toLowerCase().includes(q)) return false;
    const f = flags[c.client_id];
    if (filter === "review") return (f?.toReview ?? 0) > 0;
    if (filter === "overdue") return f?.state === "overdue";
    if (filter === "quiet") return isQuiet(c);
    return true;
  });
}

/** Clients who are training right now come first, latest start on top; everyone else keeps their order. */
export function trainingFirst<T extends FilterableClient>(list: T[]): T[] {
  const start = (c: T) => (c.live_since ? Date.parse(c.live_since) : 0);
  return [...list].sort((a, b) => start(b) - start(a));
}

export function filterCounts<T extends FilterableClient>(list: T[], flags: Record<string, CheckinFlags>): Record<ClientFilter, number> {
  return {
    all: list.length,
    review: filterClients(list, "", "review", flags).length,
    overdue: filterClients(list, "", "overdue", flags).length,
    quiet: filterClients(list, "", "quiet", flags).length,
  };
}

/** Builds flags from raw rows; split out so it can be tested without a database. */
export function buildFlags(
  ids: string[],
  schedules: CheckinSchedule[],
  checkins: { client_id: string; due_on: string; status: "submitted" | "reviewed" }[],
  now: Date,
): Record<string, CheckinFlags> {
  const out: Record<string, CheckinFlags> = {};
  for (const id of ids) {
    const mine = checkins.filter((c) => c.client_id === id);
    const done = Object.fromEntries(mine.map((c) => [c.due_on, c.status])) as Record<string, "submitted" | "reviewed">;
    const s = schedules.find((x) => x.client_id === id) ?? null;
    out[id] = { toReview: mine.filter((c) => c.status === "submitted").length, state: checkinStatus(s, now, done).state };
  }
  return out;
}
