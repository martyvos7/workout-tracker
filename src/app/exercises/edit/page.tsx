"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button, Card, ConfirmButton, EmptyState, ErrorState, Field, inputCls, LinkButton, PageHeader, Segmented, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getExercises } from "@/lib/data";
import { exerciseSchema, removeExercise, saveExercise } from "@/lib/plans";
import type { Exercise, Units } from "@/lib/types";
import { fmtWeight, fromDisplay, toDisplay } from "@/lib/units";
import { useLoad } from "@/lib/useLoad";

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
  if (ex && !ex.is_custom) return <BuiltIn ex={ex} units={profile.preferred_units} />;
  return <ExerciseForm key={ex?.id ?? "new"} ex={ex ?? null} userId={user.id} units={profile.preferred_units} />;
}

function BuiltIn({ ex, units }: { ex: Exercise; units: Units }) {
  return (
    <>
      <PageHeader title={ex.name} subtitle="Built-in exercise" back="/exercises" />
      <Card className="flex flex-col gap-2">
        <Row k="Muscles" v={ex.muscle_groups.join(", ") || "—"} />
        <Row k="Equipment" v={ex.equipment} />
        <Row k="Movement" v={ex.movement_type} />
        {ex.default_increment_kg && !ex.reps_only && <Row k="Default increment" v={fmtWeight(ex.default_increment_kg, units)} />}
        {ex.reps_only ? <Row k="Bodyweight" v="Reps only" /> : ex.is_bodyweight && <Row k="Bodyweight" v="Log added load (negative for assistance)" />}
        {ex.instructions && <p className="text-sm text-muted">{ex.instructions}</p>}
      </Card>
      <p className="mt-3 text-sm text-muted">Built-in exercises can&apos;t be edited. Create a custom exercise for your own variation (e.g. a specific machine).</p>
      <LinkButton href="/exercises/edit" className="mt-3 w-full">
        Create custom exercise
      </LinkButton>
    </>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-muted">{k}</span>
      <span className="text-right font-medium capitalize">{v}</span>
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
    setBusy(true);
    try {
      await saveExercise(userId, ex?.id ?? null, parsed.data);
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
        <label className="flex min-h-12 items-center justify-between gap-3 rounded-2xl border border-line bg-surface-2 px-4">
          <span>
            <span className="block font-medium">Bodyweight exercise</span>
            <span className="block text-xs text-muted">Weight is logged as added load; use negative numbers for assistance.</span>
          </span>
          <input type="checkbox" className="size-6 accent-[var(--accent)]" checked={bodyweight} onChange={(e) => setBodyweight(e.target.checked)} />
        </label>
        {bodyweight && (
          <label className="flex min-h-12 items-center justify-between gap-3 rounded-2xl border border-line bg-surface-2 px-4">
            <span>
              <span className="block font-medium">Reps only</span>
              <span className="block text-xs text-muted">No weight field; progress by adding reps.</span>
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
        {err && (
          <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
            {err}
          </p>
        )}
        {info && (
          <p role="status" className="rounded-2xl bg-warn/15 px-4 py-3 text-sm text-warn">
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
