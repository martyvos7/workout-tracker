import { dataUser, fetchSessions, type SessionSummary, viewingClient } from "./data";
import { rateSessions } from "./rating";
import { sb } from "./supabase";

let running = false;

/**
 * Post my workout scores so friends can see them (the number only, never weights).
 * `recent` is what the screen just loaded from the server: when its scores are the ones posted
 * last time nothing is sent. Otherwise the same 200 workouts History rates are rated and posted.
 */
export async function shareScores(recent: SessionSummary[]): Promise<void> {
  const me = dataUser();
  if (!me || running || viewingClient() || !recent.length) return;
  const key = `shared-scores:${me}`;
  const print = JSON.stringify([...rateSessions(recent)].map(([id, r]) => [id, r.score]));
  if (localStorage.getItem(key) === print) return;
  running = true;
  try {
    const sessions = await fetchSessions(200);
    const ratings = rateSessions(sessions);
    const scores = sessions.filter((s) => s.user_id === me && s.status === "completed").map((s) => ({ id: s.id, score: ratings.get(s.id)?.score ?? null }));
    const { error } = await sb().rpc("submit_workout_scores", { p_scores: scores });
    if (!error) localStorage.setItem(key, print);
  } finally {
    running = false;
  }
}
