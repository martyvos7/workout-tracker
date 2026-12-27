"use client";
/** A trainer's labels for grouping clients, and actions on many clients at once. Clients never see labels. */
import type { CheckinSchedule } from "./checkins";
import { allRows } from "./clientlist-data";
import { sb } from "./supabase";

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

/** client id -> labels, A to Z. */
export async function loadLabels(): Promise<Record<string, string[]>> {
  const rows = await allRows<{ client_id: string; label: string }>((a, b) =>
    sb().from("client_labels").select("client_id, label", { count: "exact" }).order("label").order("client_id").range(a, b),
  );
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.client_id] ??= []).push(r.label);
  return out;
}

export async function labelClients(ids: string[], label: string, on: boolean) {
  must(await sb().rpc("label_clients", { p_clients: ids, p_label: label.trim(), p_on: on }));
}

/** One message to each of them, in their own chat. Returns how many got it. */
export async function messageClients(ids: string[], body: string): Promise<number> {
  return must<number>(await sb().rpc("message_clients", { p_clients: ids, p_body: body }));
}

/** The same check-in schedule for all of them. Replaces the one they had. */
export async function scheduleClients(ids: string[], s: Omit<CheckinSchedule, "client_id" | "created_at" | "updated_at">) {
  must(await sb().from("checkin_schedules").upsert(ids.map((client_id) => ({ client_id, ...s })), { onConflict: "client_id" }).select("client_id"));
}
