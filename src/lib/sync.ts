"use client";
/**
 * Write outbox. Every workout write goes through here:
 *  1. The op is appended to IndexedDB *before* any network call, so a set is never lost.
 *  2. Ops are replayed in order, rows of the same table together in one request. Upserts use
 *     client-generated UUIDs, so retries are idempotent.
 *  3. Only a confirmed server response removes an op. Status is never "saved" before that.
 */
import { tr } from "./i18n.ts";
import { useSyncExternalStore } from "react";
import { outboxGet, outboxSet } from "./localdb";
import { addOp, nextBatch, type OutboxOp, removeSent, type Table } from "./outbox";
import { isNetworkError, markChanged, sb } from "./supabase";

export type { OutboxOp, Table };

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

type Write = { table: Table; kind: "upsert" | "delete"; id: string; row?: Record<string, unknown> };
let lastQueued = 0;

export function enqueue(table: Table, kind: "upsert" | "delete", id: string, row?: Record<string, unknown>) {
  return enqueueAll([{ table, kind, id, row }]);
}

/** Queue several writes in one go, in this order. */
export function enqueueAll(writes: Write[]) {
  markChanged();
  return locked(async () => {
    if (!userId) throw new Error(tr`Not signed in`);
    let ops = await read();
    for (const w of writes) {
      // Always a new number: it tells a changed row apart from the one being sent.
      lastQueued = Math.max(Date.now(), lastQueued + 1);
      ops = addOp(ops, { ...w, key: `${w.table}:${w.id}`, queuedAt: lastQueued });
    }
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
  // Refused by the server this round. They stay queued and are retried later, but don't hold up the rest.
  const refused = new Set<string>();
  let single = false;
  let lastError: string | null = null;
  try {
    for (;;) {
      const ops = await read();
      const batch = nextBatch(ops, refused, single);
      if (!batch.length) {
        if (ops.length) {
          setStatus({ state: "error", pending: ops.length, lastError });
          scheduleRetry(15000);
        } else setStatus({ state: "saved", pending: 0, lastError: null, lastSavedAt: Date.now() });
        return;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setStatus({ state: "offline", pending: ops.length });
        return;
      }
      setStatus({ state: "saving", pending: ops.length });
      try {
        const table = sb().from(batch[0].table);
        const res = batch[0].kind === "upsert" ? await table.upsert(batch.map((o) => o.row!), { onConflict: "id" }) : await table.delete().eq("id", batch[0].id);
        if (res.error) throw res.error;
      } catch (err) {
        if (isNetworkError(err)) {
          setStatus({ state: "offline", pending: ops.length });
          scheduleRetry();
          return;
        }
        // One bad row fails the whole request: send them one by one to find it.
        if (batch.length > 1) {
          single = true;
          continue;
        }
        // Server rejected it (validation/RLS). Keep it, surface the error, and retry later
        // in case it was transient (e.g. expired token): never drop a set silently.
        const op = batch[0];
        const { message, code } = (err ?? {}) as { message?: string; code?: string };
        lastError = message ?? String(err);
        const msg = lastError;
        await locked(async () => outboxSet(okey(), (await read()).map((o) => (o.key === op.key ? { ...o, error: msg } : o))));
        refused.add(op.key);
        // Problems with the request itself (like an expired sign-in) hit every op the same way.
        if (code?.startsWith("PGRST")) {
          setStatus({ state: "error", pending: ops.length, lastError });
          scheduleRetry(15000);
          return;
        }
        continue;
      }
      // Remove what was sent, unless it was replaced while in flight.
      await locked(async () => outboxSet(okey(), removeSent(await read(), batch)));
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
