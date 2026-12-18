// Pure challenge helpers (no Supabase), so node tests can import them.
import { rateSessions } from "./rating.ts";

/** A daily head-to-head with a friend. Scores are workout ratings (0–100), never weights. */
export interface Challenge {
  id: string;
  friend_id: string;
  username: string | null;
  day: string;
  status: "pending" | "accepted";
  direction: "incoming" | "outgoing";
  my_score: number | null;
  their_score: number | null;
}

/** YYYY-MM-DD in the phone's own time zone. */
export function localDay(d: Date | string = new Date()): string {
  const x = typeof d === "string" ? new Date(d) : d;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

/** Best workout rating per local day, for days on or after `since`. Pure, for tests. */
export function bestByDay(sessions: Parameters<typeof rateSessions>[0], since: string): { day: string; score: number }[] {
  const ratings = rateSessions(sessions);
  const best = new Map<string, number>();
  for (const s of sessions) {
    const r = ratings.get(s.id);
    if (!r) continue;
    const day = localDay(s.started_at);
    if (day < since) continue;
    best.set(day, Math.max(best.get(day) ?? 0, r.score));
  }
  return [...best].map(([day, score]) => ({ day, score }));
}

export type Outcome = "win" | "loss" | "draw" | "live" | "pending";
/** Today (or a pending one) is still live; past days are decided. No workout counts as 0. */
export function outcome(c: Challenge, today = localDay()): Outcome {
  if (c.status === "pending") return "pending";
  if (c.day >= today) return "live";
  const a = c.my_score ?? 0;
  const b = c.their_score ?? 0;
  return a > b ? "win" : a < b ? "loss" : "draw";
}
