"use client";
/**
 * Local persistence in IndexedDB (via idb-keyval).
 * - cache: last good copy of read queries, so screens reopen offline.
 * - outbox: pending writes, replayed in order when online.
 * - sessions: the active workout's full state, so a refresh never loses a set.
 * Everything is namespaced by user id and wiped on sign-out (shared-device privacy).
 */
import { createStore, get, set, del, keys, clear, type UseStore } from "idb-keyval";

let stores: { cache: UseStore; outbox: UseStore; sessions: UseStore } | null = null;
function s() {
  if (!stores) {
    stores = {
      cache: createStore("wt-cache", "kv"),
      outbox: createStore("wt-outbox", "kv"),
      sessions: createStore("wt-sessions", "kv"),
    };
  }
  return stores;
}

export const cacheGet = <T,>(k: string) => get<T>(k, s().cache);
export const cacheSet = (k: string, v: unknown) => set(k, v, s().cache);

export const outboxGet = <T,>(k: string) => get<T>(k, s().outbox);
export const outboxSet = (k: string, v: unknown) => set(k, v, s().outbox);

export const sessionGet = <T,>(k: string) => get<T>(k, s().sessions);
export const sessionSet = (k: string, v: unknown) => set(k, v, s().sessions);
export const sessionDel = (k: string) => del(k, s().sessions);
export const sessionKeys = () => keys(s().sessions);

export async function wipeLocal() {
  await Promise.all([clear(s().cache), clear(s().outbox), clear(s().sessions)]);
}
