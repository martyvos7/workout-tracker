"use client";
/**
 * Trainer mode (martyn, 2026-12-21).
 * A trainer picks a client; Plan, Progress and History then read and write that client's data
 * (RLS allows it only for linked clients). Everything else stays on the trainer's own account.
 */
import { tr } from "./i18n.ts";
import { useEffect, useSyncExternalStore } from "react";
import { dataUser, setDataOwner, type LoadMode } from "./data";
import { daysAgo } from "./dates";
import type { LiveSetEdit, LiveSnapshot, QueuedEdit } from "./live-edit";
import { cacheGet, cacheSet } from "./localdb";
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

// Pictures are left out on purpose: they are ~30 KB each, and these lists refresh every few seconds.
// Rows show them with <PersonAvatar>, which loads each picture once.
const CLIENT_COLS = "client_id, username, gender, linked_at, last_workout_at, workouts_7d, workouts_28d, live_since";

let lastClients: { uid: string; rows: ClientOverview[] } | null = null;
function keepClients(uid: string, rows: ClientOverview[]) {
  lastClients = { uid, rows };
  void cacheSet(`${uid}:clients`, rows).catch(() => {});
}
/** The client list as it was last loaded. Rejects when there is none. */
async function savedClients(): Promise<ClientOverview[]> {
  const uid = dataUser();
  if (uid && lastClients?.uid === uid) return lastClients.rows;
  const rows = uid ? await cacheGet<ClientOverview[]>(`${uid}:clients`) : undefined;
  if (!rows) throw new Error("No saved copy");
  return rows;
}

export async function listClients(mode: LoadMode = "fresh"): Promise<ClientOverview[]> {
  if (mode === "saved") return savedClients();
  const uid = dataUser();
  const rows = must<unknown>(await sb().rpc("trainer_clients_overview").select(CLIENT_COLS)) as ClientOverview[];
  if (uid && uid === dataUser()) keepClients(uid, rows);
  return rows;
}

/** One client; null when they aren't this trainer's client. */
export async function getClient(id: string | null, mode: LoadMode = "fresh"): Promise<ClientOverview | null> {
  if (!id) return null;
  if (mode === "saved") {
    const hit = (await savedClients()).find((c) => c.client_id === id);
    if (!hit) throw new Error("No saved copy");
    return hit;
  }
  return must<ClientOverview | null>(await sb().rpc("trainer_clients_overview").select(CLIENT_COLS).eq("client_id", id).maybeSingle());
}

export async function createClient(username: string, password: string, gender: "male" | "female"): Promise<string> {
  return must<string>(await sb().rpc("trainer_create_client", { p_username: username.trim().toLowerCase(), p_password: password, p_gender: gender }));
}

export async function setClientPassword(clientId: string, password: string) {
  must(await sb().rpc("trainer_set_client_password", { p_client: clientId, p_password: password }));
}

/** Ends the link. Only the trainer can do this (martyn, 2026-12-22). The client's account and data stay. */
export async function removeLink(clientId: string, trainerIdArg: string) {
  must(await sb().from("trainer_clients").delete().eq("trainer_id", trainerIdArg).eq("client_id", clientId).select());
  const saved = await savedClients().catch(() => null);
  if (saved) keepClients(trainerIdArg, saved.filter((c) => c.client_id !== clientId));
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
  role: "client" | "trainer";
  last_body: string | null;
  last_at: string | null;
  last_mine: boolean | null;
  unread: number;
}
export async function chatThreads(): Promise<ChatThread[]> {
  return must<unknown>(await sb().rpc("chat_threads").select("other_id, username, role, last_body, last_at, last_mine, unread")) as ChatThread[];
}

/** Chat previews for messages without text come from the server in English. */
export function threadPreview(body: string | null): string | null {
  if (body === "Voice message") return tr`Voice message`;
  if (body === "Photo") return tr`Photo`;
  if (body === "View-once photo") return tr`View-once photo`;
  if (body === "Video") return tr`Video`;
  if (body === "View-once video") return tr`View-once video`;
  if (body === "Shared a workout") return tr`Shared a workout`;
  if (body === "Shared a plan day") return tr`Shared a plan day`;
  return body;
}

/** Chat link for a person (the chat screen lives at /friends/chat). */
export const chatHref = (id: string, username: string) => `/friends/chat?id=${id}&u=${encodeURIComponent(username)}`;

// One shared copy of my chat threads. The tab bar badge, the inbox, the client list and the chat all
// read it, so there is one poll however many of them are on screen.
let threads: ChatThread[] | null = null;
let threadsOf: string | null = null;
const threadListeners = new Set<() => void>();
const pollers = new Map<symbol, number>();
let pollTimer: ReturnType<typeof setTimeout> | null = null;

function setThreads(next: ChatThread[] | null) {
  if (JSON.stringify(next) === JSON.stringify(threads)) return;
  threads = next;
  threadListeners.forEach((l) => l());
}

/** Fetch my chat threads now (after signing in, or after reading messages). */
export async function refreshChatThreads() {
  const uid = dataUser();
  if (uid !== threadsOf) {
    threadsOf = uid;
    setThreads(null);
    // Last known threads first, so the tab bar doesn't change under your thumb a moment after opening.
    if (uid)
      void cacheGet<ChatThread[]>(`${uid}:threads`).then(
        (saved) => {
          if (saved && threadsOf === uid && threads === null) setThreads(saved);
        },
        () => {},
      );
  }
  if (!uid || !navigator.onLine) return;
  try {
    const rows = await chatThreads();
    if (threadsOf !== uid) return;
    setThreads(rows);
    void cacheSet(`${uid}:threads`, rows).catch(() => {});
  } catch {}
}

function schedulePoll() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  if (!pollers.size) return;
  pollTimer = setTimeout(async () => {
    if (document.visibilityState === "visible") await refreshChatThreads();
    schedulePoll();
  }, Math.min(...pollers.values()));
}
if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && pollers.size) void refreshChatThreads();
  });

/** My chat threads, kept up to date while the app is in the foreground. Null until known. */
export function useChatThreads(pollMs = 15000): ChatThread[] | null {
  useEffect(() => {
    const me = Symbol();
    pollers.set(me, pollMs);
    schedulePoll();
    return () => {
      pollers.delete(me);
      schedulePoll();
    };
  }, [pollMs]);
  return useSyncExternalStore(
    (cb) => {
      threadListeners.add(cb);
      return () => threadListeners.delete(cb);
    },
    () => threads,
    () => null,
  );
}

export async function myTrainer(): Promise<{ trainer_id: string; username: string; linked_at: string } | null> {
  const rows = must<{ trainer_id: string; username: string; linked_at: string }[]>(await sb().rpc("my_trainer")) ?? [];
  return rows[0] ?? null;
}

/** "Today", "Yesterday", "3d ago", "2w ago". */
export function ago(iso: string | null): string {
  if (!iso) return tr`No workouts yet`;
  const days = daysAgo(iso);
  if (days <= 0) return tr`Trained today`;
  if (days === 1) return tr`Trained yesterday`;
  if (days < 14) return tr`Trained ${days}d ago`;
  return tr`Trained ${Math.floor(days / 7)}w ago`;
}

/** Replace the score of a client's finished workout; null goes back to the calculated one. */
export async function setWorkoutScore(sessionId: string, score: number | null): Promise<void> {
  must(await sb().rpc("trainer_set_workout_score", { p_session: sessionId, p_score: score }));
}
