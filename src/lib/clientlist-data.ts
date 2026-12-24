import { toDay, type CheckinSchedule } from "./checkins";
import { buildFlags, type CheckinFlags } from "./clientlist";
import { sb } from "./supabase";

type CheckinRow = { client_id: string; due_on: string; status: "submitted" | "reviewed" };

/** Every row of a read: the server hands out at most 1000 at a time. */
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown; count: number | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const r = await page(rows.length, rows.length + 999);
    if (r.error) throw r.error;
    const got = (r.data ?? []) as T[];
    rows.push(...got);
    if (!got.length || rows.length >= (r.count ?? 0)) return rows;
  }
}

/**
 * Check-in flags for the trainer's clients. RLS limits rows to their own clients, so the ids aren't
 * sent along: with hundreds of clients they'd make the address too long for the server.
 */
export async function loadCheckinFlags(ids: string[]): Promise<Record<string, CheckinFlags>> {
  if (ids.length === 0) return {};
  const daysBack = (n: number) => toDay(new Date(Date.now() - n * 86400_000));
  const checkins = () => sb().from("checkins").select("client_id, due_on, status", { count: "exact" });
  const [schedules, waiting, reviewed] = await Promise.all([
    allRows<CheckinSchedule>((a, b) => sb().from("checkin_schedules").select("*", { count: "exact" }).order("client_id").range(a, b)),
    allRows<CheckinRow>((a, b) => checkins().eq("status", "submitted").gte("due_on", daysBack(60)).order("id").range(a, b)),
    // Reviewed ones only matter for the due date that is current now: at most a week back.
    allRows<CheckinRow>((a, b) => checkins().eq("status", "reviewed").gte("due_on", daysBack(8)).order("id").range(a, b)),
  ]);
  return buildFlags(ids, schedules, [...waiting, ...reviewed], new Date());
}
