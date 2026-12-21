"use client";
/**
 * Write outbox. Every workout write goes through here:
 *  1. The op is appended to IndexedDB *before* any network call, so a set is never lost.
 *  2. Ops are replayed in order. Upserts use client-generated UUIDs, so retries are idempotent.
 *  3. Only a confirmed server response removes an op. Status is never "saved" before that.
 */
import { tr } from "./i18n.ts";
import { useSyncExternalStore } from "react";
import { outboxGet, outboxSet } from "./localdb";
import { isNetworkError, sb } from "./supabase";

export type Table = "workout_sessions" | "session_exercises" | "sets";

export interface OutboxOp {
  key: string; // table:id — later ops for the same row replace earlier ones
  table: Table;
  kind: "upsert" | "delete";
  id: string;
  row?: Record<string, unknown>;
  queuedAt: number;
  error?: string;
}

export type SyncState = "idle" | "saving" | "saved" | "offline" | "error";

interface Status {
  state: SyncState;
  pending: number;
  lastError: string | null;
  lastSavedAt: number | null;
}

let status: Status = { state: "idle", pending: 0, lastError: null, lastSavedAt: null };
const listeners = new Set<() => void>();
function setStatus(patch: Partial<Status>) {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
}

export function useSyncStatus(): Status {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => status,
    () => status,
  );
}

let userId: string | null = null;
const okey = () => `outbox:${userId}`;

// Serialise all outbox mutations so concurrent taps can't clobber each other.
let chain: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

async function read(): Promise<OutboxOp[]> {
  return ((await outboxGet<OutboxOp[]>(okey())) ?? []).slice();
}

export async function initSync(uid: string | null) {
  userId = uid;
  if (!uid) {
    setStatus({ state: "idle", pending: 0, lastError: null });
    return;
  }
  const ops = await read();
  setStatus({ pending: ops.length, state: ops.length ? (navigator.onLine ? "saving" : "offline") : "idle" });
  void flush();
}

export function enqueue(table: Table, kind: "upsert" | "delete", id: string, row?: Record<string, unknown>) {
  return locked(async () => {
    if (!userId) throw new Error(tr`Not signed in`);
    const ops = await read();
    const key = `${table}:${id}`;
    const op: OutboxOp = { key, table, kind, id, row, queuedAt: Date.now() };
    const idx = ops.findIndex((o) => o.key === key);
    if (idx >= 0) {
      // Keep queue position (so parents stay before children) but take the newest payload.
      ops[idx] = kind === "upsert" && ops[idx].kind === "upsert" ? { ...op, row: { ...ops[idx].row, ...row } } : op;
    } else ops.push(op);
    await outboxSet(okey(), ops);
    setStatus({ pending: ops.length, state: navigator.onLine ? "saving" : "offline" });
  }).then(() => {
    void flush();
  });
}

let flushing = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

export async function flush(): Promise<void> {
  if (flushing || !userId) return;
  flushing = true;
  try {
    for (;;) {
      const ops = await read();
      if (!ops.length) {
        setStatus({ state: "saved", pending: 0, lastError: null, lastSavedAt: Date.now() });
        return;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setStatus({ state: "offline", pending: ops.length });
        return;
      }
      setStatus({ state: "saving", pending: ops.length });
      const op = ops[0];
      try {
        const res =
          op.kind === "upsert"
            ? await sb().from(op.table).upsert(op.row!, { onConflict: "id" })
            : await sb().from(op.table).delete().eq("id", op.id);
        if (res.error) throw res.error;
      } catch (err) {
        if (isNetworkError(err)) {
          setStatus({ state: "offline", pending: ops.length });
          scheduleRetry();
          return;
        }
        // Server rejected it (validation/RLS). Keep it, surface the error, and retry later
        // in case it was transient (e.g. expired token) — never drop a set silently.
        const msg = (err as { message?: string })?.message ?? String(err);
        await locked(async () => {
          const cur = await read();
          if (cur[0]?.key === op.key) cur[0] = { ...cur[0], error: msg };
          await outboxSet(okey(), cur);
        });
        setStatus({ state: "error", pending: ops.length, lastError: msg });
        scheduleRetry(15000);
        return;
      }
      // Remove the op only if it wasn't replaced while in flight.
      await locked(async () => {
        const cur = await read();
        if (cur[0]?.key === op.key && cur[0].queuedAt === op.queuedAt) cur.shift();
        await outboxSet(okey(), cur);
      });
    }
  } finally {
    flushing = false;
  }
}

function scheduleRetry(ms = 5000) {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void flush(), ms);
}

export async function pendingIdsFor(table: Table): Promise<Set<string>> {
  const ops = await read();
  return new Set(ops.filter((o) => o.table === table).map((o) => o.id));
}

export async function hasPending(): Promise<boolean> {
  return (await read()).length > 0;
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flush());
  window.addEventListener("offline", () => setStatus({ state: "offline" }));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void flush();
  });
}
