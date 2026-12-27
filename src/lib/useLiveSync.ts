"use client";
/**
 * Client's side of a live workout: while the workout screen is open, post what's on it for the
 * trainer and pick up the trainer's changes. Failures are silent, since training never waits for this.
 */
import { type RefObject, useCallback, useEffect, useRef } from "react";
import { type QueuedEdit, toSnapshot } from "./live-edit";
import { sb } from "./supabase";
import type { LocalSession } from "./workout";

const POLL_MS = 3000;

interface SyncReply {
  watching: boolean;
  stored?: boolean;
  discarded: boolean;
  edits: QueuedEdit[];
}

export function useLiveSync(opts: {
  /** The running workout, or null when there is nothing to sync. */
  sessionId: string | null;
  session: RefObject<LocalSession | null>;
  /** Finishes before the next round, so an edit is never handled twice; if it fails, the edits come again. */
  onEdits: (edits: QueuedEdit[]) => Promise<void>;
  onDiscarded: () => void;
}): () => Promise<void> {
  const { sessionId, session } = opts;
  const handlers = useRef(opts);
  useEffect(() => {
    handlers.current = opts;
  });
  const running = useRef<Promise<void> | null>(null);
  const stopped = useRef(false);
  const sent = useRef("");

  const once = useCallback(async () => {
    const cur = session.current;
    if (stopped.current || !cur || cur.session.id !== sessionId || !navigator.onLine) return;
    const snapshot = toSnapshot(cur);
    const text = JSON.stringify(snapshot);
    const { data, error } = await sb().rpc("sync_live_workout", { p_session: sessionId, p_ack: cur.liveEditId ?? 0, p_snapshot: text === sent.current ? null : snapshot });
    if (error || stopped.current || session.current?.session.id !== sessionId) return;
    const r = data as SyncReply;
    if (!r.watching) {
      stopped.current = true;
      return;
    }
    if (r.stored) sent.current = text;
    if (r.discarded) {
      stopped.current = true;
      handlers.current.onDiscarded();
      return;
    }
    const fresh = r.edits.filter((e) => e.id > (session.current?.liveEditId ?? 0));
    if (fresh.length) await handlers.current.onEdits(fresh);
  }, [sessionId, session]);

  /** One round at a time. */
  const sync = useCallback(() => {
    running.current ??= once()
      .catch(() => {})
      .finally(() => {
        running.current = null;
      });
    return running.current;
  }, [once]);

  useEffect(() => {
    if (!sessionId) return;
    stopped.current = false;
    sent.current = "";
    const tick = () => {
      if (document.visibilityState === "visible") void sync();
    };
    tick();
    const iv = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      stopped.current = true;
      clearInterval(iv);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [sessionId, sync]);

  /** Last look before finishing: a fresh round, but never hold the client up for more than 3 seconds. */
  return useCallback(async () => {
    const latest = (async () => {
      await running.current;
      await sync();
    })();
    await Promise.race([latest, new Promise<void>((done) => setTimeout(done, 3000))]);
  }, [sync]);
}
