"use client";
import { tr, trExercise } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ExercisePicker } from "@/components/ExercisePicker";
import { IconSwap } from "@/components/LineIcons";
import { Stepper } from "@/components/Stepper";
import { SyncBadge } from "@/components/SyncBadge";
import { WorkoutMessage } from "@/components/WorkoutMessage";
import { Button, ConfirmButton, cx, EmptyState, ErrorState, LinkButton, Sheet, Spinner, inputCls } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { fetchExerciseSets, fetchExercisesById, getExercises } from "@/lib/data";
import { fmtDate, relativeDays } from "@/lib/dates";
import { detectPRs, type PR } from "@/lib/records";
import { focusLabel, focusOf } from "@/lib/focus";
import { fatigueLine } from "@/lib/prefatigue";
import { workingSets } from "@/lib/recommend";
import type { CardioMetric, Exercise, Profile, SetRow, SetType, Units } from "@/lib/types";
import { type CardioFields, displayStep, fmtCardio, fmtScheme, fmtNumber, fmtSet, fmtWeight, fromDisplay, toDisplay, fmtVolume } from "@/lib/units";
import { uid } from "@/lib/uid";
import { applyEdits, newSet, type QueuedEdit } from "@/lib/live-edit";
import { useLiveSync } from "@/lib/useLiveSync";
import { usePlanSync } from "@/lib/usePlanSync";
import { canSwitchBack, type SwapChange, swapExercise, switchBack } from "@/lib/swap";
import { PlateSheet } from "@/components/PlateSheet";
import { CoachLine } from "@/components/CoachMedia";
import { fetchWorkoutCoaching, type WorkoutCoaching } from "@/lib/coach";
import { coachingFor, type Coaching, type WithVideo } from "@/lib/coaching";
import { warmupPlan, type WarmupPlan, type WarmupSet } from "@/lib/warmup";
import {
  buildItem,
  cardioDefaults,
  deleteSetRemote,
  discardSession,
  dropDiscarded,
  finishSession,
  historyFor,
  isCardio,
  openSession,
  persistItem,
  persistPlanChange,
  persistSet,
  persistSwap,
  applyFatigue,
  fatigueFor,
  saveLocal,
  setFatigueBaselines,
  type LocalItem,
  type LocalSession,
} from "@/lib/workout";

export default function WorkoutPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Workout />
    </Suspense>
  );
}

const SET_TYPES: { value: SetType; short: string; label: string }[] = [
  { value: "working", short: "", label: tr`Working` },
  { value: "warmup", short: "W", label: tr`Warm-up` },
];

function Workout() {
  const params = useSearchParams();
  const id = params.get("id");
  const { user, profile } = useAuth();
  const router = useRouter();
  const [s, setS] = useState<LocalSession | null>(null);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [sheet, setSheet] = useState<null | "add" | "swap" | "finish" | "menu" | "notes">(null);
  const [summary, setSummary] = useState<null | { prs: Record<string, PR[]> }>(null);
  const finishing = useRef(false);
  const [saving, setSaving] = useState(false);
  const lastTap = useRef<Record<string, number>>({});
  const units: Units = profile?.preferred_units ?? "kg";

  // Latest state, updated synchronously so persistence never races React's render cycle.
  const sRef = useRef<LocalSession | null>(null);
  useEffect(() => {
    sRef.current = s;
  }, [s]);

  // Coach cues and form videos (from the plan day and the trainer); never blocks the workout.
  const [coaching, setCoaching] = useState<WorkoutCoaching | null>(null);
  const dayId = s?.session.workout_day_id ?? null;
  const exKey = s ? [...new Set(s.items.map((i) => i.exercise.id))].sort().join(",") : "";
  useEffect(() => {
    if (!user || !exKey) return;
    let alive = true;
    fetchWorkoutCoaching(user.id, dayId, exKey.split(",")).then(
      (c) => alive && setCoaching(c),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [user, dayId, exKey]);


  useEffect(() => {
    if (!user || !id) return;
    let alive = true;
    (async () => {
      try {
        // The list is for "Add exercise"; a workout that is on this phone opens without waiting for it.
        const list = getExercises().then((ex) => ex.data);
        list.then((ex) => alive && setExercises(ex), () => {});
        const local = await openSession(user.id, id, () => list);
        if (!alive) return;
        // A forgotten workout with nothing logged gets dropped on open: nothing to show.
        if (local?.session.status === "abandoned") return router.replace("/");
        sRef.current = local;
        setS(local);
      } catch (e) {
        if (alive) setError(e);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [user, id, router]);

  /** Apply a mutation to a fresh copy of the latest state, re-render, and return it for persistence. */
  const mutate = useCallback((fn: (draft: LocalSession) => void): LocalSession | null => {
    const prev = sRef.current;
    if (!prev) return null;
    const draft: LocalSession = structuredClone(prev);
    fn(draft);
    sRef.current = draft;
    setS(draft);
    return draft;
  }, []);

  // Pre-fatigue: when you reach an exercise after extra work on the same muscles (e.g. the bench was
  // taken so you did flys first), lower its targets so the session isn't judged against fresh numbers.
  const curIdx = s ? Math.min(s.currentIndex, Math.max(0, s.items.length - 1)) : 0;
  useEffect(() => {
    const cur = sRef.current;
    if (!user || !cur || cur.session.status !== "in_progress") return;
    const info = fatigueFor(cur, curIdx);
    const it = cur.items[curIdx];
    if (!info || !it) return;
    info.off = it.se.recommendation_snapshot?.fatigue?.off;
    // Check on a copy first: mutating re-renders, which would re-run this effect.
    if (!applyFatigue(structuredClone(it), info)) return;
    let changed = false;
    const next = mutate((d) => {
      changed = applyFatigue(d.items[curIdx], info);
    });
    if (changed && next) void persistItem(user.id, next, next.items[curIdx].se);
  }, [s, curIdx, user, mutate]);

  /** A new exercise for this workout with its targets, not in the list yet. */
  const makeItem = async (ex: Exercise, cur: LocalSession, userId: string, p: Profile): Promise<LocalItem> => {
    const hist = await historyFor(userId, [ex.id], cur.session.id);
    return buildItem({ sessionId: cur.session.id, userId, exercise: ex, planned: null, profile: p, history: hist[ex.id] ?? [], sortOrder: cur.items.length, deload: !!cur.session.is_deload });
  };
  /** Goes at the end: everything already in the workout counts as its normal lead-in. */
  const appendItem = (d: LocalSession, it: LocalItem) => {
    it.se.sort_order = d.items.length;
    d.items.push(it);
    setFatigueBaselines(d.items, it);
  };

  // False once this screen is gone, so nothing that was still loading writes over a newer copy.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  // Live with the trainer: they see this workout and can change it or discard it.
  const [discarded, setDiscarded] = useState(false);
  const [trainerNote, setTrainerNote] = useState<string | null>(null);
  useEffect(() => {
    if (!trainerNote) return;
    const t = setTimeout(() => setTrainerNote(null), 8000);
    return () => clearTimeout(t);
  }, [trainerNote]);
  const syncLive = useLiveSync({
    sessionId: user && s?.session.status === "in_progress" ? s.session.id : null,
    session: sRef,
    onEdits: async (edits: QueuedEdit[]) => {
      const cur = sRef.current;
      if (!cur || !user || !profile) return;
      const ids = [...new Set(edits.flatMap((e) => e.exercise_id ?? []))];
      const missing = ids.filter((x) => !exercises.some((e) => e.id === x));
      // Offline this throws, so the edits stay queued and come again.
      const known = missing.length ? [...exercises, ...(await fetchExercisesById(missing))] : exercises;
      const news = await Promise.all(known.filter((e) => ids.includes(e.id)).map((e) => makeItem(e, cur, user.id, profile)));
      // It may have been finished, discarded or closed while the new exercises' history loaded.
      if (!open.current || sRef.current?.session.id !== cur.session.id || sRef.current.session.status !== "in_progress") return;
      let changed: string[] = [];
      let added: LocalItem[] = [];
      const next = mutate((d) => {
        changed = applyEdits(d.items.map((it) => ({ id: it.se.id, sets: it.sets })), edits, user.id);
        added = news.filter((n) => !d.items.some((it) => it.exercise.id === n.exercise.id));
        added.forEach((it) => appendItem(d, it));
        d.liveEditId = edits[edits.length - 1].id;
      });
      if (!next) return;
      const touched = next.items.filter((it) => it.sets.some((x) => changed.includes(x.id)));
      const names = (list: LocalItem[]) => list.map((it) => trExercise(it.exercise.name)).join(", ");
      const note = [added.length && tr`Your trainer added ${names(added)}`, touched.length && tr`Your trainer changed ${names(touched)}`].filter(Boolean).join(" · ");
      if (note) setTrainerNote(note);
      await saveLocal(user.id, next);
      for (const it of added) await persistItem(user.id, sRef.current ?? next, it.se);
      for (const st of touched.flatMap((it) => it.sets)) if (changed.includes(st.id) && st.completed_at) await persistSet(user.id, sRef.current ?? next, st);
    },
    onDiscarded: () => {
      const cur = sRef.current;
      if (!cur || !user) return;
      sRef.current = null;
      setS(null);
      setDiscarded(true);
      void dropDiscarded(user.id, cur.session.id);
    },
  });

  // Plan edits made during the workout (fewer sets, other reps, swapped exercises) show up here too.
  const [planNote, setPlanNote] = useState<string | null>(null);
  useEffect(() => {
    if (planNote === null) return;
    const t = setTimeout(() => setPlanNote(null), 8000);
    return () => clearTimeout(t);
  }, [planNote]);
  usePlanSync({
    dayId,
    sessionId: user && profile && s?.session.status === "in_progress" ? s.session.id : null,
    profile,
    session: sRef,
    mutate,
    onChange: (next, change) => {
      if (!user) return;
      if (change.names.length || change.save.length) setPlanNote(change.names.map((n) => trExercise(n)).join(", "));
      void persistPlanChange(user.id, next, change);
    },
  });

  if (discarded)
    return (
      <div className="pt-safe pt-16">
        <EmptyState title={tr`Your trainer discarded this workout`} body={tr`It won't count in your history or progress.`} action={<LinkButton href="/">{tr`Back to Today`}</LinkButton>} />
      </div>
    );
  if (!id) return <EmptyState title={tr`No workout selected`} action={<LinkButton href="/">{tr`Back to Today`}</LinkButton>} />;
  if (loading) return <Spinner label={tr`Opening workout`} />;
  if (error) return <ErrorState error={error} onRetry={() => location.reload()} />;
  if (!s || !user || !profile) return <EmptyState title={tr`Workout not found`} body={tr`It may have been deleted, or it hasn't synced from another device yet.`} action={<LinkButton href="/">{tr`Back to Today`}</LinkButton>} />;

  const readOnly = s.session.status !== "in_progress";
  const idx = Math.min(s.currentIndex, Math.max(0, s.items.length - 1));
  const item = s.items[idx];

  const commitSet = (itemId: string, setId: string, patch: Partial<SetRow>) => {
    const next = mutate((d) => {
      const it = d.items.find((i) => i.se.id === itemId);
      const st = it?.sets.find((x) => x.id === setId);
      if (!it || !st) return;
      // Typing a weight into a set carries it forward to later, untouched sets that had the same weight.
      if (patch.weight_kg !== undefined && !st.is_completed) {
        const before = st.weight_kg;
        const i = it.sets.indexOf(st);
        for (const later of it.sets.slice(i + 1)) if (!later.is_completed && !later.completed_at && later.weight_kg === before) later.weight_kg = patch.weight_kg;
      }
      Object.assign(st, patch);
      if (patch.is_completed && it.se.status === "pending") it.se.status = "pending";
    });
    // Persist after state settles.
    queueMicrotask(async () => {
      const cur = next ?? sRef.current;
      if (!cur) return;
      const it = cur.items.find((i) => i.se.id === itemId);
      const st = it?.sets.find((x) => x.id === setId);
      if (!st) return;
      // Only rows that have ever been completed are written to the server.
      if (st.is_completed || st.completed_at) await persistSet(user.id, cur, st);
      else await saveLocal(user.id, cur);
    });
  };

  const toggleComplete = (it: LocalItem, st: SetRow) => {
    const now = Date.now();
    if (now - (lastTap.current[st.id] ?? 0) < 700) return; // guard against accidental double taps
    lastTap.current[st.id] = now;
    if (st.is_completed) {
      commitSet(it.se.id, st.id, { is_completed: false });
      return;
    }
    if (isCardio(it.exercise) ? !(st.duration_sec && st.duration_sec > 0) : st.reps <= 0) return;
    commitSet(it.se.id, st.id, { is_completed: true, completed_at: new Date().toISOString() });
  };

  const updateItem = (itemId: string, patch: Partial<LocalItem["se"]>) => {
    const next = mutate((d) => {
      const it = d.items.find((i) => i.se.id === itemId);
      if (it) Object.assign(it.se, patch);
    });
    queueMicrotask(() => {
      const cur = next ?? sRef.current;
      const it = cur?.items.find((i) => i.se.id === itemId);
      if (cur && it) void persistItem(user.id, cur, it.se);
    });
  };

  const addSet = (it: LocalItem) => {
    const lastSet = it.sets[it.sets.length - 1];
    const ns = newSet({ id: uid(), itemId: it.se.id, userId: user.id, sets: it.sets, weight_kg: lastSet?.weight_kg ?? 0, reps: lastSet?.reps ?? it.se.min_reps });
    if (isCardio(it.exercise)) {
      // A new bout starts from the previous bout's numbers (or last session's).
      const base = lastSet ?? cardioDefaults(it.exercise, it.history);
      Object.assign(ns, {
        weight_kg: 0,
        reps: 0,
        duration_sec: base.duration_sec ?? 20 * 60,
        distance_km: base.distance_km ?? null,
        speed_kmh: base.speed_kmh ?? null,
        incline_pct: base.incline_pct ?? null,
        level: base.level ?? null,
      });
    }
    const next = mutate((d) => {
      d.items.find((i) => i.se.id === it.se.id)?.sets.push(ns);
    });
    queueMicrotask(() => next && void saveLocal(user.id, next));
  };

  /** Put suggested warm-up sets in front of the working sets. */
  const addWarmups = (it: LocalItem, ws: WarmupSet[]) => {
    const rows: SetRow[] = ws.map((w) => ({
      id: uid(),
      session_exercise_id: it.se.id,
      user_id: user.id,
      set_number: 0,
      weight_kg: w.weight_kg,
      reps: w.reps,
      set_type: "warmup",
      is_completed: false,
      completed_at: null,
      notes: null,
    }));
    const next = mutate((d) => {
      const di = d.items.find((i) => i.se.id === it.se.id);
      if (!di) return;
      di.sets = [...rows, ...di.sets];
      di.sets.forEach((x, i) => (x.set_number = i + 1));
    });
    queueMicrotask(() => next && void saveLocal(user.id, next));
  };

  const removeSet = (it: LocalItem, st: SetRow) => {
    const wasSaved = Boolean(st.completed_at);
    const next = mutate((d) => {
      const di = d.items.find((i) => i.se.id === it.se.id);
      if (!di) return;
      di.sets = di.sets.filter((x) => x.id !== st.id);
    });
    queueMicrotask(() => next && void deleteSetRemote(user.id, next, st, wasSaved));
  };

  /** Switch the current exercise between fatigue-adjusted and fresh targets. */
  const toggleFatigue = (it: LocalItem) => {
    const f = it.se.recommendation_snapshot?.fatigue;
    if (!f) return;
    let changed = false;
    const next = mutate((d) => {
      const di = d.items.find((x) => x.se.id === it.se.id);
      if (di) changed = applyFatigue(di, { ...f, off: !f.off });
    });
    const di = next?.items.find((x) => x.se.id === it.se.id);
    if (changed && next && di) void persistItem(user.id, next, di.se);
  };

  const goTo = (i: number) => {
    const next = mutate((d) => {
      d.currentIndex = Math.max(0, Math.min(d.items.length - 1, i));
    });
    queueMicrotask(() => next && void saveLocal(user.id, next));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const move = (dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= s.items.length) return;
    const next = mutate((d) => {
      [d.items[idx], d.items[j]] = [d.items[j], d.items[idx]];
      d.items.forEach((x, k) => (x.se.sort_order = k));
      d.currentIndex = j;
    });
    queueMicrotask(async () => {
      if (!next) return;
      await saveLocal(user.id, next);
      for (const x of [next.items[idx], next.items[j]]) await persistItem(user.id, next, x.se);
    });
  };

  const addExercise = async (ex: Exercise) => {
    setSheet(null);
    const it = await makeItem(ex, s, user.id, profile);
    let isNew = false;
    const next = mutate((d) => {
      // The trainer may have just added the same one.
      const at = d.items.findIndex((x) => x.exercise.id === ex.id);
      isNew = at < 0;
      if (isNew) appendItem(d, it);
      d.currentIndex = isNew ? d.items.length - 1 : at;
    });
    if (next && !isNew) await saveLocal(user.id, next);
    if (next && isNew) await persistItem(user.id, next, it.se);
  };

  /** Another exercise instead of this one, for this workout only. */
  const replaceExercise = async (old: LocalItem, ex: Exercise) => {
    setSheet(null);
    const hist = await historyFor(user.id, [ex.id], s.session.id);
    // It may have been finished, discarded or closed while the history loaded.
    if (!open.current || sRef.current?.session.id !== s.session.id || sRef.current.session.status !== "in_progress") return;
    let change: SwapChange | null = null;
    const next = mutate((d) => {
      change = swapExercise(d, old.se.id, ex, { profile, history: hist[ex.id] ?? [] });
    });
    if (next && change) await persistSwap(user.id, next, change);
  };

  const undoReplace = (it: LocalItem) => {
    let change: SwapChange | null = null;
    const next = mutate((d) => {
      change = switchBack(d, it.se.id);
    });
    if (next && change) void persistSwap(user.id, next, change);
  };

  const removeExercise = () => {
    if (!item || item.sets.some((x) => x.completed_at)) return;
    const removed = item;
    const next = mutate((d) => {
      d.items = d.items.filter((x) => x.se.id !== removed.se.id);
      d.items.forEach((x, k) => (x.se.sort_order = k));
      d.currentIndex = Math.max(0, Math.min(d.currentIndex, d.items.length - 1));
    });
    setSheet(null);
    queueMicrotask(async () => {
      if (!next) return;
      await saveLocal(user.id, next);
      // Mark as skipped server-side rather than deleting: keeps the recommendation snapshot auditable.
      await persistItem(user.id, next, { ...removed.se, status: "skipped" });
    });
  };

  const doFinish = async () => {
    if (finishing.current) return; // a second tap while the first is still saving
    finishing.current = true;
    setSaving(true);
    try {
      await syncLive(); // pick up the trainer's last changes; clears sRef if they just discarded it
      const cur = sRef.current;
      if (!cur) return;
      // Records vs all prior history (online), or the cached recent history (offline, or slow to answer).
      const prs: Record<string, PR[]> = {};
      await Promise.all(
        cur.items.map(async (it) => {
          if (isCardio(it.exercise)) return; // no load records for cardio
          const today = workingSets(it.sets);
          if (!today.length) return;
          let prior = [...it.history, ...(it.otherHistory ?? [])].flatMap((h) => workingSets(h.sets));
          if (navigator.onLine) {
            const all = await Promise.race([fetchExerciseSets(it.exercise.id).catch(() => null), new Promise<null>((done) => setTimeout(() => done(null), 5000))]);
            if (all) prior = all.filter((r) => r.session_id !== cur.session.id).flatMap((r) => workingSets(r.sets));
          }
          const found = detectPRs(today, prior);
          if (found.length) prs[it.se.id] = found;
        }),
      );
      // The trainer may have changed or discarded it in the meantime.
      if (!sRef.current) return;
      const next = structuredClone(sRef.current);
      const running = sRef.current;
      const saved = finishSession(user.id, next); // marks it finished before its first wait
      sRef.current = next; // so a trainer's edit that lands now can't reopen it
      try {
        await saved;
      } catch (e) {
        sRef.current = running;
        throw e;
      }
      setS(next);
      setSheet(null);
      setSummary({ prs });
    } finally {
      finishing.current = false;
      setSaving(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Summary view (after finishing, or opening a completed session)
  // ---------------------------------------------------------------------------
  if (summary || readOnly) {
    return <Summary s={s} units={units} prs={summary?.prs ?? {}} onDone={() => router.push("/")} />;
  }

  const doneSets = s.items.reduce((a, it) => a + it.sets.filter((x) => x.is_completed && x.set_type !== "warmup").length, 0);
  const totalSets = s.items.reduce((a, it) => a + it.sets.filter((x) => x.set_type !== "warmup").length, 0);
  const live = totals(s);
  const later = s.items.map((it, i) => ({ it, i })).filter(({ i }) => i > idx);
  const earlier = s.items.map((it, i) => ({ it, i })).filter(({ i }) => i < idx);

  return (
    <div className="pb-6">
      {/* Header */}
      <header className="pt-safe sticky top-0 z-30 -mx-4 bg-bg/95">
        <div className="flex min-h-16 items-center gap-2 px-4">
          <Link href="/" aria-label={tr`Back to Today (workout stays open)`} className="-ml-1 grid size-11 place-items-center rounded-full bg-surface-2 text-muted active:bg-line">
            <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </Link>
          <div className="min-w-0 flex-1 text-center">
            <p className="truncate text-base font-bold tracking-[-0.01em]">{s.session.name}</p>
            <div className="flex items-center justify-center gap-2 text-xs text-dim">
              {s.session.is_deload && <span className="font-bold uppercase tracking-[0.08em] text-accent">{tr`Deload`}</span>}
              {s.items.length > 0 && (
                <span className="num">
                  {tr`Exercise ${idx + 1} of ${s.items.length}`}
                </span>
              )}
              <SyncBadge inline />
            </div>
          </div>
          <button type="button" onClick={() => setSheet("finish")} className="min-h-11 px-1 text-sm font-bold text-accent active:opacity-70">
            {tr`Finish`}
          </button>
        </div>
        {/* Progress hairline */}
        <div className="h-0.5 bg-line" aria-hidden>
          <i className="block h-0.5 bg-accent transition-[width]" style={{ width: `${totalSets ? Math.round((doneSets / totalSets) * 100) : 0}%` }} />
        </div>
        <WorkoutMessage sessionId={s.session.id} />
      </header>

      {trainerNote && (
        <p role="status" className="-mx-4 border-b border-accent/30 bg-accent/10 px-4 py-2.5 text-[13px] font-semibold text-ink">
          {trainerNote}
        </p>
      )}

      {planNote !== null && (
        <p role="status" className="-mx-4 border-b border-accent/30 bg-accent/10 px-4 py-2.5 text-[13px] font-semibold text-ink">
          {planNote ? tr`Updated from your plan: ${planNote}` : tr`Updated from your plan`}
        </p>
      )}

      {/* Live stats */}
      <div className="-mx-4 grid grid-cols-3 border-b border-line">
        <Stat label={tr`Sets`} value={String(doneSets)} of={String(totalSets)} />
        {live.volume === 0 && live.cardioSec > 0 ? (
          <Stat label={tr`Cardio min`} value={String(Math.round(live.cardioSec / 60))} />
        ) : (
          <Stat label={tr`Volume ${units}`} value={Math.round(toDisplay(live.volume, units)).toLocaleString()} />
        )}
        <Stat label={tr`Exercises`} value={String(live.exercises)} of={String(s.items.length)} />
      </div>

      {!item ? (
        <div className="mt-6">
          <EmptyState title={tr`No exercises yet`} body={tr`Add exercises as you go.`} action={<Button variant="primary" onClick={() => setSheet("add")}>{tr`Add exercise`}</Button>} />
        </div>
      ) : (
        <ExerciseCard
          key={item.se.id}
          it={item}
          units={units}
          onSet={(st, patch) => commitSet(item.se.id, st.id, patch)}
          onToggle={(st) => toggleComplete(item, st)}
          onAddSet={() => addSet(item)}
          onRemoveSet={(st) => removeSet(item, st)}
          warmup={profile?.show_warmups === false ? null : warmupFor(s.items, idx)}
          onAddWarmups={(ws) => addWarmups(item, ws)}
          onItem={(patch) => updateItem(item.se.id, patch)}
          onMenu={() => setSheet("menu")}
          onReplace={() => setSheet("swap")}
          onSwitchBack={canSwitchBack(s, item) ? () => undoReplace(item) : undefined}
          coaching={coachingFor({
            plannedCue: coaching?.cues[item.exercise.id],
            media: coaching?.media[item.exercise.id],
            exerciseVideoUrl: (item.exercise as WithVideo).video_url,
          })}
          onToggleFatigue={() => toggleFatigue(item)}
        />
      )}

      {/* Bottom actions */}
      <div className="mt-5 grid grid-cols-2 gap-2">
        <Button onClick={() => goTo(idx - 1)} disabled={idx === 0}>
          {tr`Previous`}
        </Button>
        {idx < s.items.length - 1 ? (
          <Button variant="primary" onClick={() => goTo(idx + 1)}>
            {tr`Next exercise`}
          </Button>
        ) : (
          <Button variant="primary" onClick={() => setSheet("finish")}>
            {tr`Finish workout`}
          </Button>
        )}
      </div>

      {/* Exercise list: jump to any exercise */}
      {s.items.length > 1 && (
        <nav aria-label={tr`Exercises`} className="mt-7">
          {later.length > 0 && <ExerciseList title={tr`Up next`} rows={later} units={units} onGo={goTo} />}
          {earlier.length > 0 && <ExerciseList title={tr`Earlier`} rows={earlier} units={units} onGo={goTo} className={later.length ? "mt-6" : ""} />}
        </nav>
      )}

      <button type="button" onClick={() => setSheet("add")} className="mt-2 flex min-h-12 w-full items-center justify-center gap-1.5 border-b border-line text-sm font-semibold text-muted active:text-ink">
        <PlusIcon />
        {tr`Add exercise`}
      </button>

      <Sheet open={sheet === "add"} onClose={() => setSheet(null)} title={tr`Add exercise`}>
        <ExercisePicker exercises={exercises} onPick={addExercise} excludeIds={s.items.map((i) => i.exercise.id)} />
      </Sheet>

      <Sheet open={sheet === "swap" && !!item} onClose={() => setSheet(null)} title={item ? tr`Replace ${trExercise(item.exercise.name)}` : ""}>
        {item && (
          <>
            <p className="mb-3 text-sm text-muted">
              {tr`Just for this workout. Your plan stays the same.`}
              {item.sets.some((x) => x.is_completed && x.set_type !== "warmup") && <> {tr`The sets you've done stay, and the new exercise gets the ones you have left.`}</>}
            </p>
            <ExercisePicker exercises={exercises.filter((e) => !s.items.some((i) => i.exercise.id === e.id))} like={item.exercise} onPick={(ex) => void replaceExercise(item, ex)} />
          </>
        )}
      </Sheet>

      <Sheet open={sheet === "menu"} onClose={() => setSheet(null)} title={trExercise(item?.exercise.name) ?? tr`Exercise`}>
        {item && (
          <div className="flex flex-col gap-2">
            <Button onClick={() => setSheet("swap")}>
              <IconSwap className="size-4" />
              {tr`Replace for this workout`}
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={() => (move(-1), setSheet(null))} disabled={idx === 0}>
                {tr`Move earlier`}
              </Button>
              <Button onClick={() => (move(1), setSheet(null))} disabled={idx >= s.items.length - 1}>
                {tr`Move later`}
              </Button>
            </div>
            <Button
              onClick={() => {
                updateItem(item.se.id, { status: item.se.status === "skipped" ? "pending" : "skipped" });
                setSheet(null);
                if (item.se.status !== "skipped" && idx < s.items.length - 1) goTo(idx + 1);
              }}
            >
              {item.se.status === "skipped" ? tr`Unskip exercise` : tr`Skip exercise`}
            </Button>
            {!item.sets.some((x) => x.completed_at) && <ConfirmButton label={tr`Remove from this workout`} onConfirm={removeExercise} />}
          </div>
        )}
      </Sheet>

      <Sheet open={sheet === "finish"} onClose={() => setSheet(null)} title={tr`Finish workout?`}>
        <FinishPreview s={s} units={units} />
        <div className="mt-5 flex flex-col gap-2">
          <Button variant="primary" size="lg" onClick={doFinish} disabled={saving}>
            {saving ? tr`Saving…` : tr`Finish & save`}
          </Button>
          <Button onClick={() => setSheet(null)} disabled={saving}>{tr`Keep training`}</Button>
          <ConfirmButton
            label={tr`Discard workout`}
            confirmLabel={tr`Tap again to discard`}
            onConfirm={async () => {
              sRef.current = null; // a trainer's edit still loading must not bring it back
              await discardSession(user.id, structuredClone(s));
              router.push("/");
            }}
          />
        </div>
      </Sheet>
    </div>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function CheckIcon({ bold }: { bold?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={bold ? 2.6 : 2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function Stat({ label, value, of }: { label: string; value: string; of?: string }) {
  return (
    <div className="min-w-0 px-4 py-3 [&+&]:border-l [&+&]:border-line">
      <p className="num truncate text-lg font-bold tracking-[-0.02em]">
        {value}
        {of !== undefined && <span className="font-semibold text-dim">/{of}</span>}
      </p>
      <p className="label mt-0.5 truncate text-[10.5px]">{label}</p>
    </div>
  );
}

function ExerciseList({
  title,
  rows,
  units,
  onGo,
  className,
}: {
  title: string;
  rows: { it: LocalItem; i: number }[];
  units: Units;
  onGo: (i: number) => void;
  className?: string;
}) {
  return (
    <div className={className}>
      <p className="label mb-1.5">{title}</p>
      <ul>
        {rows.map(({ it, i }) => {
          const done = it.sets.filter((x) => x.is_completed).length;
          const cardio = isCardio(it.exercise);
          const scheme = cardio ? (it.sets[0] ? { w: "", rest: fmtCardio(it.sets[0], it.exercise.cardio_metrics) } : null) : fmtScheme(it.sets, units, it.exercise.reps_only);
          const skipped = it.se.status === "skipped";
          return (
            <li key={it.se.id} className="border-b border-line">
              <button type="button" onClick={() => onGo(i)} className="flex min-h-[52px] w-full items-center gap-3.5 text-left active:bg-surface">
                <span
                  className={cx(
                    "num grid size-[26px] shrink-0 place-items-center rounded-full text-[11.5px] font-bold",
                    done > 0 ? "bg-surface-2 text-accent" : "border border-line text-dim",
                  )}
                >
                  {i + 1}
                </span>
                <span className={cx("min-w-0 flex-1 truncate text-[15px] font-medium", skipped && "text-dim line-through decoration-ink/20")}>{trExercise(it.exercise.name)}</span>
                {done > 0 ? (
                  <span className="num shrink-0 text-[12.5px] text-dim">
                    {cardio ? (
                      <b className="font-semibold text-muted">{tr`Done`}</b>
                    ) : (
                      <>
                        {trx`${<b className="font-semibold text-muted">{done}</b>}/${it.sets.length} sets`}
                      </>
                    )}
                  </span>
                ) : (
                  scheme && (
                    <span className="num shrink-0 text-[12.5px] text-dim">
                      {scheme.w && <b className="font-semibold text-muted">{scheme.w}</b>}
                      {scheme.rest}
                    </span>
                  )
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Warm-up suggestion for the exercise at idx, or null when it doesn't need one / is already under way. */
function warmupFor(items: LocalItem[], idx: number): WarmupPlan | null {
  const it = items[idx];
  if (!it) return null;
  if (it.sets.some((x) => x.set_type === "warmup" || (x.set_type === "working" && x.is_completed))) return null;
  const first = it.sets.find((x) => x.set_type === "working");
  const muscles = new Set(it.exercise.muscle_groups.map((g) => g.toLowerCase()));
  const alreadyWarm = items.some(
    (o, i) => i !== idx && o.sets.some((x) => x.is_completed && x.set_type !== "warmup") && !o.exercise.cardio_metrics && o.exercise.muscle_groups.some((g) => muscles.has(g.toLowerCase())),
  );
  const last = it.history[0];
  return warmupPlan({
    exercise: it.exercise,
    workingKg: first?.weight_kg ?? 0,
    increment: it.se.increment_kg,
    lastWarmupCount: last ? last.sets.filter((x) => x.is_completed && x.set_type === "warmup").length : null,
    alreadyWarm,
  });
}

function ExerciseCard({
  it,
  units,
  onSet,
  onToggle,
  onAddSet,
  onRemoveSet,
  warmup,
  onAddWarmups,
  onItem,
  onMenu,
  onReplace,
  onSwitchBack,
  coaching,
  onToggleFatigue,
}: {
  coaching: Coaching;
  onToggleFatigue: () => void;
  warmup: WarmupPlan | null;
  onAddWarmups: (ws: WarmupSet[]) => void;
  it: LocalItem;
  units: Units;
  onSet: (st: SetRow, patch: Partial<SetRow>) => void;
  onToggle: (st: SetRow) => void;
  onAddSet: () => void;
  onRemoveSet: (st: SetRow) => void;
  onItem: (patch: Partial<LocalItem["se"]>) => void;
  onMenu: () => void;
  onReplace: () => void;
  /** Missing when the original exercise can't come back. */
  onSwitchBack?: () => void;
}) {
  const [why, setWhy] = useState(false);
  const [showNotes, setShowNotes] = useState(Boolean(it.se.notes));
  // Plate calculator: barbell lifts only. null = closed, otherwise the weight it opens on.
  const [plateKg, setPlateKg] = useState<number | null>(null);
  const cardio = it.exercise.cardio_metrics ?? null;
  const rec = it.se.recommendation_snapshot;
  const prev = it.history[0];
  const prevSets = prev ? prev.sets.filter((x) => x.is_completed) : [];
  // Compact "what I did last time": working sets only, e.g. "55 kg × 11, 11, 10".
  const lastWorking = prevSets.filter((x) => x.set_type === "working");
  const lastLine = lastWorking.length
    ? it.exercise.reps_only || lastWorking.every((x) => x.weight_kg === lastWorking[0].weight_kg)
      ? `${it.exercise.reps_only ? "" : fmtWeight(lastWorking[0].weight_kg, units) + " × "}${lastWorking.map((x) => x.reps).join(", ")}${it.exercise.reps_only ? tr` reps` : ""}`
      : lastWorking.map((x) => fmtSet(x.weight_kg, x.reps, units)).join(", ")
    : null;
  // Name the focus once it matters: on strength days, and when this lift is also trained the other way.
  const focus = focusOf(it.se);
  const showFocus = !cardio && (focus === "strength" || !!it.otherHistory?.length);
  const step = displayStep(it.se.increment_kg, units);
  const repsOnly = it.exercise.reps_only;
  const target = rec ? fmtScheme(rec.targets, units, repsOnly) : null;
  const activeIdx = it.sets.findIndex((x) => !x.is_completed);
  const barbell = it.exercise.equipment === "barbell" && !repsOnly && !cardio;
  const openPlates = (kg: number) => barbell && setPlateKg(kg);
  const cols = repsOnly ? "grid-cols-[30px_52px_1fr_44px]" : "grid-cols-[30px_52px_1fr_1fr_44px]";

  return (
    <section aria-label={trExercise(it.exercise.name)} className="mt-5">
      {barbell && plateKg != null && <PlateSheet kg={plateKg} onClose={() => setPlateKg(null)} />}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className={cx("text-[22px] font-bold leading-[1.15] tracking-[-0.025em]", it.se.status === "skipped" && "text-dim line-through")}>{trExercise(it.exercise.name)}</h2>
          {it.replaced && (
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-dim">
              <span>{tr`Instead of ${trExercise(it.replaced.exercise.name)}, just today`}</span>
              {onSwitchBack && (
                <button type="button" onClick={onSwitchBack} className="-my-2 min-h-11 font-semibold text-accent active:opacity-70">
                  {tr`Switch back`}
                </button>
              )}
            </p>
          )}
          <CoachLine cue={coaching.cue} video={coaching.video} title={trExercise(it.exercise.name)} />
        </div>
        <button onClick={onReplace} aria-label={tr`Replace ${trExercise(it.exercise.name)}`} className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-dim active:bg-surface-2">
          <IconSwap className="size-5" />
        </button>
        <button onClick={onMenu} aria-label={tr`Exercise options`} className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-dim active:bg-surface-2">
          <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
            <circle cx="5" cy="12" r="1.6" />
            <circle cx="12" cy="12" r="1.6" />
            <circle cx="19" cy="12" r="1.6" />
          </svg>
        </button>
      </div>

      {cardio ? (
        <CardioHeader it={it} metrics={cardio} />
      ) : (
      <>
      {showFocus && <p className={cx("mt-2 text-[11px] font-bold uppercase tracking-[0.12em]", focus === "strength" ? "text-accent" : "text-muted")}>{focusLabel(focus)}</p>}
      {/* Target, with everything else tucked behind the status button. */}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {target ? (
          barbell && target.w && rec!.targets[0].weight_kg >= 20 ? (
            <button
              type="button"
              onClick={() => openPlates(rec!.targets[0].weight_kg)}
              aria-label={tr`Target ${target.w}${target.rest}. Show plates.`}
              className="num rounded-md bg-accent/15 px-2 py-1 text-[13px] font-semibold text-[#ff8a80] underline decoration-dotted underline-offset-4 active:bg-accent/25"
            >
              {tr`Target ${target.w}${target.rest}`}
            </button>
          ) : (
            <span className="num rounded-md bg-accent/15 px-2 py-1 text-[13px] font-semibold text-[#ff8a80]">
              {tr`Target ${target.w}${target.rest}`}
            </span>
          )
        ) : (
          !prev && <span className="text-[13px] text-dim">{tr`First time: pick a weight you can do for ${it.se.min_reps}+ reps`}</span>
        )}
        <button
          onClick={() => setWhy((w) => !w)}
          aria-expanded={why}
          className={cx("-my-1 inline-flex min-h-9 items-center gap-1 rounded-md px-1.5 text-[13px] font-semibold", rec?.state === "reduce" ? "text-warn" : "text-muted")}
        >
          {rec ? rec.title : tr`Details`}
          <svg viewBox="0 0 24 24" className={cx("size-3.5 transition", why && "rotate-180")} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </div>
      {lastLine && (
        <p className="num mt-1.5 text-[13px] text-dim">
          {showFocus && focus === "strength"
            ? trx`Last strength day ${<span className="font-semibold text-muted">{lastLine}</span>} · ${relativeDays(prev!.date)}`
            : showFocus
              ? trx`Last hypertrophy day ${<span className="font-semibold text-muted">{lastLine}</span>} · ${relativeDays(prev!.date)}`
              : trx`Last ${<span className="font-semibold text-muted">{lastLine}</span>} · ${relativeDays(prev!.date)}`}
          {prev?.fatigue_pct ? tr` · pre-fatigued` : null}
        </p>
      )}
      {rec?.fatigue && rec.fatigue.pct > 0 && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-accent">{tr`Out of order`}</p>
            <p className="mt-0.5 text-[13px] leading-snug text-muted">
              {rec.fatigue.off
                ? tr`Pre-fatigued after ${rec.fatigue.after.map(trExercise).join(tr` and `) || tr`other work`}. Using your fresh targets.`
                : fatigueLine(rec.fatigue)}
            </p>
            {!rec.fatigue.off && <p className="mt-0.5 text-[12px] leading-snug text-dim">{tr`Hit this and it counts as a full session. Next time is judged as if you were fresh, so beat it and you still progress.`}</p>}
          </div>
          {!it.sets.some((x) => x.is_completed && x.set_type === "working") && (
            <button type="button" onClick={onToggleFatigue} className="shrink-0 rounded-lg bg-surface-2 px-3 py-2 text-[13px] font-semibold text-ink active:bg-line">
              {rec.fatigue.off ? tr`Adjust` : tr`Use fresh`}
            </button>
          )}
        </div>
      )}
      {warmup && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-warn">{tr`Warm-up`}</p>
            {warmup.sets.length > 0 && (
              barbell ? (
                <p className="num mt-0.5 flex flex-wrap items-center gap-x-1 text-[14px] font-semibold text-ink">
                  {warmup.sets.map((w, i) => (
                    <span key={i} className="inline-flex items-center gap-1">
                      {i > 0 && <span className="text-dim" aria-hidden>·</span>}
                      <button type="button" onClick={() => openPlates(w.weight_kg)} aria-label={tr`${w.weight_kg} kg for ${w.reps}. Show plates.`} className="-mx-0.5 rounded px-0.5 underline decoration-dotted underline-offset-4 active:bg-surface-2">
                        {fmtNumber(toDisplay(w.weight_kg, units))}×{w.reps}
                      </button>
                    </span>
                  ))}
                  <span className="text-[12px] font-medium text-dim">{units}</span>
                </p>
              ) : (
                <p className="num mt-0.5 text-[14px] font-semibold text-ink">{warmup.sets.map((w) => `${fmtNumber(toDisplay(w.weight_kg, units))}×${w.reps}`).join("  ·  ")} <span className="text-[12px] font-medium text-dim">{units}</span></p>
              )
            )}
            <p className="mt-0.5 text-[12px] leading-snug text-dim">{warmup.note}</p>
          </div>
          {warmup.sets.length > 0 && (
            <button type="button" onClick={() => onAddWarmups(warmup.sets)} className="shrink-0 rounded-lg bg-surface-2 px-3 py-2 text-[13px] font-semibold text-ink active:bg-line">
              {tr`Add`}
            </button>
          )}
        </div>
      )}
      {why && (
        <div className="mt-2 flex flex-col gap-1 border-l-2 border-line pl-3 text-[13px] text-dim">
          {rec && (
            <p className="text-muted">
              {rec.message} {rec.reason}
            </p>
          )}
          <p>
              <span className="num">
                {it.se.progression_mode === "manual" ? tr`${it.se.target_sets} sets` : `${it.se.target_sets} × ${it.se.min_reps === it.se.max_reps ? it.se.min_reps : `${it.se.min_reps}–${it.se.max_reps}`}`}
              </span>
              {repsOnly ? (
                tr` · bodyweight, reps only`
              ) : (
                <>
                  {trx` · +${<span className="num">{fmtWeight(it.se.increment_kg, units)}</span>} steps`}
                  {it.exercise.is_bodyweight && tr` · weight = added load (negative = assistance)`}
                </>
              )}
            </p>
          </div>
      )}
      </>
      )}

      {cardio ? (
        <CardioBouts it={it} metrics={cardio} onSet={onSet} onToggle={onToggle} />
      ) : (
      <div className="mt-4">
        <div className={cx("grid gap-2 border-b border-line pb-2 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-dim", cols)}>
          <span>{tr`Set`}</span>
          <span>{tr`Prev`}</span>
          {!repsOnly &&
            (barbell ? (
              // Plate calculator lives right above the weights it explains.
              <button
                type="button"
                onClick={() => openPlates((it.sets[activeIdx] ?? it.sets[it.sets.length - 1])?.weight_kg || rec?.targets[0]?.weight_kg || 20)}
                aria-label={tr`Plate calculator`}
                className="-my-2 mx-auto inline-flex items-center gap-1 rounded-md px-2 py-2 uppercase tracking-[0.1em] text-[#ff8a80] active:bg-surface-2"
              >
                <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                  <path d="M2 12h20" />
                  <rect x="5" y="6" width="3" height="12" rx="1" />
                  <rect x="16" y="6" width="3" height="12" rx="1" />
                </svg>
                {tr`Plates`}
              </button>
            ) : (
              <span className="text-center">{units}</span>
            ))}
          <span className="text-center">{tr`Reps`}</span>
          <span />
        </div>
        <ol>
          {it.sets.map((st, i) => {
            const type = SET_TYPES.find((t) => t.value === st.set_type) ?? SET_TYPES[0]; // old drop/partial/failure sets show as normal
            // Compare like with like: the Nth working set against last time's Nth working set.
            const nth = it.sets.slice(0, i).filter((x) => x.set_type === st.set_type).length;
            const p = prevSets.filter((x) => x.set_type === st.set_type)[nth];
            const isActive = i === activeIdx;
            return (
              <li key={st.id} className={cx("grid min-h-[62px] items-center gap-2 border-b border-line py-2", cols)}>
                <button
                  className={cx(
                    "num -ml-1 flex min-h-11 flex-col items-start justify-center px-1 text-sm font-bold",
                    st.is_completed ? "text-accent" : isActive ? "text-ink" : "text-muted",
                  )}
                  onClick={() => {
                    const n = SET_TYPES[(SET_TYPES.findIndex((t) => t.value === st.set_type) + 1) % SET_TYPES.length];
                    onSet(st, { set_type: n.value });
                  }}
                  aria-label={tr`Set ${i + 1} type: ${type.label}. Tap to change.`}
                >
                  {i + 1}
                  {type.short && <span className="text-[10px] font-bold leading-none text-warn">{type.short}</span>}
                </button>
                <div className="flex min-w-0 flex-col items-start">
                  <span className="num truncate text-[12.5px] text-dim">{p ? (repsOnly ? `${p.reps}` : `${p.weight_kg === 0 ? tr`BW` : fmtNumber(toDisplay(p.weight_kg, units))} × ${p.reps}`) : "–"}</span>
                  {!st.is_completed && (
                    <button onClick={() => onRemoveSet(st)} aria-label={tr`Remove set ${i + 1}`} className="-ml-1 min-h-6 px-1 text-[11px] font-medium text-dim active:text-ink">
                      {tr`Remove`}
                    </button>
                  )}
                </div>
                {!repsOnly && (
                  <Stepper
                    variant="cell"
                    active={isActive}
                    label={tr`Set ${i + 1} weight (${units})`}
                    value={toDisplay(st.weight_kg, units)}
                    step={step}
                    min={-500}
                    max={units === "kg" ? 1000 : 2200}
                    suffix={units}
                    done={st.is_completed}
                    onChange={(v) => onSet(st, { weight_kg: fromDisplay(v, units) })}
                  />
                )}
                <Stepper
                  variant="cell"
                  active={isActive && repsOnly}
                  label={tr`Set ${i + 1} reps`}
                  value={st.reps}
                  step={1}
                  min={0}
                  max={200}
                  decimals={0}
                  suffix={tr`reps`}
                  done={st.is_completed}
                  onChange={(v) => onSet(st, { reps: v })}
                />
                <button
                  onClick={() => onToggle(st)}
                  aria-pressed={st.is_completed}
                  aria-label={st.is_completed ? tr`Set ${i + 1} done. Tap to undo.` : tr`Complete set ${i + 1}`}
                  disabled={!st.is_completed && st.reps <= 0}
                  className={cx(
                    "grid size-11 place-items-center rounded-[10px] transition active:scale-95 disabled:opacity-30",
                    st.is_completed ? "bg-accent text-accent-ink" : "border-[1.5px] border-ink/15 text-dim",
                  )}
                >
                  <CheckIcon bold={st.is_completed} />
                </button>
              </li>
            );
          })}
        </ol>
        <button type="button" onClick={onAddSet} className="flex min-h-12 w-full items-center justify-center gap-1.5 border-b border-line text-sm font-semibold text-muted active:text-ink">
          <PlusIcon />
          {tr`Add set`}
        </button>
      </div>
      )}

      {/* Optional flags & notes, kept unobtrusive */}
      <div className="mt-4 flex flex-wrap gap-2">
        <Toggle on={it.se.felt_hard} onClick={() => onItem({ felt_hard: !it.se.felt_hard })} label={tr`Felt unusually hard`} />
        {!cardio && <Toggle on={it.se.hold_load} onClick={() => onItem({ hold_load: !it.se.hold_load })} label={tr`Hold weight next time`} />}
        <Toggle on={showNotes} onClick={() => setShowNotes((v) => !v)} label={it.se.notes ? tr`Edit note` : tr`Add note`} />
      </div>
      {showNotes && (
        <div className="mt-3">
          <NoteField value={it.se.notes ?? ""} onSave={(v) => onItem({ notes: v || null })} />
        </div>
      )}
    </section>
  );
}

function Toggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={cx("min-h-11 rounded-full border px-3.5 text-[13px] font-medium transition-colors", on ? "border-ink/30 bg-surface-2 text-ink" : "border-line text-dim active:text-ink")}
    >
      {label}
    </button>
  );
}

function NoteField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <textarea
      className={cx(inputCls, "min-h-20 py-3")}
      placeholder={tr`Form, pain, machine setting…`}
      value={v}
      maxLength={1000}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onSave(v.trim())}
      aria-label={tr`Exercise note`}
    />
  );
}

function totals(s: LocalSession) {
  let sets = 0;
  let volume = 0;
  let exercises = 0;
  let cardioSec = 0;
  for (const it of s.items) {
    const done = it.sets.filter((x) => x.is_completed);
    if (done.length) exercises++;
    sets += done.filter((x) => x.set_type !== "warmup").length;
    if (isCardio(it.exercise)) {
      cardioSec += done.reduce((a, x) => a + (x.duration_sec ?? 0), 0);
      continue; // cardio never counts toward lifting volume
    }
    volume += done.filter((x) => x.set_type === "working").reduce((a, x) => a + Math.max(0, x.weight_kg) * x.reps, 0);
  }
  return { sets, volume, exercises, cardioSec };
}

function StatRow({ s, units }: { s: LocalSession; units: Units }) {
  const t = totals(s);
  return (
    <div className="grid grid-cols-3 border-y border-line">
      <Mini label={tr`Exercises`} value={String(t.exercises)} />
      <Mini label={tr`Sets`} value={String(t.sets)} />
      {t.volume === 0 && t.cardioSec > 0 ? <Mini label={tr`Cardio`} value={`${Math.round(t.cardioSec / 60)} min`} /> : <Mini label={tr`Volume`} value={fmtVolume(t.volume, units)} />}
    </div>
  );
}

function FinishPreview({ s, units }: { s: LocalSession; units: Units }) {
  const t = totals(s);
  const unfinished = s.items.filter((it) => it.se.status !== "skipped" && it.sets.every((x) => !x.is_completed)).length;
  return (
    <div className="flex flex-col gap-3">
      <StatRow s={s} units={units} />
      {unfinished > 0 && <p className="text-sm text-warn">{unfinished > 1 ? tr`${unfinished} exercises have no completed sets and will be marked skipped.` : tr`${unfinished} exercise has no completed sets and will be marked skipped.`}</p>}
      {t.sets === 0 && <p className="text-sm text-muted">{tr`You haven't completed any sets yet.`}</p>}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 py-3 pr-3 [&+&]:border-l [&+&]:border-line [&+&]:pl-4">
      <p className="num truncate text-lg font-bold tracking-[-0.02em]">{value}</p>
      <p className="label mt-0.5 truncate text-[10.5px]">{label}</p>
    </div>
  );
}

function Summary({ s, units, prs, onDone }: { s: LocalSession; units: Units; prs: Record<string, PR[]>; onDone: () => void }) {
  const prCount = Object.values(prs).reduce((a, l) => a + l.length, 0);
  return (
    <div className="pt-safe flex flex-col gap-6 py-6">
      <div>
        <p className="label">{s.session.status === "completed" ? tr`Workout complete` : tr`Workout`}</p>
        <h1 className="mt-1 text-[34px] font-extrabold leading-tight tracking-[-0.035em]">{s.session.name}</h1>
      </div>
      <StatRow s={s} units={units} />
      {prCount > 0 && (
        <div className="rounded-xl bg-accent/10 p-4">
          <p className="num font-bold text-[#ff8a80]">
            {prCount > 1 ? tr`${prCount} personal records` : tr`${prCount} personal record`}
          </p>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {s.items.flatMap((it) =>
              (prs[it.se.id] ?? []).map((p, i) => (
                <li key={it.se.id + i} className="num text-muted">
                  <span className="font-semibold text-ink">{trExercise(it.exercise.name)}</span>: {p.label}, {fmtSet(p.weight_kg, p.reps, units)}
                  {p.kind === "e1rm" && <span className="text-dim">{tr` (est. ${fmtWeight(p.value, units)})`}</span>}
                </li>
              )),
            )}
          </ul>
        </div>
      )}
      <div>
        <p className="label mb-1.5">{tr`Exercises`}</p>
        <ul>
          {s.items.map((it) => {
            const done = it.sets.filter((x) => x.is_completed);
            return (
              <li key={it.se.id} className="border-b border-line py-3">
                <p className="text-[15px] font-medium">{trExercise(it.exercise.name)}</p>
                {done.length ? (
                  <p className="num mt-0.5 text-[13px] text-muted">
                    {isCardio(it.exercise) ? fmtCardio(cardioTotal(done), it.exercise.cardio_metrics) : done.map((x) => fmtSet(x.weight_kg, x.reps, units)).join(", ")}
                  </p>
                ) : (
                  <p className="mt-0.5 text-[13px] text-dim">{tr`Skipped`}</p>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <div className="flex flex-col gap-2">
        <Button variant="primary" size="lg" onClick={onDone}>
          {tr`Done`}
        </Button>
        <LinkButton href={`/history/session?id=${s.session.id}`}>{tr`View in history`}</LinkButton>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cardio
// ---------------------------------------------------------------------------
type MetricField = "distance_km" | "speed_kmh" | "incline_pct" | "level";
const METRIC: Record<CardioMetric, { field: MetricField; head: string; step: number; decimals: number; min: number; max: number; label: string }> = {
  distance: { field: "distance_km", head: "km", step: 0.1, decimals: 2, min: 0, max: 300, label: tr`distance (km)` },
  speed: { field: "speed_kmh", head: "km/h", step: 0.1, decimals: 1, min: 0, max: 40, label: tr`speed (km/h)` },
  incline: { field: "incline_pct", head: tr`Incl %`, step: 0.5, decimals: 1, min: -10, max: 40, label: tr`incline (%)` },
  level: { field: "level", head: tr`Level`, step: 1, decimals: 0, min: 0, max: 50, label: tr`level` },
};

/** Several bouts as one line: minutes and distance add up, machine settings come from the first bout. */
function cardioTotal<T extends CardioFields>(bouts: T[]): T {
  const first = bouts[0];
  const dist = bouts.some((b) => b.distance_km != null) ? bouts.reduce((a, b) => a + (b.distance_km ?? 0), 0) : null;
  return { ...first, duration_sec: bouts.reduce((a, b) => a + (b.duration_sec ?? 0), 0), distance_km: dist };
}

function CardioHeader({ it, metrics }: { it: LocalItem; metrics: CardioMetric[] }) {
  const prev = it.history.find((h) => h.sets.some((x) => x.is_completed && x.duration_sec));
  const bouts = prev?.sets.filter((x) => x.is_completed && x.duration_sec) ?? [];
  return bouts.length ? (
    <p className="num mt-2.5 text-[13px] text-dim">
      {trx`Last ${<span className="font-semibold text-muted">{fmtCardio(bouts.length > 1 ? cardioTotal(bouts) : bouts[0], metrics)}</span>} · ${relativeDays(prev!.date)}`}
    </p>
  ) : (
    <p className="mt-2.5 text-[13px] text-dim">{metrics.length ? tr`First time: log how long you went and the machine numbers.` : tr`First time: log how long you went.`}</p>
  );
}

/** Cardio is one entry per exercise: time plus the machine's numbers, tick when done. No bouts, no overload targets. */
function CardioBouts({
  it,
  metrics,
  onSet,
  onToggle,
}: {
  it: LocalItem;
  metrics: CardioMetric[];
  onSet: (st: SetRow, patch: Partial<SetRow>) => void;
  onToggle: (st: SetRow) => void;
}) {
  // One metric fits beside minutes; two or more drop to a second line so cells stay thumb-sized on a 390px phone.
  const inline = metrics.length <= 1;
  const cols = inline && metrics.length === 1 ? "grid-cols-[1fr_1fr_44px]" : "grid-cols-[1fr_44px]";

  const metricStepper = (st: SetRow, m: CardioMetric) => {
    const c = METRIC[m];
    return (
      <Stepper
        variant="cell"
        active={false}
        label={c.label}
        value={Number(st[c.field] ?? 0)}
        step={c.step}
        min={c.min}
        max={c.max}
        decimals={c.decimals}
        done={st.is_completed}
        onChange={(v) => onSet(st, { [c.field]: v })}
      />
    );
  };

  return (
    <div className="mt-4">
      <div className={cx("grid gap-2 border-b border-line pb-2 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-dim", cols)} aria-hidden>
        <span className="text-center">{tr`Min`}</span>
        {inline && metrics.map((m) => <span key={m} className="text-center">{METRIC[m].head}</span>)}
        <span />
      </div>
      <ol>
        {it.sets.map((st) => {
          const minutes = Math.round((st.duration_sec ?? 0) / 60);
          return (
            <li key={st.id} className="border-b border-line py-2">
              <div className={cx("grid min-h-[46px] items-center gap-2", cols)}>
                <Stepper
                  variant="cell"
                  active={!st.is_completed}
                  label={tr`Minutes`}
                  value={minutes}
                  step={1}
                  min={0}
                  max={600}
                  decimals={0}
                  done={st.is_completed}
                  onChange={(v) => onSet(st, { duration_sec: Math.round(v) * 60 })}
                />
                {inline && metrics.map((m) => <div key={m}>{metricStepper(st, m)}</div>)}
                <button
                  onClick={() => onToggle(st)}
                  aria-pressed={st.is_completed}
                  aria-label={st.is_completed ? tr`${trExercise(it.exercise.name)} done. Tap to undo.` : tr`Complete ${trExercise(it.exercise.name)}`}
                  disabled={!st.is_completed && !(minutes > 0)}
                  className={cx(
                    "grid size-11 place-items-center rounded-[10px] transition active:scale-95 disabled:opacity-30",
                    st.is_completed ? "bg-accent text-accent-ink" : "border-[1.5px] border-ink/15 text-dim",
                  )}
                >
                  <CheckIcon bold={st.is_completed} />
                </button>
              </div>
              {!inline && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {metrics.map((m) => (
                    <div key={m} className="min-w-0">
                      <p className="mb-1 text-center text-[10.5px] font-semibold uppercase tracking-[0.1em] text-dim" aria-hidden>
                        {METRIC[m].head}
                      </p>
                      {metricStepper(st, m)}
                    </div>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
