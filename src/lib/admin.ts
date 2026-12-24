import { allRows } from "./clientlist-data";
import { sb } from "./supabase";

export interface AdminStats {
  accounts: number;
  new_today: number;
  new_7d: number;
  active_1d: number;
  active_7d: number;
  active_30d: number;
  workouts_total: number;
  workouts_7d: number;
  live_now: number;
  sets_7d: number;
  friendships: number;
  messages_7d: number;
  features: Record<"friends" | "chat" | "cardio" | "warmups" | "ratings" | "photo" | "female" | "male", number>;
  signups_30d: { d: string; n: number }[];
  workouts_30d: { d: string; n: number }[];
  top_exercises: { name: string; n: number }[];
}

/** True only for app admins (martyn). Checked on the server, so the stats can't be opened by anyone else. */
export async function isAppAdmin(): Promise<boolean> {
  const r = await sb().rpc("is_app_admin");
  return !r.error && r.data === true;
}

/** App-wide usage totals. Aggregates only: no one's workouts, weights or messages. */
export async function adminStats(): Promise<AdminStats> {
  const r = await sb().rpc("admin_stats");
  if (r.error) throw new Error(r.error.message);
  return r.data as AdminStats;
}

/** Make scar's "te quiero" popup show again next time scar opens the app. */
export async function resetTeQuiero(): Promise<string> {
  const r = await sb().rpc("admin_reset_tequiero");
  if (r.error) throw new Error(r.error.message);
  return r.data as string;
}

/** Every account's username and sign-up time (demo left out), newest first. Names only, no training data. */
export async function adminAccounts(): Promise<{ username: string; created_at: string }[]> {
  return allRows((a, b) => sb().rpc("admin_accounts", {}, { count: "exact" }).order("created_at", { ascending: false }).order("username").range(a, b));
}

export interface TrainerRow {
  username: string;
  brand_name: string | null;
  /** waiting = asked to become a trainer. */
  status: "active" | "paused" | "waiting";
  clients: number;
  created_at: string;
  last_seen_at: string | null;
  requested_at: string | null;
}

/** Trainers and requests. Account facts only: nothing about their clients but how many there are. */
export async function adminTrainers(): Promise<TrainerRow[]> {
  return allRows((a, b) => sb().rpc("admin_trainers", {}, { count: "exact" }).order("username").range(a, b));
}

/** Make someone a trainer, approve a request or end a pause (on); pause a trainer or turn a request down (off). */
export async function setTrainer(username: string, on: boolean) {
  const r = await sb().rpc("admin_set_trainer", { p_username: username, p_on: on });
  if (r.error) throw new Error(r.error.message);
}

export async function setTrainerPassword(username: string, password: string) {
  const r = await sb().rpc("admin_set_trainer_password", { p_username: username, p_password: password });
  if (r.error) throw new Error(r.error.message);
}

/** A password that is easy to read out: no letters or digits that look alike. */
export function easyPassword(): string {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const pick = Array.from(crypto.getRandomValues(new Uint32Array(12)), (n) => chars[n % chars.length]).join("");
  return `${pick.slice(0, 4)}-${pick.slice(4, 8)}-${pick.slice(8)}`;
}
