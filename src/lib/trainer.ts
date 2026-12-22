"use client";
/**
 * Trainer mode (martyn, 2026-12-21).
 * A trainer picks a client; Plan, Progress and History then read and write that client's data
 * (RLS allows it only for linked clients). Everything else stays on the trainer's own account.
 */
import { tr } from "./i18n.ts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { setDataOwner } from "./data";
import type { LiveSetEdit, LiveSnapshot, QueuedEdit } from "./live-edit";
import { sb } from "./supabase";

export interface ActiveClient {
  id: string;
  username: string;
  gender: "male" | "female" | null;
}

export interface ClientOverview {
  client_id: string;
  username: string;
  gender: "male" | "female" | null;
  avatar_url: string | null;
  linked_at: string;
  last_workout_at: string | null;
  workouts_7d: number;
  workouts_28d: number;
  live_since: string | null;
}

let trainerId: string | null = null;
let active: ActiveClient | null = null;
const listeners = new Set<() => void>();
const key = () => `wt-client:${trainerId}`;

function emit() {
  setDataOwner(active?.id ?? null);
  listeners.forEach((l) => l());
}

/** Called by AppShell: restores the last picked client while Trainer mode is on, clears it otherwise. */
export function initTrainer(uid: string | null, trainerMode: boolean) {
  const next = uid && trainerMode ? uid : null;
  let restored: ActiveClient | null = null;
  if (next) {
    try {
      restored = JSON.parse(localStorage.getItem(`wt-client:${next}`) ?? "null");
    } catch {}
  }
  if (next === trainerId && (active?.id ?? null) === (restored?.id ?? null)) return;
  trainerId = next;
  active = restored;
  emit();
}

export function setActiveClient(c: ActiveClient | null) {
  if (!trainerId) return;
  active = c;
  try {
    if (c) localStorage.setItem(key(), JSON.stringify(c));
    else localStorage.removeItem(key());
  } catch {}
  emit();
}

export function useActiveClient(): ActiveClient | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => active,
    () => null,
  );
}

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

export async function listClients(): Promise<ClientOverview[]> {
  return must<ClientOverview[]>(await sb().rpc("trainer_clients_overview")) ?? [];
}

export async function createClient(username: string, password: string, gender: "male" | "female"): Promise<string> {
  return must<string>(await sb().rpc("trainer_create_client", { p_username: username.trim().toLowerCase(), p_password: password, p_gender: gender }));
}

export async function setClientPassword(clientId: string, password: string) {
  must(await sb().rpc("trainer_set_client_password", { p_client: clientId, p_password: password }));
}

/** Ends the link (trainer or client side). The client's account and data stay. */
export async function removeLink(clientId: string, trainerIdArg: string) {
  must(await sb().from("trainer_clients").delete().eq("trainer_id", trainerIdArg).eq("client_id", clientId).select());
}

/** When each client last had the app open: client id -> ISO time. */
export async function clientsLastSeen(): Promise<Record<string, string>> {
  const rows = must<{ client_id: string; last_seen_at: string }[]>(await sb().rpc("trainer_clients_last_seen")) ?? [];
  return Object.fromEntries(rows.map((r) => [r.client_id, r.last_seen_at]));
}

/** A client's running workout as their phone last posted it, plus edits the phone hasn't picked up yet. */
export interface ClientLiveWorkout {
  session_id: string;
  name: string;
  /** When the phone last checked in; null if it hasn't (older app version). */
  synced_at: string | null;
  snapshot: LiveSnapshot;
  edits: QueuedEdit[];
}
export async function clientLiveWorkout(clientId: string): Promise<ClientLiveWorkout | null> {
  return must<ClientLiveWorkout | null>(await sb().rpc("trainer_live_workout", { p_client: clientId }));
}
export async function editLiveSets(sessionId: string, edits: LiveSetEdit[]) {
  must(await sb().rpc("trainer_edit_live_sets", { p_session: sessionId, p_edits: edits }));
}
export async function discardLiveWorkout(sessionId: string) {
  must(await sb().rpc("trainer_discard_live_workout", { p_session: sessionId }));
}

/** Messaging is trainer <-> client only. One row per person I can message, newest chat first. */
export interface ChatThread {
  other_id: string;
  username: string;
  avatar_url: string | null;
  role: "client" | "trainer";
  last_body: string | null;
  last_at: string | null;
  last_mine: boolean | null;
  unread: number;
}
export async function chatThreads(): Promise<ChatThread[]> {
  return must<ChatThread[]>(await sb().rpc("chat_threads")) ?? [];
}

/** Chat link for a person (the chat screen lives at /friends/chat). */
export const chatHref = (id: string, username: string) => `/friends/chat?id=${id}&u=${encodeURIComponent(username)}`;

/** Polls my chat threads (for unread badges). */
export function useChatThreads(pollMs = 15000): ChatThread[] | null {
  const [rows, setRows] = useState<ChatThread[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      chatThreads().then((r) => alive && setRows(r), () => {});
    };
    load();
    const iv = setInterval(load, pollMs);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [pollMs]);
  return rows;
}

export async function myTrainer(): Promise<{ trainer_id: string; username: string; linked_at: string } | null> {
  const rows = must<{ trainer_id: string; username: string; linked_at: string }[]>(await sb().rpc("my_trainer")) ?? [];
  return rows[0] ?? null;
}

/** "Today", "Yesterday", "3d ago", "2w ago". */
export function ago(iso: string | null): string {
  if (!iso) return tr`No workouts yet`;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return tr`Trained today`;
  if (days === 1) return tr`Trained yesterday`;
  if (days < 14) return tr`Trained ${days}d ago`;
  return tr`Trained ${Math.floor(days / 7)}w ago`;
}
