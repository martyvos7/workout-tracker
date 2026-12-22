"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Cached, LoadMode } from "./data";

/**
 * Loads data for a screen. With `savedFirst` the copy on this phone shows right away while the
 * server is asked for the latest, so `data` can be there while `loading` is still true. The loader
 * then gets a mode to pass on to the reads in data.ts.
 */
export function useLoad<T>(fn: (mode: LoadMode) => Promise<Cached<T> | T>, deps: unknown[] = [], { savedFirst = false }: { savedFirst?: boolean } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const lastTick = useRef(0);
  const running = useRef<Promise<T | null>>(Promise.resolve(null));
  useEffect(() => {
    let alive = true;
    let answered = false;
    // A reload follows a change, so the saved copy is the old state: don't go back to it.
    const reloading = tick !== lastTick.current;
    lastTick.current = tick;
    setLoading(true);
    setError(null);
    const show = (r: Cached<T> | T): T => {
      const wrapped = r && typeof r === "object" && "stale" in (r as object) && "data" in (r as object);
      const value = wrapped ? (r as Cached<T>).data : (r as T);
      if (alive) {
        setData(value);
        setStale(wrapped ? (r as Cached<T>).stale : false);
      }
      return value;
    };
    if (savedFirst && !reloading)
      fn("saved").then(
        (r) => {
          if (!answered) show(r);
        },
        () => {},
      );
    running.current = fn("fresh")
      .then(
        (r) => {
          answered = true;
          return show(r);
        },
        (e) => {
          if (alive) setError(e);
          return null;
        },
      )
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  /** The server's answer to the load that is running (or ran last); null if it failed or takes over `ms`. */
  const latest = useCallback((ms = 4000) => Promise.race([running.current, new Promise<null>((done) => setTimeout(() => done(null), ms))]), []);
  return { data, error, loading, stale, reload, setData, latest };
}
