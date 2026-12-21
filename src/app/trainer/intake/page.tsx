"use client";
import { tr, trText } from "@/lib/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { fmtDate } from "@/components/Intake";
import { Button, ErrorState, Field, inputCls, PageHeader, Segmented, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { EMPTY_ANSWERS, EQUIPMENT, EXPERIENCE, GOALS, intakeError, latestConsents, TEXT_MAX, type ConsentState, type Goal, type IntakeAnswers } from "@/lib/intake";
import { getConsentRows, getIntake, saveIntake } from "@/lib/onboarding-api";
import { useLoad } from "@/lib/useLoad";

/** Client: intake form for their trainer (goals, experience, injuries, equipment, food, consent). */
export default function IntakePage() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(
    async () => (user ? { intake: await getIntake(user.id), history: await getConsentRows(user.id) } : null),
    [user?.id],
  );

  if (loading && !data) return <Spinner />;
  if (error && !data) {
    return (
      <>
        <PageHeader title={tr`Intake form`} back="/trainer" />
        <ErrorState error={error} onRetry={reload} />
      </>
    );
  }
  if (!data || !user) return <Spinner />;
  return <IntakeForm key={user.id} userId={user.id} initial={data} onSaved={reload} />;
}

function IntakeForm({
  userId,
  initial,
  onSaved,
}: {
  userId: string;
  initial: { intake: Awaited<ReturnType<typeof getIntake>>; history: Awaited<ReturnType<typeof getConsentRows>> };
  onSaved: () => void;
}) {
  const router = useRouter();
  const [a, setA] = useState<IntakeAnswers>(initial.intake?.answers ?? EMPTY_ANSWERS);
  const [c, setC] = useState<ConsentState>(latestConsents(initial.history));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const isNew = !initial.intake;

  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => router.push("/trainer"), 900);
    return () => clearTimeout(t);
  }, [saved, router]);

  const set = <K extends keyof IntakeAnswers>(k: K, v: IntakeAnswers[K]) => {
    setSaved(false);
    setA((p) => ({ ...p, [k]: v }));
  };
  const toggleGoal = (g: Goal) => set("goals", a.goals.includes(g) ? a.goals.filter((x) => x !== g) : [...a.goals, g]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const problem = intakeError(a, c);
    if (problem) return setErr(problem);
    setBusy(true);
    try {
      await saveIntake(userId, a, c, initial.history);
      setSaved(true);
      onSaved();
    } catch (x) {
      setErr(trText((x as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={tr`Intake form`}
        subtitle={initial.intake ? tr`Updated ${fmtDate(initial.intake.updated_at)}` : tr`Tell your trainer about you`}
        back="/trainer"
      />
      <form onSubmit={submit} className="flex flex-col gap-7" noValidate>
        {isNew && <p className="text-[15px] leading-relaxed text-muted">{tr`A few questions so your trainer can set up the right plan. You can change your answers later.`}</p>}

        <section>
          <h2 className="label mb-1 border-b border-line pb-2">{tr`Goals`}</h2>
          <ul>
            {GOALS.map((g) => (
              <li key={g.value} className="border-b border-line">
                <label className="flex min-h-12 cursor-pointer items-center gap-3">
                  <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={a.goals.includes(g.value)} onChange={() => toggleGoal(g.value)} />
                  <span className="text-[15px] text-ink">{g.label}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-3">
            <Field label={a.goals.includes("other") ? tr`Your goal, in your words` : tr`Anything to add? (optional)`}>
              <textarea className={`${inputCls} min-h-20 py-3`} value={a.goal_note} maxLength={TEXT_MAX} onChange={(e) => set("goal_note", e.target.value)} placeholder={tr`e.g. Squat 100 kg by summer`} />
            </Field>
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="label border-b border-line pb-2">{tr`Training experience`}</h2>
          <Segmented label={tr`Training experience`} value={a.experience ?? ("" as never)} onChange={(v) => set("experience", v)} options={EXPERIENCE.map((x) => ({ value: x.value, label: x.label }))} />
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="label border-b border-line pb-2">{tr`Equipment`}</h2>
          <Segmented label={tr`Equipment`} value={a.equipment ?? ("" as never)} onChange={(v) => set("equipment", v)} options={EQUIPMENT.map((x) => ({ value: x.value, label: x.label }))} />
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="label border-b border-line pb-2">{tr`Health and food`}</h2>
          <Field label={tr`Injuries or limits (optional)`}>
            <textarea className={`${inputCls} min-h-20 py-3`} value={a.injuries} maxLength={TEXT_MAX} onChange={(e) => set("injuries", e.target.value)} placeholder={tr`e.g. Sore left shoulder on overhead press`} />
          </Field>
          <Field label={tr`Food preferences and allergies (optional)`}>
            <textarea className={`${inputCls} min-h-20 py-3`} value={a.food} maxLength={TEXT_MAX} onChange={(e) => set("food", e.target.value)} placeholder={tr`e.g. Vegetarian, no nuts`} />
          </Field>
        </section>

        <section>
          <h2 className="label mb-1 border-b border-line pb-2">{tr`Consent`}</h2>
          <ul>
            <ConsentRow
              checked={c.coaching}
              onChange={(v) => setC((p) => ({ ...p, coaching: v }))}
              title={tr`My trainer may see my training, nutrition, photos and health info`}
              note={tr`Needed to be coached.`}
            />
            <ConsentRow
              checked={c.marketing_photos}
              onChange={(v) => setC((p) => ({ ...p, marketing_photos: v }))}
              title={tr`My photos may be used in marketing`}
              note={tr`Optional. Off unless you tick it.`}
            />
          </ul>
        </section>

        {err && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {err}
          </p>
        )}
        {saved && (
          <p role="status" className="text-sm font-semibold text-accent">
            {tr`Saved. Your trainer can see it now.`}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" disabled={busy}>
          {busy ? tr`Saving…` : isNew ? tr`Send to my trainer` : tr`Save changes`}
        </Button>
      </form>
    </>
  );
}

function ConsentRow({ checked, onChange, title, note }: { checked: boolean; onChange: (v: boolean) => void; title: string; note: string }) {
  return (
    <li className="border-b border-line">
      <label className="flex min-h-14 cursor-pointer items-start gap-3 py-3">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="min-w-0">
          <span className="block text-[15px] text-ink">{title}</span>
          <span className="mt-0.5 block text-[12.5px] text-muted">{note}</span>
        </span>
      </label>
    </li>
  );
}
