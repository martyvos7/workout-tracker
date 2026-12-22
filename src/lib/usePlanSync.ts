"use client";
/**
 * Keeps a running workout in line with its plan day while the workout screen is open: checked when
 * the screen opens or comes back into view, and every so often for edits made elsewhere (a trainer,
 * another device). Failures are silent and tried again on the next check.
 */
import { type RefObject, useEffect, useRef } from "react";
import { fetchExercisesById, fetchPlanDay } from "./data";
import { addedExercises, applyPlan, planChanged, type PlanChange } from "./plan-sync";
import type { Profile } from "./types";
import { historyFor, type LocalSession } from "./workout";

const POLL_MS = 15000;

export function usePlanSync(opts: {
  /** The running workout's plan day, or null when there is nothing to follow. */
  dayId: string | null;
  sessionId: string | null;
  profile: Profile | null;
  session: RefObject<LocalSession | null>;
  mutate: (fn: (draft: LocalSession) => void) => LocalSession | null;
  onChange: (next: LocalSession, change: PlanChange) => void;
}) {
  const { dayId, sessionId, session } = opts;
  const latest = useRef(opts);
  useEffect(() => {
    latest.current = opts;
  });

  useEffect(() => {
    if (!dayId || !sessionId) return;
    let stopped = false;
    let busy = false;
    const running = () => {
      const cur = session.current;
      return !stopped && cur?.session.id === sessionId && cur.session.status === "in_progress" ? cur : null;
    };
    const check = async () => {
      const day = await fetchPlanDay(dayId);
      let cur = running();
      // The day itself is gone: keep training with what you have.
      if (!day || !cur || !planChanged(cur, day)) return;
      const ids = addedExercises(cur, day.planned);
      const [exercises, history] = ids.length ? await Promise.all([fetchExercisesById(ids), historyFor(cur.session.user_id, ids, sessionId)]) : [[], {}];
      cur = running();
      const { profile, mutate, onChange } = latest.current;
      if (!cur || !profile) return;
      const added = new Map(exercises.map((e) => [e.id, { exercise: e, history: history[e.id] ?? [] }]));
      let change: PlanChange | null = null;
      const next = mutate((d) => {
        change = applyPlan(d, day, { profile, added });
      });
      if (next && change) onChange(next, change);
    };
    const tick = () => {
      if (busy || document.visibilityState !== "visible" || !navigator.onLine) return;
      busy = true;
      void check()
        .catch(() => {})
        .finally(() => {
          busy = false;
        });
    };
    tick();
    const iv = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("online", tick);
    return () => {
      stopped = true;
      clearInterval(iv);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("online", tick);
    };
  }, [dayId, sessionId, session]);
}
