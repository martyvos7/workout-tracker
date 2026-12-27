/**
 * Clients list search and filters (BIZ-2).
 * Pure filter logic here; loadCheckinFlags reads check-in schedules and submissions for the list.
 */
import { tr } from "./i18n.ts";
import { checkinStatus, type CheckinSchedule, type CheckinState } from "./checkins.ts";

export type StatusFilter = "all" | "review" | "overdue" | "quiet";
/** A status, or one of the trainer's own labels. */
export type ClientFilter = StatusFilter | `label:${string}`;

export const CLIENT_FILTERS: { value: StatusFilter; label: string }[] = [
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

export function filterClients<T extends FilterableClient>(list: T[], query: string, filter: ClientFilter, flags: Record<string, CheckinFlags>, labels: Record<string, string[]> = {}): T[] {
  const q = query.trim().toLowerCase();
  return list.filter((c) => {
    if (q && !c.username.toLowerCase().includes(q) && !labels[c.client_id]?.some((l) => l.toLowerCase().includes(q))) return false;
    if (filter.startsWith("label:")) return !!labels[c.client_id]?.includes(filter.slice(6));
    const f = flags[c.client_id];
    if (filter === "review") return (f?.toReview ?? 0) > 0;
    if (filter === "overdue") return f?.state === "overdue";
    if (filter === "quiet") return isQuiet(c);
    return true;
  });
}

export type ClientSort = "name" | "recent" | "longest" | "newest";

export const CLIENT_SORTS: { value: ClientSort; label: string }[] = [
  { value: "name", label: tr`Name A–Z` },
  { value: "recent", label: tr`Trained recently` },
  { value: "longest", label: tr`Longest without training` },
  { value: "newest", label: tr`Newest clients` },
];

/** "longest" starts with clients who never trained. Ties keep the order they came in (by name). */
export function sortClients<T extends { username: string; last_workout_at: string | null; linked_at: string }>(list: T[], sort: ClientSort): T[] {
  const trained = (c: T) => (c.last_workout_at ? Date.parse(c.last_workout_at) : 0);
  const by: Record<ClientSort, (a: T, b: T) => number> = {
    name: (a, b) => a.username.localeCompare(b.username),
    recent: (a, b) => trained(b) - trained(a),
    longest: (a, b) => trained(a) - trained(b),
    newest: (a, b) => Date.parse(b.linked_at) - Date.parse(a.linked_at),
  };
  return [...list].sort(by[sort]);
}

/** Clients who are training right now come first, latest start on top; everyone else keeps their order. */
export function trainingFirst<T extends FilterableClient>(list: T[]): T[] {
  const start = (c: T) => (c.live_since ? Date.parse(c.live_since) : 0);
  return [...list].sort((a, b) => start(b) - start(a));
}

export function filterCounts<T extends FilterableClient>(list: T[], flags: Record<string, CheckinFlags>): Record<StatusFilter, number> {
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
  const byClient = new Map<string, typeof checkins>();
  for (const c of checkins) {
    const mine = byClient.get(c.client_id);
    if (mine) mine.push(c);
    else byClient.set(c.client_id, [c]);
  }
  const scheduleOf = new Map(schedules.map((s) => [s.client_id, s]));
  for (const id of ids) {
    const mine = byClient.get(id) ?? [];
    const done = Object.fromEntries(mine.map((c) => [c.due_on, c.status])) as Record<string, "submitted" | "reviewed">;
    const s = scheduleOf.get(id) ?? null;
    out[id] = { toReview: mine.filter((c) => c.status === "submitted").length, state: checkinStatus(s, now, done).state };
  }
  return out;
}

/** Every label in use with how many clients have it, A to Z. */
export function labelCounts(labels: Record<string, string[]>): { label: string; n: number }[] {
  const n = new Map<string, number>();
  for (const l of Object.values(labels).flat()) n.set(l, (n.get(l) ?? 0) + 1);
  return [...n].map(([label, count]) => ({ label, n: count })).sort((a, b) => a.label.localeCompare(b.label));
}
