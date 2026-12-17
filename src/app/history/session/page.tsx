"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Stepper } from "@/components/Stepper";
import { Button, Card, ConfirmButton, cx, EmptyState, ErrorState, inputCls, LinkButton, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { fetchSessionDetail, getExercises, getSessions, type SessionDetail } from "@/lib/data";
import { RATING_TEXT, rateSessions, type Rating } from "@/lib/rating";
import { fmtDateLong } from "@/lib/dates";
import { sb } from "@/lib/supabase";
import { enqueue } from "@/lib/sync";
import type { Exercise, SetRow, SetType, Units } from "@/lib/types";
import { displayStep, fmtSet, fmtWeight, fromDisplay, toDisplay, fmtVolume } from "@/lib/units";
import { uid } from "@/lib/uid";

export default function SessionDetailPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Detail />
    </Suspense>
  );
}

const TYPE_LABEL: Record<SetType, string> = { working: "Working", warmup: "Warm-up", drop: "Drop", partial: "Partial", failure: "Failure" };
const TYPES: SetType[] = ["working", "warmup", "drop", "partial", "failure"];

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
  const [notes, setNotes] = useState("");
  const [tick, setTick] = useState(0);
  const [rating, setRating] = useState<Rating | null>(null);

  useEffect(() => {
    if (!id || !user) return;
    let alive = true;
    setLoading(true);
    setError(null);
    Promise.all([fetchSessionDetail(id), getExercises()])
      .then(([d, ex]) => {
        if (!alive) return;
        if (profile?.show_ratings) getSessions(200)
          .then((all) => alive && setRating(rateSessions(all.data).get(id) ?? null))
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
  }, [id, user, tick, profile?.show_ratings]);

  if (!id) return <EmptyState title="No session selected" action={<LinkButton href="/history">Back to History</LinkButton>} />;
  if (loading) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={() => setTick((t) => t + 1)} />;
  if (!detail || !user) return <EmptyState title="Session not found" body="It may have been deleted, or it hasn't synced yet." action={<LinkButton href="/history">Back to History</LinkButton>} />;

  const s = detail.session;

  /** Bump the session row so updated_at records the edit (audit-friendly). */
  const touchSession = (patch: Partial<typeof s> = {}) => {
    const row = { ...s, ...patch };
    delete (row as { updated_at?: string }).updated_at;
    void enqueue("workout_sessions", "upsert", s.id, row);
  };

  const updateSet = (exId: string, setId: string, patch: Partial<SetRow>) => {
    setDetail((d) => {
      if (!d) return d;
      const next = structuredClone(d);
      const st = next.exercises.find((e) => e.id === exId)?.sets.find((x) => x.id === setId);
      if (!st) return d;
      Object.assign(st, patch);
      if (patch.is_completed && !st.completed_at) st.completed_at = new Date().toISOString();
      void enqueue("sets", "upsert", st.id, { ...st });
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
      const ns: SetRow = {
        id: uid(),
        session_exercise_id: e.id,
        user_id: user.id,
        set_number: (last?.set_number ?? 0) + 1,
        weight_kg: last?.weight_kg ?? 0,
        reps: last?.reps ?? e.min_reps,
        set_type: "working",
        is_completed: true,
        completed_at: new Date().toISOString(),
        notes: null,
      };
      e.sets.push(ns);
      void enqueue("sets", "upsert", ns.id, { ...ns });
      touchSession();
      return next;
    });
  };

  const saveNotes = () => {
    const v = notes.trim().slice(0, 2000) || null;
    if (v === s.notes) return;
    setDetail((d) => (d ? { ...d, session: { ...d.session, notes: v } } : d));
    touchSession({ notes: v });
  };

  const deleteSession = async () => {
    const { error: err } = await sb().from("workout_sessions").delete().eq("id", s.id);
    if (err) {
      setError(err);
      return;
    }
    router.push("/history");
  };

  const allDone = detail.exercises.flatMap((e) => e.sets).filter((x) => x.is_completed);
  const volume = allDone.filter((x) => x.set_type === "working").reduce((a, x) => a + Math.max(0, x.weight_kg) * x.reps, 0);

  return (
    <>
      <PageHeader
        title={s.name}
        subtitle={fmtDateLong(s.started_at)}
        back="/history"
        action={
          <Button size="sm" variant={editing ? "primary" : "secondary"} onClick={() => setEditing((v) => !v)}>
            {editing ? "Done" : "Edit"}
          </Button>
        }
      />
      {s.status === "in_progress" && (
        <Card className="mb-3 border-accent/40 bg-accent/10">
          <p className="font-semibold">This workout is still in progress.</p>
          <LinkButton href={`/workout?id=${s.id}`} variant="primary" className="mt-2 w-full">
            Resume workout
          </LinkButton>
        </Card>
      )}
      <div className="num mb-4 grid grid-cols-2 gap-2 text-center">
        <div className="rounded-2xl bg-surface-2 py-3">
          <p className="text-lg font-bold">{allDone.filter((x) => x.set_type !== "warmup").length}</p>
          <p className="text-xs text-muted">Sets</p>
        </div>
        <div className="rounded-2xl bg-surface-2 py-3">
          <p className="text-lg font-bold">{fmtVolume(volume, units)}</p>
          <p className="text-xs text-muted">Working volume</p>
        </div>
      </div>

      {rating && profile?.show_ratings && (
        <Card className="mb-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-lg font-bold">{rating.label}</p>
            <p className="text-sm text-muted">Scored strictly on hitting your targets and beating last time on each exercise.</p>
          </div>
          <p className="num shrink-0 leading-none">
            <span className={cx("text-4xl font-black tracking-tight", RATING_TEXT[rating.grade])}>{rating.score}</span>
            <span className="text-sm text-muted">/100</span>
          </p>
        </Card>
      )}

      <ul className="flex flex-col gap-3">
        {detail.exercises.map((e) => {
          const ex = exMap.get(e.exercise_id);
          const er = profile?.show_ratings ? rating?.exercises.find((r) => r.exercise_id === e.exercise_id) : undefined;
          const rec = e.recommendation_snapshot;
          const visible = editing ? e.sets : e.sets.filter((x) => x.is_completed);
          return (
            <li key={e.id}>
              <Card>
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-lg font-bold">{ex?.name ?? "Exercise"}</h2>
                  {e.status === "skipped" && <span className="text-xs font-semibold text-muted">Skipped</span>}
                </div>
                {er && !er.skipped && (
                  <p className="num mt-0.5 text-xs text-muted">
                    <span className="font-bold text-ink">{er.score}</span>/100 · {er.targetHit}/{er.targetTotal} sets on target ·{" "}
                    {er.trend === "up" ? "beat last time" : er.trend === "same" ? "same as last time" : er.trend === "down" ? "below last time" : "first time"}
                  </p>
                )}
                {rec && (
                  <details className="mt-1 text-sm">
                    <summary className="min-h-11 cursor-pointer py-2 text-muted">
                      Target was: <span className="font-semibold text-ink">{rec.title}</span>
                    </summary>
                    <p>{rec.message}</p>
                    <p className="mt-1 text-muted">Why: {rec.reason}</p>
                  </details>
                )}
                {visible.length === 0 ? (
                  <p className="mt-2 text-sm text-muted">No completed sets.</p>
                ) : editing ? (
                  <ol className="mt-2 flex flex-col gap-2">
                    {visible.map((st, i) => (
                      <li key={st.id} className={cx("rounded-2xl border p-2", st.is_completed ? "border-accent/30" : "border-line opacity-80")}>
                        <div className="mb-1 flex items-center justify-between gap-2 px-1">
                          <button
                            className="min-h-9 text-xs font-bold uppercase tracking-wide text-muted"
                            onClick={() => updateSet(e.id, st.id, { set_type: TYPES[(TYPES.indexOf(st.set_type) + 1) % TYPES.length] })}
                            aria-label={`Set ${i + 1} type ${TYPE_LABEL[st.set_type]}. Tap to change.`}
                          >
                            Set {i + 1} · {TYPE_LABEL[st.set_type]}
                          </button>
                          <div className="flex gap-1">
                            <Button size="sm" variant={st.is_completed ? "primary" : "secondary"} onClick={() => updateSet(e.id, st.id, { is_completed: !st.is_completed })} aria-pressed={st.is_completed}>
                              {st.is_completed ? "Done ✓" : "Not done"}
                            </Button>
                            <ConfirmButton size="sm" label="Delete" confirmLabel="Confirm" onConfirm={() => deleteSet(e.id, st.id)} />
                          </div>
                        </div>
                        <div className={cx("grid gap-2", ex?.reps_only ? "grid-cols-1" : "grid-cols-2")}>
                          {!ex?.reps_only && <Stepper
                            label={`Set ${i + 1} weight (${units})`}
                            value={toDisplay(st.weight_kg, units)}
                            step={displayStep(e.increment_kg, units)}
                            min={-500}
                            max={units === "kg" ? 1000 : 2200}
                            suffix={units}
                            onChange={(v) => updateSet(e.id, st.id, { weight_kg: fromDisplay(v, units) })}
                          />}
                          <Stepper label={`Set ${i + 1} reps`} value={st.reps} step={1} min={0} max={200} decimals={0} suffix="reps" onChange={(v) => updateSet(e.id, st.id, { reps: v })} />
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <ol className="num mt-2 flex flex-col gap-1">
                    {visible.map((st, i) => (
                      <li key={st.id} className="flex justify-between text-base">
                        <span className="text-muted">
                          Set {i + 1}
                          {st.set_type !== "working" && <span className="ml-1 text-warn">· {TYPE_LABEL[st.set_type]}</span>}
                        </span>
                        <span className="font-semibold">{fmtSet(st.weight_kg, st.reps, units)}</span>
                      </li>
                    ))}
                  </ol>
                )}
                {editing && (
                  <Button size="sm" className="mt-2 w-full" onClick={() => addSet(e.id)}>
                    + Add set
                  </Button>
                )}
                {e.notes && <p className="mt-2 rounded-xl bg-surface-2 px-3 py-2 text-sm text-muted">{e.notes}</p>}
              </Card>
            </li>
          );
        })}
      </ul>

      <section className="mt-4 flex flex-col gap-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-muted">Session notes</span>
          <textarea className={cx(inputCls, "min-h-20 py-3")} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} onBlur={saveNotes} placeholder="How did it go?" />
        </label>
        {editing && <ConfirmButton label="Delete this session" confirmLabel="Tap again to delete permanently" onConfirm={deleteSession} className="mt-4" />}
      </section>
    </>
  );
}
