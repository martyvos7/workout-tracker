"use client";
import { capitalize, tr, trText, trExercise } from "@/lib/i18n";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button, ConfirmButton, EmptyState, ErrorState, Field, inputCls, LinkButton, PageHeader, Segmented, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getExercises, ownerId } from "@/lib/data";
import { exerciseSchema, removeExercise, saveExercise } from "@/lib/plans";
import type { Exercise, Units } from "@/lib/types";
import { fmtWeight, fromDisplay, toDisplay } from "@/lib/units";
import { useLoad } from "@/lib/useLoad";
import { CoachLine, TrainerMediaEditor } from "@/components/CoachMedia";
import { setExerciseVideo } from "@/lib/coach";
import { cleanVideoUrl, linkSource, type WithVideo } from "@/lib/coaching";

const METRIC_NAME = { distance: tr`distance (km)`, speed: tr`speed (km/h)`, incline: tr`incline (%)`, level: tr`level` } as const;

const EQUIPMENT = ["barbell", "dumbbell", "machine", "cable", "bodyweight", "kettlebell", "band", "other"];

export default function EditExercisePage() {
  return (
    <Suspense fallback={<Spinner />}>
      <EditExercise />
    </Suspense>
  );
}

function EditExercise() {
  const id = useSearchParams().get("id");
  const { user, profile } = useAuth();
  const { data, error, loading, reload } = useLoad(() => getExercises(), [user?.id]);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!user || !profile) return null;
  const ex = id ? data?.find((e) => e.id === id) : null;
  if (id && !ex) return <EmptyState title={tr`Exercise not found`} action={<LinkButton href="/exercises">{tr`Back to library`}</LinkButton>} />;
  // Trainer accounts set their own form video and cue on any exercise; their clients see it.
  const coach = ex && profile.is_trainer ? <CoachSection trainerId={user.id} exerciseId={ex.id} exerciseName={trExercise(ex.name)} /> : null;
  if (ex && !ex.is_custom)
    return (
      <>
        <BuiltIn ex={ex} units={profile.preferred_units} />
        {coach}
      </>
    );
  return (
    <>
      <ExerciseForm key={ex?.id ?? "new"} ex={ex ?? null} userId={ownerId()} units={profile.preferred_units} />
      {coach}
    </>
  );
}

function CoachSection({ trainerId, exerciseId, exerciseName }: { trainerId: string; exerciseId: string; exerciseName: string }) {
  return (
    <section className="mt-8">
      <h2 className="label mb-2">{tr`Coaching`}</h2>
      <TrainerMediaEditor trainerId={trainerId} exerciseId={exerciseId} exerciseName={exerciseName} />
    </section>
  );
}

function BuiltIn({ ex, units }: { ex: Exercise; units: Units }) {
  return (
    <>
      <PageHeader title={trExercise(ex.name)} subtitle={tr`Built-in exercise`} back="/exercises" />
      <div className="border-t border-line">
        <Row k={tr`Muscles`} v={ex.muscle_groups.map(trText).join(", ") || "—"} />
        <Row k={tr`Equipment`} v={trText(ex.equipment)} />
        {ex.cardio_metrics != null ? (
          <>
            <Row k={tr`Type`} v={tr`Cardio`} />
            <Row k={tr`Logs`} v={[tr`time`, ...ex.cardio_metrics.map((m) => METRIC_NAME[m])].join(", ")} />
          </>
        ) : (
          <Row k={tr`Movement`} v={trText(ex.movement_type)} />
        )}
        {ex.cardio_metrics == null && ex.default_increment_kg && !ex.reps_only && <Row k={tr`Default increment`} v={fmtWeight(ex.default_increment_kg, units)} />}
        {ex.reps_only ? <Row k={tr`Bodyweight`} v={tr`Reps only`} /> : ex.is_bodyweight && <Row k={tr`Bodyweight`} v={tr`Log added load (negative for assistance)`} />}
      </div>
      {ex.instructions && (
        <section className="mt-6">
          <h2 className="label mb-2">{tr`Instructions`}</h2>
          <p className="text-sm leading-relaxed text-muted">{ex.instructions}</p>
        </section>
      )}
      <p className="mt-6 text-xs text-dim">{tr`Built-in exercises can't be edited. Create a custom exercise for your own variation (e.g. a specific machine).`}</p>
      <LinkButton href="/exercises/edit" className="mt-4 w-full">
        {tr`Create custom exercise`}
      </LinkButton>
    </>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 border-b border-line text-[15px]">
      <span className="text-dim">{k}</span>
      <span className="text-right font-medium capitalize text-ink">{v}</span>
    </div>
  );
}

function ExerciseForm({ ex, userId, units }: { ex: Exercise | null; userId: string; units: Units }) {
  const router = useRouter();
  const [name, setName] = useState(ex?.name ?? "");
  const [muscles, setMuscles] = useState(ex?.muscle_groups.join(", ") ?? "");
  const [equipment, setEquipment] = useState(ex?.equipment ?? "barbell");
  const [movement, setMovement] = useState<Exercise["movement_type"]>(ex?.movement_type ?? "compound");
  const [bodyweight, setBodyweight] = useState(ex?.is_bodyweight ?? false);
  const [repsOnly, setRepsOnly] = useState(ex?.reps_only ?? false);
  const [instructions, setInstructions] = useState(ex?.instructions ?? "");
  const [rest, setRest] = useState(ex?.default_rest_seconds != null ? String(ex.default_rest_seconds) : "");
  const [inc, setInc] = useState(ex?.default_increment_kg != null ? String(toDisplay(ex.default_increment_kg, units)) : "");
  const oldVideo = (ex as (Exercise & WithVideo) | null)?.video_url ?? "";
  const [video, setVideo] = useState(oldVideo);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const values = {
      name,
      muscle_groups: muscles
        .split(",")
        .map((m) => m.trim().toLowerCase())
        .filter(Boolean),
      equipment,
      movement_type: movement,
      is_bodyweight: bodyweight,
      reps_only: bodyweight && repsOnly,
      instructions: instructions.trim() || null,
      default_rest_seconds: rest.trim() === "" ? null : Math.round(Number(rest)),
      default_increment_kg: (bodyweight && repsOnly) || inc.trim() === "" ? null : fromDisplay(Number(inc.replace(",", ".")), units),
    };
    const parsed = exerciseSchema.safeParse(values);
    if (!parsed.success) return setErr(parsed.error.issues[0].message);
    let videoUrl: string | null;
    try {
      videoUrl = cleanVideoUrl(video);
    } catch (x) {
      return setErr(trText((x as Error).message));
    }
    setBusy(true);
    try {
      const saved = await saveExercise(userId, ex?.id ?? null, parsed.data);
      if ((videoUrl ?? "") !== oldVideo) await setExerciseVideo(saved.id, videoUrl ?? "");
      router.push("/exercises");
    } catch (x) {
      setErr(trText((x as Error).message));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!ex) return;
    setErr(null);
    try {
      const r = await removeExercise(ex.id);
      if (r === "archived") {
        setInfo(tr`This exercise is used in your plans or history, so it was archived instead of deleted. Past sessions keep their records.`);
        setTimeout(() => router.push("/exercises"), 2500);
      } else router.push("/exercises");
    } catch (x) {
      setErr(trText((x as Error).message));
    }
  };

  return (
    <>
      <PageHeader title={ex ? tr`Edit exercise` : tr`New exercise`} back="/exercises" />
      <form onSubmit={save} className="flex flex-col gap-4" noValidate>
        <Field label={tr`Name`}>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={tr`e.g. Hammer Strength Chest Press`} required />
        </Field>
        <Field label={tr`Muscle groups`} hint={tr`Comma separated, e.g. chest, triceps`}>
          <input className={inputCls} value={muscles} onChange={(e) => setMuscles(e.target.value)} placeholder="chest, triceps" />
        </Field>
        <Field label={tr`Equipment`}>
          <select className={inputCls} value={equipment} onChange={(e) => setEquipment(e.target.value)}>
            {EQUIPMENT.map((q) => (
              <option key={q} value={q}>
                {capitalize(trText(q))}
              </option>
            ))}
          </select>
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium text-muted">{tr`Movement type`}</p>
          <Segmented
            label={tr`Movement type`}
            value={movement}
            onChange={setMovement}
            options={[
              { value: "compound", label: tr`Compound` },
              { value: "isolation", label: tr`Isolation` },
              { value: "other", label: tr`Other` },
            ]}
          />
        </div>
        <label className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-4 py-3">
          <span>
            <span className="block font-medium">{tr`Bodyweight exercise`}</span>
            <span className="mt-0.5 block text-xs text-dim">{tr`Weight is logged as added load; use negative numbers for assistance.`}</span>
          </span>
          <input type="checkbox" className="size-6 accent-[var(--accent)]" checked={bodyweight} onChange={(e) => setBodyweight(e.target.checked)} />
        </label>
        {bodyweight && (
          <label className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-4 py-3">
            <span>
              <span className="block font-medium">{tr`Reps only`}</span>
              <span className="mt-0.5 block text-xs text-dim">{tr`No weight field; progress by adding reps.`}</span>
            </span>
            <input type="checkbox" className="size-6 accent-[var(--accent)]" checked={repsOnly} onChange={(e) => setRepsOnly(e.target.checked)} />
          </label>
        )}
        {!(bodyweight && repsOnly) && (
          <div>
            <Field label={tr`Increment (${units})`}>
              <input className={inputCls} inputMode="decimal" value={inc} onChange={(e) => setInc(e.target.value)} placeholder={units === "kg" ? tr`e.g. 2.5` : tr`e.g. 5`} />
            </Field>
          </div>
        )}
        <Field label={tr`Instructions (optional)`}>
          <textarea className={`${inputCls} min-h-24 py-3`} value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={2000} placeholder={tr`Seat height, grip, cues…`} />
        </Field>
        <Field label={tr`Form video link (optional)`} hint={tr`YouTube plays in the workout. Other links open in a new tab.`}>
          <input className={inputCls} value={video} onChange={(e) => setVideo(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={500} placeholder="https://youtu.be/…" />
        </Field>
        {linkSource(video) && <CoachLine cue={null} video={linkSource(video)} title={name || tr`Form video`} className="-mt-2" />}
        {err && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {err}
          </p>
        )}
        {info && (
          <p role="status" className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn">
            {info}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" disabled={busy}>
          {busy ? tr`Saving…` : ex ? tr`Save changes` : tr`Create exercise`}
        </Button>
        {ex && <ConfirmButton label={ex.archived_at ? tr`Delete permanently (if unused)` : tr`Delete exercise`} onConfirm={remove} />}
      </form>
    </>
  );
}
