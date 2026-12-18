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

/** Every account's username and sign-up time (demo left out). Names only, no training data. */
export async function adminAccounts(): Promise<{ username: string; created_at: string }[]> {
  const r = await sb().rpc("admin_accounts");
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as { username: string; created_at: string }[];
}
