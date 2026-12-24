"use client";
/**
 * Pictures of the people a trainer works with (and a client's trainer). A picture is ~30 KB of text,
 * so lists don't carry them: each one is fetched when its row shows, a batch at a time, kept on this
 * phone, and looked up again when the copy is over an hour old.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { dataUser } from "./data";
import { cacheGet, cacheSet } from "./localdb";
import { sb } from "./supabase";

const MAX_AGE = 3600_000;
const BATCH = 30;
type Role = "client" | "trainer";
interface Saved {
  src: string | null;
  at: number;
}

let owner: string | null = null;
let pictures = new Map<string, Saved>();
let asked = new Set<string>();
let queue: { id: string; role: Role }[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

/** Another account signed in: forget the last one's people. */
function startFor(uid: string | null) {
  if (uid === owner) return;
  owner = uid;
  pictures = new Map();
  asked = new Set();
  queue = [];
}

function show(id: string, p: Saved) {
  const changed = pictures.get(id)?.src !== p.src;
  pictures.set(id, p);
  if (changed) listeners.forEach((l) => l());
}

async function fetchPictures(ids: string[], role: Role): Promise<Map<string, string | null>> {
  // A trainer can read their clients' profiles; a client gets their trainer's picture with the chat list.
  const r =
    role === "client"
      ? await sb().from("profiles").select("id, avatar_url").in("id", ids)
      : await sb().rpc("chat_threads").select("id:other_id, avatar_url").in("other_id", ids);
  if (r.error) throw r.error;
  return new Map((r.data as unknown as { id: string; avatar_url: string | null }[]).map((x) => [x.id, x.avatar_url]));
}

async function flush() {
  timer = null;
  const uid = owner;
  const role = queue[0]?.role;
  if (!uid || !role) return;
  const ids = queue.filter((q) => q.role === role).slice(0, BATCH).map((q) => q.id);
  queue = queue.filter((q) => !ids.includes(q.id));
  if (queue.length) timer = setTimeout(flush, 0);
  try {
    const found = await fetchPictures(ids, role);
    if (owner !== uid) return;
    for (const id of ids) {
      const p = { src: found.get(id) ?? null, at: Date.now() };
      show(id, p);
      void cacheSet(`${uid}:picture:${id}`, p).catch(() => {});
    }
  } catch {
    // Offline or failed: the initial stays, and the next time the row shows tries again.
  } finally {
    if (owner === uid) ids.forEach((id) => asked.delete(id));
  }
}

async function want(id: string, role: Role) {
  startFor(dataUser());
  const uid = owner;
  if (!uid || asked.has(id)) return;
  asked.add(id);
  let p = pictures.get(id);
  if (!p) {
    p = await cacheGet<Saved>(`${uid}:picture:${id}`).catch(() => undefined);
    if (owner !== uid) return;
    if (p) show(id, p);
  }
  if (p && Date.now() - p.at < MAX_AGE) {
    asked.delete(id);
    return;
  }
  queue.push({ id, role });
  timer ??= setTimeout(flush, 20);
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

/** Someone's picture, or null while it loads and when they have none. */
export function usePicture(id: string, role: Role | undefined): string | null {
  useEffect(() => {
    if (id && role) void want(id, role);
  }, [id, role]);
  return useSyncExternalStore(
    subscribe,
    useCallback(() => (owner === dataUser() ? (pictures.get(id)?.src ?? null) : null), [id]),
    () => null,
  );
}
