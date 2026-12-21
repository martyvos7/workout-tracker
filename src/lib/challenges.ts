export { type Challenge, type Outcome, bestByDay, localDay, outcome } from "./challenge-score";
import { fetchSessions, viewingClient } from "./data";
import { bestByDay, type Challenge, localDay } from "./challenge-score";
import { sb } from "./supabase";
import { flush } from "./sync";

function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

let syncing: Promise<void> | null = null;
/** Rate my recent workouts and post one score per day, so friends' challenges stay current. */
export function syncChallengeScores(): Promise<void> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return Promise.resolve();
  // Trainer looking at a client: these are the client's workouts, not mine.
  if (viewingClient()) return Promise.resolve();
  syncing ??= (async () => {
    try {
      await flush().catch(() => {});
      const sessions = await fetchSessions(150);
      const since = localDay(new Date(Date.now() - 7 * 86400000));
      const scores = bestByDay(sessions, since);
      if (scores.length) must(await sb().rpc("submit_daily_scores", { p_scores: scores }));
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

export async function listChallenges(days = 30): Promise<Challenge[]> {
  return must(await sb().rpc("list_challenges", { p_days: days })) ?? [];
}

/** Returns "sent" | "accepted" (they'd already challenged you) | "already". */
export async function sendChallenge(friendId: string, day = localDay()): Promise<string> {
  return must(await sb().rpc("send_challenge", { p_friend: friendId, p_day: day }));
}

export async function respondChallenge(id: string, accept: boolean): Promise<void> {
  must(await sb().rpc("respond_challenge", { p_id: id, p_accept: accept }));
}

export async function cancelChallenge(id: string): Promise<void> {
  must(await sb().rpc("cancel_challenge", { p_id: id }));
}

