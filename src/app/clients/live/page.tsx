"use client";
/**
 * Trainer: a client's workout while it is happening, with their targets. Weights and reps can be changed
 * on any set (done or still to come), and sets and exercises added; it all lands on the client's phone
 * within a few seconds.
 */
import { tr, trExercise, trText } from "@/lib/i18n";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ExercisePicker } from "@/components/ExercisePicker";
import { IconPlus } from "@/components/LineIcons";
import { Stepper } from "@/components/Stepper";
import { Button, ConfirmButton, cx, EmptyState, ErrorState, LinkButton, PageHeader, Sheet, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getExercises } from "@/lib/data";
import { applyEdits, carryTargets, type LiveItem, type LiveSetEdit, type LiveTarget, type QueuedEdit } from "@/lib/live-edit";
import { clientLiveWorkout, type ClientLiveWorkout, discardLiveWorkout, editLiveSets, useActiveClient } from "@/lib/trainer";
import type { Exercise, SetRow, Units } from "@/lib/types";
import { uid } from "@/lib/uid";
import { displayStep, fmtCardio, fmtScheme, fromDisplay, toDisplay } from "@/lib/units";

const POLL_MS = 3000;
/** Taps on +/- are sent together after this pause. */
const SEND_AFTER_MS = 500;
const QUIET_MS = 30_000;

export default function ClientLivePage() {
  return (
    <Suspense fallback={<Spinner />}>
      <ClientLive />
    </Suspense>
  );
}

function ClientLive() {
  const id = useSearchParams().get("id");
  const active = useActiveClient();
  const { profile } = useAuth();
  const units: Units = profile?.preferred_units ?? "kg";
  const username = active?.id === id ? active!.username : tr`Client`;
  const back = `/clients/view?id=${id}`;

  // undefined = not loaded yet, null = not training.
  const [live, setLive] = useState<ClientLiveWorkout | null | undefined>(undefined);
  const [quiet, setQuiet] = useState(false);
  /** The workout that was on screen, to open it once it is finished. */
  const [seen, setSeen] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [exercises, setExercises] = useState<Exercise[] | null>(null);

  // By set or exercise, so several changes to one set go out as one edit.
  const unsent = useRef(new Map<string, LiveSetEdit>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sending = useRef<Promise<void> | null>(null);
  // Bumped by every change here, so a poll that started before it can't put old numbers back.
  const version = useRef(0);

  const load = useCallback(async () => {
    if (!id) return;
    const v = version.current;
    try {
      const w = await clientLiveWorkout(id);
      if (v !== version.current || unsent.current.size || sending.current) return;
      if (w) applyEdits(w.snapshot.items, w.edits, id);
      setLive(w);
      if (w) setSeen(w.session_id);
      setQuiet(!!w?.synced_at && Date.now() - Date.parse(w.synced_at) > QUIET_MS);
      setLoadError(null);
    } catch (e) {
      setLoadError(e);
    }
  }, [id]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void load();
    };
    tick();
    const iv = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load]);

  const send = useCallback(
    async (sessionId: string) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      await sending.current; // keep changes in order
      const edits = [...unsent.current.values()];
      if (!edits.length) return;
      unsent.current.clear();
      sending.current = editLiveSets(sessionId, edits)
        .then(
          () => setActionError(null),
          (e) => setActionError(trText((e as Error).message)),
        )
        .finally(() => {
          sending.current = null;
          version.current++;
        });
      await sending.current;
      void load(); // shows what really got saved
    },
    [load],
  );

  // Leaving the screen right after a tap still sends it.
  const sessionId = live?.session_id;
  useEffect(() => {
    if (!sessionId) return;
    return () => {
      if (unsent.current.size) void send(sessionId);
    };
  }, [sessionId, send]);

  /** Shows changes here at once and sends them after a short pause. */
  const queue = (edits: LiveSetEdit[], waiting: QueuedEdit[] = []) => {
    if (!live || !id) return;
    for (const e of edits) {
      const k = (e.set_id ?? e.exercise_id)!;
      const queued = unsent.current.get(k);
      // A change to a set that is still waiting to be added stays part of adding it.
      unsent.current.set(k, { ...queued, ...e, weight_kg: e.weight_kg ?? queued?.weight_kg ?? null, reps: e.reps ?? queued?.reps ?? null });
    }
    version.current++;
    setLive((cur) => {
      if (!cur) return cur;
      const next = structuredClone(cur);
      applyEdits(next.snapshot.items, edits, id);
      next.edits.push(...waiting);
      return next;
    });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void send(live.session_id), SEND_AFTER_MS);
  };

  const edit = (item: LiveItem, st: SetRow, patch: { weight_kg?: number; reps?: number }) => {
    const targets = patch.weight_kg !== undefined ? [st, ...carryTargets(item.sets, st)] : [st];
    queue(targets.map((x) => ({ set_id: x.id, weight_kg: patch.weight_kg ?? null, reps: patch.reps ?? null })));
  };

  /** Starts out like the set before it, as on the client's own screen. */
  const addSet = (item: LiveItem) => {
    const last = item.sets[item.sets.length - 1] ?? item.target?.sets[0];
    queue([{ set_id: uid(), item_id: item.id, weight_kg: last?.weight_kg ?? 0, reps: Math.max(1, last?.reps ?? item.target?.min_reps ?? 8) }]);
  };

  const openPicker = () => {
    setAdding(true);
    if (!exercises)
      getExercises().then(
        (r) => setExercises(r.data),
        (e) => {
          setAdding(false);
          setActionError(trText((e as Error).message));
        },
      );
  };
  const addExercise = (ex: Exercise) => {
    setAdding(false);
    if (taken.includes(ex.id)) return;
    const e = { set_id: null, exercise_id: ex.id, weight_kg: null, reps: null };
    queue([e], [{ ...e, id: 0, exercise_name: ex.name }]);
  };

  const discard = async () => {
    if (!live) return;
    if (timer.current) clearTimeout(timer.current);
    unsent.current.clear();
    version.current++;
    try {
      await sending.current;
      await discardLiveWorkout(live.session_id);
      version.current++;
      setLive(null);
      setDiscarded(true);
    } catch (e) {
      setActionError(trText((e as Error).message));
      void load();
    }
  };

  if (live === undefined) return loadError ? <ErrorState error={loadError} onRetry={() => void load()} /> : <Spinner />;
  if (!live)
    return (
      <>
        <PageHeader title={username} back={back} />
        <EmptyState
          title={discarded ? tr`Workout discarded` : tr`Not training right now`}
          body={discarded ? tr`It won't count in their history or progress.` : tr`A finished workout is in their History.`}
          action={
            <div className="flex flex-col gap-2">
              {seen && !discarded && (
                <LinkButton href={`/history/session?id=${seen}`} variant="primary">
                  {tr`View in history`}
                </LinkButton>
              )}
              <LinkButton href={back}>{tr`Back to ${username}`}</LinkButton>
            </div>
          }
        />
      </>
    );

  const { items, current } = live.snapshot;
  // Added here, but the client's phone hasn't put them in the workout yet.
  const arriving = live.edits.filter((e) => e.exercise_id && !items.some((it) => it.exercise_id === e.exercise_id));
  const taken = [...items, ...arriving].flatMap((x) => x.exercise_id ?? []);
  const counted = items.flatMap((it) => it.sets).filter((x) => x.set_type !== "warmup");
  const done = counted.filter((x) => x.is_completed).length;

  return (
    <>
      <PageHeader title={live.name} subtitle={`${username} · ${tr`${`${done}/${counted.length}`} sets done`}`} back={back} />
      {(actionError || loadError) != null && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {actionError ?? trText((loadError as Error).message)}
        </p>
      )}
      {quiet && (
        <p role="status" className="mb-4 rounded-xl bg-warn/15 px-4 py-2.5 text-[13px] text-warn">
          {tr`Their phone hasn't checked in for a while. Your changes arrive when the workout is open on it again.`}
        </p>
      )}

      <div className="flex flex-col gap-7">
        {items.map((it, i) => (
          <ExerciseSection key={it.id} item={it} units={units} current={i === current} onEdit={(st, patch) => edit(it, st, patch)} onAddSet={() => addSet(it)} />
        ))}
        {arriving.map((e) => (
          <section key={e.exercise_id} aria-label={trExercise(e.exercise_name) ?? undefined} className="border-b border-line pb-3">
            <h2 className="text-[18px] font-bold leading-tight tracking-[-0.02em]">{trExercise(e.exercise_name)}</h2>
            <p role="status" className="mt-1 text-[13px] text-dim">{tr`Added. Sets and target show up once their phone has it.`}</p>
          </section>
        ))}
        {!items.length && !arriving.length && <p className="py-6 text-center text-sm text-muted">{tr`No exercises yet`}</p>}
        <Button onClick={openPicker}>
          <IconPlus className="size-4" />
          {tr`Add exercise`}
        </Button>
        <div className="flex flex-col gap-2">
          <ConfirmButton label={tr`Discard workout`} confirmLabel={tr`Tap again to discard`} onConfirm={() => void discard()} />
          <p className="text-xs text-dim">{tr`This removes the whole workout for ${username}, including sets already done.`}</p>
        </div>
      </div>

      <Sheet open={adding} onClose={() => setAdding(false)} title={tr`Add exercise`}>
        {exercises ? <ExercisePicker exercises={exercises} onPick={addExercise} excludeIds={taken} /> : <Spinner />}
      </Sheet>
    </>
  );
}

/** Today's target as the client sees it, then what the plan asks for: "62.5 kg × 8, 8, 8" and "3 × 8–12". */
function Target({ target, units, repsOnly }: { target: LiveTarget; units: Units; repsOnly: boolean }) {
  const today = fmtScheme(target.sets, units, repsOnly);
  const reps = target.min_reps === target.max_reps ? `${target.min_reps}` : `${target.min_reps}–${target.max_reps}`;
  const plan = target.progression_mode === "manual" ? tr`${target.target_sets} sets` : `${target.target_sets} × ${reps}`;
  return (
    <p className="num flex flex-wrap items-center gap-x-2 gap-y-1 pt-2.5 text-[13px] text-dim">
      <span className="rounded-md bg-accent/15 px-2 py-1 font-semibold text-[#ff8a80]">{today ? tr`Target ${today.w}${today.rest}` : tr`Target ${""}${plan}`}</span>
      {today && <span>{plan}</span>}
      {target.focus === "strength" && <span>{tr`Strength`}</span>}
    </p>
  );
}

function ExerciseSection({
  item,
  units,
  current,
  onEdit,
  onAddSet,
}: {
  item: LiveItem;
  units: Units;
  current: boolean;
  onEdit: (st: SetRow, patch: { weight_kg?: number; reps?: number }) => void;
  onAddSet: () => void;
}) {
  const skipped = item.status === "skipped";
  const cardio = item.cardio_metrics;
  const step = displayStep(item.increment_kg, units);
  const cols = cardio || item.reps_only ? "grid-cols-[30px_1fr_32px]" : "grid-cols-[30px_1fr_1fr_32px]";
  return (
    <section aria-label={trExercise(item.name)}>
      <div className="flex items-baseline gap-2 border-b border-line pb-2">
        <h2 className={cx("min-w-0 flex-1 text-[18px] font-bold leading-tight tracking-[-0.02em]", skipped && "text-dim line-through")}>{trExercise(item.name)}</h2>
        {skipped ? <span className="text-[12px] text-dim">{tr`Skipped`}</span> : current && <span className="text-[12px] font-semibold text-accent">{tr`On this now`}</span>}
      </div>
      {!cardio && item.target && <Target target={item.target} units={units} repsOnly={item.reps_only} />}
      {!cardio && (
        <div aria-hidden className={cx("grid gap-2 border-b border-line py-2 text-center text-[10.5px] font-semibold uppercase tracking-[0.1em] text-dim", cols)}>
          <span className="text-left">{tr`Set`}</span>
          {!item.reps_only && <span>{units}</span>}
          <span>{tr`Reps`}</span>
        </div>
      )}
      <ol>
        {item.sets.map((st, i) => (
          <li key={st.id} className={cx("grid min-h-[62px] items-center gap-2 border-b border-line py-2", cols)}>
            <span className={cx("num flex flex-col text-sm font-bold", st.is_completed ? "text-accent" : "text-muted")}>
              {i + 1}
              {st.set_type === "warmup" && <span className="text-[10px] font-bold leading-none text-warn">W</span>}
            </span>
            {cardio ? (
              <span className="num text-[15px] text-ink">{fmtCardio(st, cardio)}</span>
            ) : (
              <>
                {!item.reps_only && (
                  <Stepper
                    variant="cell"
                    label={tr`Set ${i + 1} weight (${units})`}
                    value={toDisplay(st.weight_kg, units)}
                    step={step}
                    min={-500}
                    max={units === "kg" ? 1000 : 2200}
                    onChange={(v) => onEdit(st, { weight_kg: fromDisplay(v, units) })}
                  />
                )}
                <Stepper variant="cell" label={tr`Set ${i + 1} reps`} value={st.reps} step={1} min={1} max={200} decimals={0} onChange={(v) => onEdit(st, { reps: v })} />
              </>
            )}
            <span
              role="img"
              aria-label={st.is_completed ? tr`Set ${i + 1} done` : tr`Set ${i + 1} not done yet`}
              className={cx("grid size-7 place-items-center justify-self-end rounded-full text-[13px] font-bold", st.is_completed ? "bg-accent text-accent-ink" : "border border-line")}
            >
              {st.is_completed && "✓"}
            </span>
          </li>
        ))}
      </ol>
      {!cardio && (
        <button type="button" onClick={onAddSet} className="flex min-h-12 w-full items-center justify-center gap-1.5 border-b border-line text-sm font-semibold text-muted active:text-ink">
          <IconPlus className="size-4" />
          {tr`Add set`}
        </button>
      )}
    </section>
  );
}
