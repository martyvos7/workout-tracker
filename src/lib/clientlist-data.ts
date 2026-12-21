import { toDay, type CheckinSchedule } from "./checkins";
import { buildFlags, type CheckinFlags } from "./clientlist";
import { sb } from "./supabase";

/** Check-in flags for the trainer's clients (RLS limits rows to their own clients). */
export async function loadCheckinFlags(ids: string[]): Promise<Record<string, CheckinFlags>> {
  if (ids.length === 0) return {};
  const since = toDay(new Date(Date.now() - 60 * 86400_000));
  const [s, c] = await Promise.all([
    sb().from("checkin_schedules").select("*").in("client_id", ids),
    sb().from("checkins").select("client_id, due_on, status").in("client_id", ids).gte("due_on", since),
  ]);
  if (s.error) throw s.error;
  if (c.error) throw c.error;
  return buildFlags(ids, (s.data ?? []) as CheckinSchedule[], (c.data ?? []) as { client_id: string; due_on: string; status: "submitted" | "reviewed" }[], new Date());
}
