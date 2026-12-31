"use client";
import { tr, trText, trExercise } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ExercisePicker } from "@/components/ExercisePicker";
import { IconPlus } from "@/components/LineIcons";
import { Stepper } from "@/components/Stepper";
import { Button, ConfirmButton, cx, EmptyState, ErrorState, inputCls, LinkButton, PageHeader, PrBadge, Sheet, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { ownerId, fetchHistory, fetchSessionDetail, getExercises, getMyPRs, getSessions, type SessionDetail, viewingClient } from "@/lib/data";
import { focusLabel, focusOf } from "@/lib/focus";
import { gradeFor, RATING_TEXT, rateSessions, shownRatings, type Rating } from "@/lib/rating";
import { fmtDateLong } from "@/lib/dates";
import { sb } from "@/lib/supabase";
import { enqueue, enqueueAll, flush } from "@/lib/sync";
import type { CardioMetric, Exercise, SetRow, SetType, Units } from "@/lib/types";
import { displayStep, fmtCardio, fmtWeight, fromDisplay, toDisplay } from "@/lib/units";
import { setWorkoutScore } from "@/lib/trainer";
import { uid } from "@/lib/uid";
import { buildPastItem } from "@/lib/workout-build";
import { dropDiscarded } from "@/lib/workout";

export default function SessionDetailPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Detail />
    </Suspense>
  );
}

const TYPE_LABEL: Record<SetType, string> = { working: tr`Working`, warmup: tr`Warm-up`, drop: tr`Working`, partial: tr`Working`, failure: tr`Working` };
// martyn removed drop/partial/failure (2026-12-20): only normal and warm-up are offered now.
const TYPES: SetType[] = ["working", "warmup"];

type CardioKey = "distance_km" | "speed_kmh" | "incline_pct" | "level";
const METRIC_INPUT: Record<CardioMetric, { key: CardioKey; label: string; step: number; max: number; decimals: number; suffix: string }> = {
  distance: { key: "distance_km", label: tr`distance`, step: 0.1, max: 200, decimals: 2, suffix: "km" },
  speed: { key: "speed_kmh", label: tr`speed`, step: 0.1, max: 40, decimals: 1, suffix: "km/h" },
  incline: { key: "incline_pct", label: tr`incline`, step: 0.5, max: 40, decimals: 1, suffix: "%" },
  level: { key: "level", label: tr`level`, step: 1, max: 50, decimals: 1, suffix: tr`lvl` },
};

/** Cardio = the exercise has cardio metrics; if the exercise is unknown, infer from timed 0 × 0 bouts. */
function isCardio(ex: Exercise | undefined, sets: SetRow[]): boolean {
  if (ex) return ex.cardio_metrics != null;
  return sets.some((x) => (x.duration_sec ?? 0) > 0 && x.weight_kg === 0 && x.reps === 0);
}

/** The exercise's own row, as the database stores it. */
function exerciseRow(e: SessionDetail["exercises"][number]): Record<string, unknown> {
  const row: Record<string, unknown> = { ...e };
  delete row.sets;
  delete row.updated_at;
  return row;
}

function Detail() {
  const id = useSearchParams().get("id");
  const router = useRouter();
  const { user, profile } = useAuth();
  const units: Units = profile?.preferred_units ?? "kg";
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [exMap, setExMap] = useState<Map<string, Exercise>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notes, setNotes] = useState("");
  const [tick, setTick] = useState(0);
  const [rating, setRating] = useState<Rating | null>(null);
  /** The calculated score, and the trainer's own when they set one. */
  const [scores, setScores] = useState<{ auto: number | null; trainer: number | null } | null>(null);
  const [scoring, setScoring] = useState(false);
  // A trainer always sees a client's scores, whatever their own Workout ratings setting is.
  const showRatings = !!profile?.show_ratings || viewingClient();
  const [prIds, setPrIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!id || !user) return;
    let alive = true;
    getMyPRs()
      .then((r) => alive && setPrIds(new Set(r.data[id] ?? [])))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [id, user, tick]);

  useEffect(() => {
    if (!id || !user) return;
    let alive = true;
    setLoading(true);
    setError(null);
    Promise.all([fetchSessionDetail(id), getExercises()])
      .then(([d, ex]) => {
        if (!alive) return;
        if (showRatings) getSessions(200)
          .then((all) => {
            if (!alive) return;
            setRating(shownRatings(all.data).get(id) ?? null);
            const mine = all.data.find((x) => x.id === id);
            setScores(mine ? { auto: rateSessions(all.data).get(id)?.score ?? null, trainer: mine.trainer_score } : null);
          })
          .catch(() => {});
        setDetail(d);
        setNotes(d?.session.notes ?? "");
        setExMap(new Map(ex.data.map((e) => [e.id, e])));
      })
      .catch((e) => alive && setError(e))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [id, user, tick, showRatings]);

  if (!id) return <EmptyState title={tr`No session selected`} action={<LinkButton href="/history">{tr`Back to History`}</LinkButton>} />;
  if (loading && detail?.session.id !== id) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={() => setTick((t) => t + 1)} />;
  if (!detail || !user) return <EmptyState title={tr`Session not found`} body={tr`It may have been deleted, or it hasn't synced yet.`} action={<LinkButton href="/history">{tr`Back to History`}</LinkButton>} />;

  const s = detail.session;
  const over = s.status !== "in_progress";
  // While a client trains, their phone holds the workout: changes go through the live screen.
  const liveElsewhere = !over && viewingClient();

  /** Bump the session row so updated_at records the edit (audit-friendly). */
  const touchSession = (patch: Partial<typeof s> = {}) => {
    const row = { ...s, ...patch };
    delete (row as { updated_at?: string }).updated_at;
    void enqueue("workout_sessions", "upsert", s.id, row);
  };

  /** Keeps "Skipped" true to the sets once the workout is over. */
  const syncStatus = (e: SessionDetail["exercises"][number]) => {
    const status = e.sets.some((x) => x.is_completed) ? "done" : "skipped";
    if (!over || e.status === status) return;
    e.status = status;
    void enqueue("session_exercises", "upsert", e.id, exerciseRow(e));
  };

  const updateSet = (exId: string, setId: string, patch: Partial<SetRow>) => {
    setDetail((d) => {
      if (!d) return d;
      const next = structuredClone(d);
      const e = next.exercises.find((x) => x.id === exId);
      const st = e?.sets.find((x) => x.id === setId);
      if (!e || !st) return d;
      Object.assign(st, patch);
      if (patch.is_completed && !st.completed_at) st.completed_at = new Date().toISOString();
      void enqueue("sets", "upsert", st.id, { ...st });
      syncStatus(e);
      touchSession();
      return next;
    });
  };

  const deleteSet = (exId: string, setId: string) => {
    setDetail((d) => {
      if (!d) return d;
      const next = structuredClone(d);
      const e = next.exercises.find((x) => x.id === exId);
      if (!e) return d;
      e.sets = e.sets.filter((x) => x.id !== setId);
      void enqueue("sets", "delete", setId);
      syncStatus(e);
      touchSession();
      return next;
    });
  };

  const addSet = (exId: string) => {
    setDetail((d) => {
      if (!d) return d;
      const next = structuredClone(d);
      const e = next.exercises.find((x) => x.id === exId);
      if (!e) return d;
      const last = e.sets[e.sets.length - 1];
      const cardio = isCardio(exMap.get(e.exercise_id), e.sets);
      const ns: SetRow = cardio ? {
        id: uid(),
        session_exercise_id: e.id,
        user_id: ownerId(),
        set_number: (last?.set_number ?? 0) + 1,
        weight_kg: 0,
        reps: 0,
        set_type: "working",
        is_completed: true,
        completed_at: s.completed_at ?? new Date().toISOString(),
        notes: null,
        duration_sec: last?.duration_sec ?? 20 * 60,
        distance_km: last?.distance_km ?? null,
        speed_kmh: last?.speed_kmh ?? null,
        incline_pct: last?.incline_pct ?? null,
        level: last?.level ?? null,
      } : {
        id: uid(),
        session_exercise_id: e.id,
        user_id: ownerId(),
        set_number: (last?.set_number ?? 0) + 1,
        weight_kg: last?.weight_kg ?? 0,
        reps: last?.reps ?? e.min_reps,
        set_type: "working",
        is_completed: true,
        completed_at: s.completed_at ?? new Date().toISOString(),
        notes: null,
      };
      e.sets.push(ns);
      void enqueue("sets", "upsert", ns.id, { ...ns });
      syncStatus(e);
      touchSession();
      return next;
    });
  };

  const addExercise = async (ex: Exercise) => {
    setAdding(false);
    if (!profile || detail.exercises.some((e) => e.exercise_id === ex.id)) return;
    // Only used for the starting numbers, so it can do without.
    const hist = await fetchHistory([ex.id], s.id).catch(() => ({}) as Awaited<ReturnType<typeof fetchHistory>>);
    const sortOrder = Math.max(-1, ...detail.exercises.map((e) => e.sort_order)) + 1;
    const e = buildPastItem({ session: s, exercise: ex, profile, history: hist[ex.id] ?? [], sortOrder });
    setExMap((m) => new Map(m).set(ex.id, ex));
    setDetail((d) => (d ? { ...d, exercises: [...d.exercises, e] } : d));
    void enqueueAll([
      { table: "session_exercises", kind: "upsert", id: e.id, row: exerciseRow(e) },
      ...e.sets.map((x) => ({ table: "sets" as const, kind: "upsert" as const, id: x.id, row: { ...x } })),
    ]);
    touchSession();
  };

  const removeExercise = (e: SessionDetail["exercises"][number]) => {
    setDetail((d) => (d ? { ...d, exercises: d.exercises.filter((x) => x.id !== e.id) } : d));
    // The sets too, so none still waiting to be sent is left without its exercise.
    void enqueueAll([
      ...e.sets.map((x) => ({ table: "sets" as const, kind: "delete" as const, id: x.id })),
      { table: "session_exercises", kind: "delete", id: e.id },
    ]);
    touchSession();
  };

  const saveNotes = () => {
    const v = notes.trim().slice(0, 2000) || null;
    if (v === s.notes) return;
    setDetail((d) => (d ? { ...d, session: { ...d.session, notes: v } } : d));
    touchSession({ notes: v });
  };

  const deleteSession = async () => {
    // Send waiting edits first: afterwards there is no workout left for them to belong to.
    await flush();
    const { error: err } = await sb().from("workout_sessions").delete().eq("id", s.id);
    if (err) {
      setError(err);
      return;
    }
    // Also forget it on this phone, or Today would still offer to resume it.
    if (s.user_id === user.id) await dropDiscarded(user.id, s.id).catch(() => {});
    router.push("/history");
  };

  const cardioIds = new Set(detail.exercises.filter((e) => isCardio(exMap.get(e.exercise_id), e.sets)).map((e) => e.id));
  const allDone = detail.exercises.filter((e) => !cardioIds.has(e.id)).flatMap((e) => e.sets).filter((x) => x.is_completed);
  const volume = allDone.filter((x) => x.set_type === "working").reduce((a, x) => a + Math.max(0, x.weight_kg) * x.reps, 0);
  const cardioMin = Math.round(
    detail.exercises.filter((e) => cardioIds.has(e.id)).flatMap((e) => e.sets).filter((x) => x.is_completed).reduce((a, x) => a + (x.duration_sec ?? 0), 0) / 60,
  );
  const showScore = !!(rating && showRatings);
  const statCols = 2 + (cardioMin > 0 ? 1 : 0) + (showScore ? 1 : 0);

  return (
    <>
      <PageHeader
        title={s.name}
        subtitle={s.is_deload ? tr`Deload day · ${fmtDateLong(s.started_at)}` : fmtDateLong(s.started_at)}
        back="/history"
        action={
          liveElsewhere ? undefined : (
            <Button size="sm" variant={editing ? "primary" : "secondary"} onClick={() => setEditing((v) => !v)}>
              {editing ? tr`Done` : tr`Edit`}
            </Button>
          )
        }
      />
      {s.status === "in_progress" && (
        <section className="mb-5">
          <p className="label text-accent!">{tr`In progress`}</p>
          <p className="mt-1 text-[15px] text-muted">{tr`This workout is still in progress.`}</p>
          <LinkButton href={liveElsewhere ? `/clients/live?id=${s.user_id}` : `/workout?id=${s.id}`} variant="primary" className="mt-3 w-full">
            {liveElsewhere ? tr`Live now` : tr`Resume workout`}
          </LinkButton>
        </section>
      )}
      <div className={cx("-mx-4 grid divide-x divide-line border-y border-line", statCols === 4 ? "grid-cols-4" : statCols === 3 ? "grid-cols-3" : "grid-cols-2")}>
        <div className="min-w-0 px-4 py-3">
          <p className="num text-[22px] font-bold leading-tight tracking-[-0.03em]">{allDone.filter((x) => x.set_type !== "warmup").length}</p>
          <p className="label mt-0.5 truncate">{tr`Sets`}</p>
        </div>
        <div className="min-w-0 px-4 py-3">
          <p className="num truncate text-[22px] font-bold leading-tight tracking-[-0.03em]">
            {Math.round(toDisplay(volume, units)).toLocaleString()}
            <span className="ml-0.5 text-[13px] font-semibold text-dim">{units}</span>
          </p>
          <p className="label mt-0.5 truncate">{tr`Volume`}</p>
        </div>
        {cardioMin > 0 && (
          <div className="min-w-0 px-4 py-3">
            <p className="num truncate text-[22px] font-bold leading-tight tracking-[-0.03em]">
              {cardioMin}
              <span className="ml-0.5 text-[13px] font-semibold text-dim">min</span>
            </p>
            <p className="label mt-0.5 truncate">{tr`Cardio`}</p>
          </div>
        )}
        {rating && showRatings && (
          <div className="min-w-0 px-4 py-3">
            <p className="num leading-tight">
              <span className={cx("text-[22px] font-extrabold tracking-[-0.03em]", RATING_TEXT[rating.grade])}>{rating.score}</span>
              <span className="text-[13px] font-semibold text-dim">/100</span>
            </p>
            <p className="label mt-0.5 truncate">{rating.label}</p>
          </div>
        )}
      </div>
      {rating && showRatings && (
        <p className="mt-2 text-[12.5px] text-dim">
          {scores?.trainer == null
            ? tr`Scored strictly on hitting your targets and beating last time on each exercise.`
            : !viewingClient()
              ? tr`Your trainer set this score.`
              : scores.auto == null
                ? tr`You set this score.`
                : tr`You set this score. The automatic score is ${scores.auto}.`}
        </p>
      )}
      {viewingClient() && s.status === "completed" && scores && (
        <Button size="sm" className="mt-3 w-full" onClick={() => setScoring(true)}>
          {rating ? tr`Change score` : tr`Set a score`}
        </Button>
      )}

      <ul className="mt-2 flex flex-col">
        {detail.exercises.map((e) => {
          const ex = exMap.get(e.exercise_id);
          const cardio = cardioIds.has(e.id);
          const metrics = ex?.cardio_metrics ?? [];
          const er = showRatings && !cardio ? rating?.exercises.find((r) => r.exercise_id === e.exercise_id) : undefined;
          const rec = e.recommendation_snapshot;
          const visible = editing ? e.sets : e.sets.filter((x) => x.is_completed);
          return (
            <li key={e.id} className="border-b border-line py-5 last:border-b-0">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-[19px] font-bold leading-tight tracking-[-0.025em]">{trExercise(ex?.name) ?? tr`Exercise`}</h2>
                {e.status === "skipped" ? <span className="label shrink-0">{tr`Skipped`}</span> : prIds.has(e.exercise_id) && <PrBadge className="self-center" />}
              </div>
              {focusOf(e) === "strength" && <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.12em] text-accent">{focusLabel("strength")}</p>}
              {er && !er.skipped && (
                <p className="num mt-1 text-[12.5px] text-dim">
                  {trx`${<span className="font-bold text-ink">{er.score}</span>}/100 · ${<span className="text-muted">{er.targetHit}/{er.targetTotal}</span>} sets on target · `}
                  {er.trend === "up" ? <span className="font-semibold text-accent">{tr`beat last time`}</span> : er.trend === "same" ? tr`same as last time` : er.trend === "down" ? tr`below last time` : tr`first time`}
                </p>
              )}
              {rec && (
                <details className="mt-1 text-[13px]">
                  <summary className="min-h-11 cursor-pointer py-2 text-dim">
                    {trx`Target was: ${<span className="font-semibold text-muted">{trText(rec.title)}</span>}`}
                  </summary>
                  <p className="text-ink">{rec.message}</p>
                  <p className="mt-1 text-muted">{tr`Why: ${rec.reason}`}</p>
                </details>
              )}
              {visible.length === 0 ? (
                <p className="mt-3 text-[13px] text-dim">{cardio ? tr`Not completed.` : tr`No completed sets.`}</p>
              ) : editing ? (
                <ol className="mt-3 border-t border-line">
                  {visible.map((st, i) => (
                    <li key={st.id} className={cx("border-b border-line py-3", !st.is_completed && "opacity-70")}>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <button
                          className={cx("min-h-9 text-[11px] font-bold uppercase tracking-[0.1em]", st.is_completed ? "text-accent" : "text-dim")}
                          onClick={() => updateSet(e.id, st.id, { set_type: TYPES[(TYPES.indexOf(st.set_type) + 1) % TYPES.length] })}
                          aria-label={tr`${cardio ? tr`Cardio` : tr`Set ${i + 1}`} type ${TYPE_LABEL[st.set_type]}. Tap to change.`}
                        >
                          {cardio ? tr`Cardio` : tr`Set ${i + 1}`} · {TYPE_LABEL[st.set_type]}
                        </button>
                        <div className="flex gap-1">
                          <Button size="sm" variant={st.is_completed ? "primary" : "secondary"} onClick={() => updateSet(e.id, st.id, { is_completed: !st.is_completed })} aria-pressed={st.is_completed}>
                            {st.is_completed ? tr`Done ✓` : tr`Not done`}
                          </Button>
                          <ConfirmButton size="sm" label={tr`Delete`} confirmLabel={tr`Confirm`} onConfirm={() => deleteSet(e.id, st.id)} />
                        </div>
                      </div>
                      {cardio ? (
                        <div className={cx("grid gap-2", metrics.length ? "grid-cols-2" : "grid-cols-1")}>
                          <Stepper
                            label={tr`Minutes`}
                            value={Math.round((st.duration_sec ?? 0) / 6) / 10}
                            step={1}
                            min={0}
                            max={600}
                            decimals={1}
                            suffix="min"
                            onChange={(v) => updateSet(e.id, st.id, { duration_sec: Math.round(v * 60) })}
                          />
                          {metrics.map((m) => {
                            const f = METRIC_INPUT[m];
                            return (
                              <Stepper
                                key={m}
                                label={f.label}
                                value={st[f.key] ?? 0}
                                step={f.step}
                                min={0}
                                max={f.max}
                                decimals={f.decimals}
                                suffix={f.suffix}
                                onChange={(v) => updateSet(e.id, st.id, { [f.key]: v })}
                              />
                            );
                          })}
                        </div>
                      ) : (
                      <div className={cx("grid gap-2", ex?.reps_only ? "grid-cols-1" : "grid-cols-2")}>
                        {!ex?.reps_only && <Stepper
                          label={tr`Set ${i + 1} weight (${units})`}
                          value={toDisplay(st.weight_kg, units)}
                          step={displayStep(e.increment_kg, units)}
                          min={-500}
                          max={units === "kg" ? 1000 : 2200}
                          suffix={units}
                          onChange={(v) => updateSet(e.id, st.id, { weight_kg: fromDisplay(v, units) })}
                        />}
                        <Stepper label={tr`Set ${i + 1} reps`} value={st.reps} step={1} min={0} max={200} decimals={0} suffix={tr`reps`} onChange={(v) => updateSet(e.id, st.id, { reps: v })} />
                      </div>
                      )}
                    </li>
                  ))}
                </ol>
              ) : cardio ? (
                <ol className="num mt-3 border-t border-line">
                  {visible.map((st, i) => (
                    <li key={st.id} className="flex min-h-11 items-center gap-2 border-b border-line py-2">
                      <span className="min-w-0 text-[15px] font-semibold tracking-[-0.01em]">{fmtCardio(st, metrics)}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="mt-3">
                  <div className="grid grid-cols-[40px_1fr_72px_56px] items-center gap-2 border-b border-line pb-2 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-dim" aria-hidden>
                    <span>{tr`Set`}</span>
                    <span />
                    <span className="text-right">{units}</span>
                    <span className="text-right">{tr`Reps`}</span>
                  </div>
                  <ol className="num">
                    {visible.map((st, i) => (
                      <li key={st.id} className="grid min-h-11 grid-cols-[40px_1fr_72px_56px] items-center gap-2 border-b border-line">
                        <span className="text-sm font-bold text-muted"><span className="sr-only">{tr`Set `}</span>{i + 1}</span>
                        <span className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-warn">{st.set_type === "warmup" ? TYPE_LABEL[st.set_type] : ""}</span>
                        <span className="text-right text-[17px] font-bold tracking-[-0.02em]">{st.weight_kg === 0 ? tr`BW` : <>{fmtWeight(st.weight_kg, units, false)}<span className="sr-only"> {units} ×</span></>}</span>
                        <span className="text-right text-[17px] font-bold tracking-[-0.02em]">{st.reps}<span className="sr-only">{tr` reps`}</span></span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              {editing && !(cardio && visible.length > 0) && (
                <Button size="sm" variant="ghost" className="mt-2 w-full text-muted" onClick={() => addSet(e.id)}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  {cardio ? tr`Add time` : tr`Add set`}
                </Button>
              )}
              {editing && over && (
                <ConfirmButton size="sm" className="mt-2 w-full" label={tr`Remove from this workout`} confirmLabel={tr`Tap again to confirm`} onConfirm={() => removeExercise(e)} />
              )}
              {e.notes && <p className="mt-3 border-l-2 border-line pl-3 text-[13px] text-muted">{e.notes}</p>}
            </li>
          );
        })}
      </ul>
      {editing && over && (
        <Button className="mb-5 w-full" onClick={() => setAdding(true)}>
          <IconPlus className="size-4" />
          {tr`Add exercise`}
        </Button>
      )}

      <section className="mt-2 flex flex-col gap-2 border-t border-line pt-5">
        <label className="flex flex-col gap-2">
          <span className="label">{tr`Session notes`}</span>
          <textarea className={cx(inputCls, "min-h-20 py-3")} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} onBlur={saveNotes} placeholder={tr`How did it go?`} />
        </label>
        {editing && <ConfirmButton label={tr`Delete this session`} confirmLabel={tr`Tap again to delete permanently`} onConfirm={deleteSession} className="mt-4" />}
      </section>

      <Sheet open={scoring} onClose={() => setScoring(false)} title={tr`Workout score`}>
        {scores && (
          <ScoreForm
            sessionId={s.id}
            auto={scores.auto}
            trainer={scores.trainer}
            onSaved={() => {
              setScoring(false);
              setTick((t) => t + 1);
            }}
          />
        )}
      </Sheet>

      <Sheet open={adding} onClose={() => setAdding(false)} title={tr`Add exercise`}>
        <ExercisePicker exercises={[...exMap.values()]} onPick={(ex) => void addExercise(ex)} excludeIds={detail.exercises.map((e) => e.exercise_id)} />
      </Sheet>
    </>
  );
}

/** Trainer only: replaces the calculated score of a client's workout, or goes back to it. */
function ScoreForm({ sessionId, auto, trainer, onSaved }: { sessionId: string; auto: number | null; trainer: number | null; onSaved: () => void }) {
  const [score, setScore] = useState(trainer ?? auto ?? 70);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const save = async (v: number | null) => {
    setBusy(true);
    setError(null);
    try {
      await setWorkoutScore(sessionId, v);
      onSaved();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <Stepper label={tr`Workout score`} value={score} step={1} min={0} max={100} decimals={0} suffix={gradeFor(score).label} disabled={busy} onChange={(v) => setScore(Math.round(v))} />
      {error != null && <ErrorState error={error} />}
      <Button variant="primary" disabled={busy} onClick={() => void save(score)}>{tr`Save`}</Button>
      {trainer != null && (
        <Button variant="ghost" disabled={busy} onClick={() => void save(null)}>
          {auto == null ? tr`Remove this score` : tr`Back to the automatic score (${auto})`}
        </Button>
      )}
    </div>
  );
}
