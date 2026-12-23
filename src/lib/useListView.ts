"use client";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { dataUser } from "./data";

/** Rows drawn at first, and added each time the end comes near. */
const PAGE = 30;

interface View {
  query: string;
  filter: string;
  shown: number;
  y: number;
}
const left = new Map<string, View>();

/**
 * Search, filter and scroll position of a long list. Call `leave()` when opening a row: coming back
 * then shows the list as it was, instead of starting at the top of 300 names again.
 * `ready` is whether the rows are there. Without a `name` (a list in a sheet) nothing is remembered.
 */
export function useListView<F extends string>(name: string | null, all: F, ready: boolean) {
  const key = name && `${dataUser()}:${name}`;
  const [view, setView] = useState<View>(() => (key && left.get(key)) || { query: "", filter: all, shown: PAGE, y: 0 });
  const returnTo = useRef(view.y);

  useLayoutEffect(() => {
    if (!ready || !returnTo.current) return;
    window.scrollTo(0, returnTo.current);
    returnTo.current = 0;
  }, [ready]);

  const change = useCallback(
    (patch: Partial<View>) => {
      setView((v) => ({ ...v, ...patch, shown: PAGE }));
      if (key) {
        left.delete(key);
        window.scrollTo(0, 0);
      }
    },
    [key],
  );

  return {
    query: view.query,
    filter: view.filter as F,
    shown: view.shown,
    setQuery: useCallback((query: string) => change({ query }), [change]),
    setFilter: useCallback((filter: F) => change({ filter }), [change]),
    /** Back to the first rows, after changing the order. */
    restart: useCallback(() => change({}), [change]),
    more: useCallback(() => setView((v) => ({ ...v, shown: v.shown + PAGE })), []),
    leave: () => {
      if (key) left.set(key, { ...view, y: window.scrollY });
    },
  };
}
