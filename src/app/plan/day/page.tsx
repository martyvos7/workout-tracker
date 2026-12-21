"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ExercisePicker } from "@/components/ExercisePicker";
import { ReorderButtons } from "@/components/RowActions";
import { Stepper } from "@/components/Stepper";
import { IconChevronRight, IconPlus, IconSwap } from "@/components/LineIcons";
import { Button, ConfirmButton, EmptyState, ErrorState, Field, inputCls, LinkButton, PageHeader, Segmented, Sheet, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getExercises, getPlanTree, ownerId, viewingClient } from "@/lib/data";
import { addPlanned, deletePlanned, prescriptionSchema, reorder, replacePlanned, updatePlanned } from "@/lib/plans";
import type { Exercise, PlannedExercise, ProgressionMode, Units } from "@/lib/types";
import { displayStep, fmtWeight, fromDisplay, toDisplay } from "@/lib/units";
import { useLoad } from "@/lib/useLoad";
import { startSession } from "@/lib/workout";
import { TrainerMediaEditor } from "@/components/CoachMedia";
import { cleanCue, CUE_MAX, type WithCue } from "@/lib/coaching";

export default function DayPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <DayView />
    </Suspense>
  );
}

function DayView() {
  const id = useSearchParams().get("id");
  const { user, profile } = useAuth();
  const router = useRouter();
  const { data, error, loading, stale, reload } = useLoad(async () => {
    const [plan, ex] = await Promise.all([getPlanTree(), getExercises()]);
    return { data: { plan: plan.data, exercises: ex.data }, stale: plan.stale || ex.stale };
  }, [user?.id]);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<PlannedExercise | null>(null);
  const [replacing, setReplacing] = useState<PlannedExercise | null>(null);
  const [opError, setOpError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [media, setMedia] = useState<Exercise | null>(null);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !user || !profile) return null;

  const split = data.plan.splits.find((s) => s.days.some((d) => d.id === id));
  const day = split?.days.find((d) => d.id === id);
  if (!split || !day) return <EmptyState title="Workout day not found" action={<LinkButton href="/plan">Back to Plan</LinkButton>} />;
  const exById = new Map(data.exercises.map((e) => [e.id, e]));
  const planned = day.planned;
  const units = profile.preferred_units;
  // Trainers write cues (on a client's plan, or their own when they have a trainer account).
  const canCoach = viewingClient() || !!profile.is_trainer;

  const run = async (fn: () => Promise<unknown>) => {
    setOpError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setOpError((e as Error).message);
    }
  };

  const move = (p: PlannedExercise, dir: -1 | 1) =>
    run(async () => {
      const list = [...planned];
      const i = list.findIndex((x) => x.id === p.id);
      const j = i + dir;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      await reorder("planned_exercises", list);
    });

  const add = (ex: Exercise) => {
    setAdding(false);
    void run(() => addPlanned(ownerId(), day.id, ex, profile, planned.length));
  };

  const start = async () => {
    setStarting(true);
    setOpError(null);
    try {
      const sid = await startSession({ userId: user.id, profile, name: day.name, splitId: split.id, dayId: day.id, planned, exercises: data.exercises });
      router.push(`/workout?id=${sid}`);
    } catch (e) {
      setOpError((e as Error).message);
      setStarting(false);
    }
  };

  return (
    <>
      <PageHeader
        title={day.name}
        subtitle={split.name}
        back={`/plan/split?id=${split.id}`}
        action={
          <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
            <IconPlus className="size-4" />
            Exercise
          </Button>
        }
      />
      <StaleBanner show={stale} />
      {opError && (
        <p role="alert" className="mb-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {opError}
        </p>
      )}
      {planned.length === 0 ? (
        <EmptyState
          title="No exercises yet"
          body="Add exercises from the library or create your own."
          action={
            <Button variant="primary" onClick={() => setAdding(true)}>
              Add exercise
            </Button>
          }
        />
      ) : (
        <section>
          <h2 className="label mb-2">
            <span className="num">{planned.length}</span> exercise{planned.length === 1 ? "" : "s"}
          </h2>
          <ul className="border-t border-line">
            {planned.map((p, i) => {
              const ex = exById.get(p.exercise_id);
              const cardio = ex?.cardio_metrics != null;
              return (
                <li key={p.id} className="flex items-center gap-1 border-b border-line py-1">
                  <ReorderButtons index={i} count={planned.length} label={ex?.name ?? "exercise"} onMove={(d) => move(p, d)} />
                  <button onClick={() => setEditing(p)} className="flex min-h-16 min-w-0 flex-1 flex-col justify-center pl-1 text-left" aria-label={`Edit ${ex?.name ?? "exercise"} targets`}>
                    <span className="truncate text-[15px] font-semibold tracking-[-0.01em]">
                      {ex?.name ?? "Unknown exercise"}
                      {ex?.archived_at && <span className="ml-1 text-xs font-normal text-dim">(archived)</span>}
                    </span>
                    {cardio ? (
                      <span className="num truncate text-[13px] text-muted">
                        <span className="font-semibold text-ink">Cardio</span>
                        <span className="text-dim"> · time + machine numbers</span>
                      </span>
                    ) : (
                    <span className="num truncate text-[13px] text-muted">
                      <span className="font-semibold text-ink">
                        {p.target_sets} × {p.min_reps === p.max_reps ? p.min_reps : `${p.min_reps}–${p.max_reps}`}
                      </span>
                      <span className="text-dim"> · {modeLabel(p.progression_mode)}</span>
                      {!ex?.reps_only && <span className="text-dim">{` · +${fmtWeight(p.increment_kg, units)}`}</span>}
                    </span>
                    )}
                    {(p as WithCue).coach_cue && <span className="truncate text-[13px] text-dim">“{(p as WithCue).coach_cue}”</span>}
                  </button>
                  <button
                    type="button"
                    onClick={() => setReplacing(p)}
                    aria-label={`Replace ${ex?.name ?? "exercise"}`}
                    className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2 active:scale-95"
                  >
                    <IconSwap className="size-[18px]" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {!viewingClient() && (
        <div className="mt-5 flex flex-col gap-2">
          <Button variant="primary" size="lg" onClick={start} disabled={starting || planned.length === 0}>
            {starting ? "Starting…" : "Start this workout"}
          </Button>
        </div>
      )}

      <Sheet open={adding} onClose={() => setAdding(false)} title="Add exercise">
        <ExercisePicker exercises={data.exercises} onPick={add} excludeIds={planned.map((p) => p.exercise_id)} />
      </Sheet>

      <Sheet open={!!replacing} onClose={() => setReplacing(null)} title={replacing ? `Replace ${exById.get(replacing.exercise_id)?.name ?? "exercise"}` : ""}>
        {replacing && (
          <>
            <p className="mb-3 text-sm text-muted">Pick the new exercise. It takes the same spot in the day, with the same sets and reps.</p>
            <ExercisePicker
              exercises={data.exercises}
              excludeIds={planned.map((p) => p.exercise_id)}
              onPick={(ex) => {
                const target = replacing;
                setReplacing(null);
                void run(() => replacePlanned(target, ex, profile, exById.get(target.exercise_id)?.cardio_metrics != null));
              }}
            />
          </>
        )}
      </Sheet>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={editing ? exById.get(editing.exercise_id)?.name ?? "Exercise" : ""}>
        {editing && (
          <PrescriptionForm
            key={editing.id}
            p={editing}
            repsOnly={!!exById.get(editing.exercise_id)?.reps_only}
            cardio={exById.get(editing.exercise_id)?.cardio_metrics != null}
            units={units}
            canCoach={canCoach}
            onMedia={
              canCoach && exById.get(editing.exercise_id)
                ? () => {
                    const ex = exById.get(editing.exercise_id)!;
                    setEditing(null);
                    setMedia(ex);
                  }
                : undefined
            }
            onSave={async (patch) => {
              await updatePlanned(editing.id, patch);
              setEditing(null);
              reload();
            }}
            onReplace={() => {
              const e = editing;
              setEditing(null);
              setReplacing(e);
            }}
            onRemove={() => {
              const e = editing;
              setEditing(null);
              void run(() => deletePlanned(e.id));
            }}
          />
        )}
      </Sheet>

      <Sheet open={!!media} onClose={() => setMedia(null)} title={media ? `${media.name}: form video` : ""}>
        {media && <TrainerMediaEditor trainerId={user.id} exerciseId={media.id} exerciseName={media.name} />}
      </Sheet>
    </>
  );
}

function modeLabel(m: ProgressionMode) {
  return m === "double" ? "Double progression" : m === "fixed" ? "Fixed reps" : "Manual";
}

function PrescriptionForm({
  p,
  units,
  repsOnly,
  cardio,
  canCoach,
  onMedia,
  onSave,
  onReplace,
  onRemove,
}: {
  p: PlannedExercise;
  units: Units;
  repsOnly: boolean;
  cardio: boolean;
  canCoach: boolean;
  onMedia?: () => void;
  onSave: (patch: Partial<PlannedExercise & WithCue>) => Promise<void>;
  onReplace: () => void;
  onRemove: () => void;
}) {
  const [cue, setCue] = useState((p as WithCue).coach_cue ?? "");
  const [v, setV] = useState({
    target_sets: p.target_sets,
    min_reps: p.min_reps,
    max_reps: p.max_reps,
    progression_mode: p.progression_mode,
    increment: toDisplay(p.increment_kg, units),
    rest_seconds: p.rest_seconds,
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((x) => ({ ...x, [k]: val }));

  const save = async () => {
    setErr(null);
    const candidate = {
      target_sets: v.target_sets,
      min_reps: v.min_reps,
      max_reps: v.progression_mode === "fixed" ? v.min_reps : v.max_reps,
      progression_mode: v.progression_mode,
      increment_kg: fromDisplay(v.increment, units),
      rest_seconds: v.rest_seconds,
    };
    const parsed = prescriptionSchema.safeParse(candidate);
    if (!parsed.success) return setErr(parsed.error.issues[0].message);
    let coach: { coach_cue?: string | null } = {};
    try {
      if (canCoach) coach = { coach_cue: cleanCue(cue) };
    } catch (e) {
      return setErr((e as Error).message);
    }
    setBusy(true);
    try {
      await onSave({ ...parsed.data, ...coach });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const coachFields = canCoach && (
    <div className="flex flex-col gap-2">
      <Field label="Coach cue" hint="Shown under the exercise during the workout.">
        <input className={inputCls} value={cue} onChange={(e) => setCue(e.target.value)} maxLength={CUE_MAX} placeholder="e.g. Pause one second at the bottom" />
      </Field>
      {onMedia && (
        <Button size="sm" variant="ghost" className="self-start" onClick={onMedia}>
          Form video for all clients
        </Button>
      )}
    </div>
  );

  if (cardio)
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">Cardio is logged once: how long you went plus the machine&apos;s numbers (speed, incline, distance…). No sets and no overload targets.</p>
        {coachFields}
        {err && (
          <p role="alert" className="text-sm text-danger">
            {err}
          </p>
        )}
        <Button variant="primary" size="lg" onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save targets"}
        </Button>
        <Button onClick={onReplace}>
          <IconSwap className="size-4" />
          Replace exercise
        </Button>
        <Button onClick={onReplace}>
        <IconSwap className="size-4" />
        Replace exercise
      </Button>
      <ConfirmButton label="Remove from this day" onConfirm={onRemove} />
        <p className="text-xs text-dim">Removing it from the plan keeps all past history for this exercise.</p>
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="label mb-2">Progression</p>
        <Segmented
          label="Progression method"
          value={v.progression_mode}
          onChange={(m) => set("progression_mode", m)}
          options={[
            { value: "double", label: "Double" },
            { value: "fixed", label: "Fixed reps" },
            { value: "manual", label: "Manual" },
          ]}
        />
        <p className="mt-2 text-xs text-dim">
          {v.progression_mode === "double"
            ? "Keep the weight while you build reps; add weight once every set hits the top of the range."
            : v.progression_mode === "fixed"
              ? "Same reps every time; add weight once every set hits the target."
              : "No automatic suggestions."}
        </p>
      </div>
      <Labeled label="Working sets">
        <Stepper label="Working sets" value={v.target_sets} step={1} min={1} max={20} decimals={0} onChange={(n) => set("target_sets", n)} />
      </Labeled>
      {v.progression_mode === "fixed" ? (
        <Labeled label="Target reps">
          <Stepper label="Target reps" value={v.min_reps} step={1} min={1} max={100} decimals={0} onChange={(n) => (set("min_reps", n), set("max_reps", n))} />
        </Labeled>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Labeled label="Min reps">
            <Stepper label="Min reps" value={v.min_reps} step={1} min={1} max={100} decimals={0} onChange={(n) => set("min_reps", n)} />
          </Labeled>
          <Labeled label="Max reps">
            <Stepper label="Max reps" value={v.max_reps} step={1} min={1} max={100} decimals={0} onChange={(n) => set("max_reps", n)} />
          </Labeled>
        </div>
      )}
      {!repsOnly && (
        <>
          <Labeled label={`Weight increment (${units})`}>
            <Stepper label={`Weight increment in ${units}`} value={v.increment} step={units === "kg" ? 0.25 : 0.5} min={0.25} max={units === "kg" ? 50 : 110} suffix={units} onChange={(n) => set("increment", n)} />
          </Labeled>
          <div className="flex flex-wrap gap-2">
            {(units === "kg" ? [1, 1.25, 2.5, 5] : [2.5, 5, 10]).map((n) => (
              <Button key={n} size="sm" onClick={() => set("increment", n)} aria-pressed={v.increment === n}>
                {n} {units}
              </Button>
            ))}
          </div>
        </>
      )}
      {coachFields}
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
      <Button variant="primary" size="lg" onClick={save} disabled={busy}>
        {busy ? "Saving…" : "Save targets"}
      </Button>
      <Button onClick={onReplace}>
        <IconSwap className="size-4" />
        Replace exercise
      </Button>
      <ConfirmButton label="Remove from this day" onConfirm={onRemove} />
      <p className="text-xs text-dim">Removing it from the plan keeps all past history for this exercise.{!repsOnly && ` Step size for the +/- buttons is about ${displayStep(fromDisplay(v.increment, units), units)} ${units}.`}</p>
    </div>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="label mb-2">{label}</p>
      {children}
    </div>
  );
}
