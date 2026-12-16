"use client";
import { useCallback, useEffect, useState } from "react";
import type { Cached } from "./data";

export function useLoad<T>(fn: () => Promise<Cached<T> | T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    fn()
      .then((r) => {
        if (!alive) return;
        if (r && typeof r === "object" && "stale" in (r as object) && "data" in (r as object)) {
          setData((r as Cached<T>).data);
          setStale((r as Cached<T>).stale);
        } else {
          setData(r as T);
          setStale(false);
        }
      })
      .catch((e) => alive && setError(e))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading, stale, reload, setData };
}
