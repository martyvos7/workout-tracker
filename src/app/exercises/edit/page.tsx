"use client";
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

const METRIC_NAME = { distance: "distance (km)", speed: "speed (km/h)", incline: "incline (%)", level: "level" } as const;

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
  if (id && !ex) return <EmptyState title="Exercise not found" action={<LinkButton href="/exercises">Back to library</LinkButton>} />;
  // Trainer accounts set their own form video and cue on any exercise; their clients see it.
  const coach = ex && profile.is_trainer ? <CoachSection trainerId={user.id} exerciseId={ex.id} exerciseName={ex.name} /> : null;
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
      <h2 className="label mb-2">Coaching</h2>
      <TrainerMediaEditor trainerId={trainerId} exerciseId={exerciseId} exerciseName={exerciseName} />
    </section>
  );
}

function BuiltIn({ ex, units }: { ex: Exercise; units: Units }) {
  return (
    <>
      <PageHeader title={ex.name} subtitle="Built-in exercise" back="/exercises" />
      <div className="border-t border-line">
        <Row k="Muscles" v={ex.muscle_groups.join(", ") || "—"} />
        <Row k="Equipment" v={ex.equipment} />
        {ex.cardio_metrics != null ? (
          <>
            <Row k="Type" v="Cardio" />
            <Row k="Logs" v={["time", ...ex.cardio_metrics.map((m) => METRIC_NAME[m])].join(", ")} />
          </>
        ) : (
          <Row k="Movement" v={ex.movement_type} />
        )}
        {ex.cardio_metrics == null && ex.default_increment_kg && !ex.reps_only && <Row k="Default increment" v={fmtWeight(ex.default_increment_kg, units)} />}
        {ex.reps_only ? <Row k="Bodyweight" v="Reps only" /> : ex.is_bodyweight && <Row k="Bodyweight" v="Log added load (negative for assistance)" />}
      </div>
      {ex.instructions && (
        <section className="mt-6">
          <h2 className="label mb-2">Instructions</h2>
          <p className="text-sm leading-relaxed text-muted">{ex.instructions}</p>
        </section>
      )}
      <p className="mt-6 text-xs text-dim">Built-in exercises can&apos;t be edited. Create a custom exercise for your own variation (e.g. a specific machine).</p>
      <LinkButton href="/exercises/edit" className="mt-4 w-full">
        Create custom exercise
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
      return setErr((x as Error).message);
    }
    setBusy(true);
    try {
      const saved = await saveExercise(userId, ex?.id ?? null, parsed.data);
      if ((videoUrl ?? "") !== oldVideo) await setExerciseVideo(saved.id, videoUrl ?? "");
      router.push("/exercises");
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!ex) return;
    setErr(null);
    try {
      const r = await removeExercise(ex.id);
      if (r === "archived") {
        setInfo("This exercise is used in your plans or history, so it was archived instead of deleted. Past sessions keep their records.");
        setTimeout(() => router.push("/exercises"), 2500);
      } else router.push("/exercises");
    } catch (x) {
      setErr((x as Error).message);
    }
  };

  return (
    <>
      <PageHeader title={ex ? "Edit exercise" : "New exercise"} back="/exercises" />
      <form onSubmit={save} className="flex flex-col gap-4" noValidate>
        <Field label="Name">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="e.g. Hammer Strength Chest Press" required />
        </Field>
        <Field label="Muscle groups" hint="Comma separated, e.g. chest, triceps">
          <input className={inputCls} value={muscles} onChange={(e) => setMuscles(e.target.value)} placeholder="chest, triceps" />
        </Field>
        <Field label="Equipment">
          <select className={inputCls} value={equipment} onChange={(e) => setEquipment(e.target.value)}>
            {EQUIPMENT.map((q) => (
              <option key={q} value={q}>
                {q[0].toUpperCase() + q.slice(1)}
              </option>
            ))}
          </select>
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium text-muted">Movement type</p>
          <Segmented
            label="Movement type"
            value={movement}
            onChange={setMovement}
            options={[
              { value: "compound", label: "Compound" },
              { value: "isolation", label: "Isolation" },
              { value: "other", label: "Other" },
            ]}
          />
        </div>
        <label className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-4 py-3">
          <span>
            <span className="block font-medium">Bodyweight exercise</span>
            <span className="mt-0.5 block text-xs text-dim">Weight is logged as added load; use negative numbers for assistance.</span>
          </span>
          <input type="checkbox" className="size-6 accent-[var(--accent)]" checked={bodyweight} onChange={(e) => setBodyweight(e.target.checked)} />
        </label>
        {bodyweight && (
          <label className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-4 py-3">
            <span>
              <span className="block font-medium">Reps only</span>
              <span className="mt-0.5 block text-xs text-dim">No weight field; progress by adding reps.</span>
            </span>
            <input type="checkbox" className="size-6 accent-[var(--accent)]" checked={repsOnly} onChange={(e) => setRepsOnly(e.target.checked)} />
          </label>
        )}
        {!(bodyweight && repsOnly) && (
          <div>
            <Field label={`Increment (${units})`}>
              <input className={inputCls} inputMode="decimal" value={inc} onChange={(e) => setInc(e.target.value)} placeholder={units === "kg" ? "e.g. 2.5" : "e.g. 5"} />
            </Field>
          </div>
        )}
        <Field label="Instructions (optional)">
          <textarea className={`${inputCls} min-h-24 py-3`} value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={2000} placeholder="Seat height, grip, cues…" />
        </Field>
        <Field label="Form video link (optional)" hint="YouTube plays in the workout. Other links open in a new tab.">
          <input className={inputCls} value={video} onChange={(e) => setVideo(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={500} placeholder="https://youtu.be/…" />
        </Field>
        {linkSource(video) && <CoachLine cue={null} video={linkSource(video)} title={name || "Form video"} className="-mt-2" />}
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
          {busy ? "Saving…" : ex ? "Save changes" : "Create exercise"}
        </Button>
        {ex && <ConfirmButton label={ex.archived_at ? "Delete permanently (if unused)" : "Delete exercise"} onConfirm={remove} />}
      </form>
    </>
  );
}
