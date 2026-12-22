"use client";
import { tr, trText } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import { useState } from "react";
import { IconChevronRight, IconPlus } from "@/components/LineIcons";
import { Button, ConfirmButton, cx, EmptyState, ErrorState, Field, inputCls, PageHeader, Segmented, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { normalizeQuestions, QUESTION_TYPES, type CheckinForm, type Question, type QuestionType } from "@/lib/checkins";
import { deleteForm, formUsage, listFormsSeeded, saveForm } from "@/lib/checkins-data";
import { uid } from "@/lib/uid";
import { useLoad } from "@/lib/useLoad";

/** Trainer: build the check-in forms clients fill in. A trainer with none gets a starter weekly form. */
export default function CheckinFormsPage() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(async () => {
    if (!user) return null;
    const [forms, usage] = await Promise.all([listFormsSeeded(user.id), formUsage(user.id)]);
    return { forms, usage };
  }, [user?.id]);
  const [editing, setEditing] = useState<CheckinForm | "new" | null>(null);

  if (editing && user)
    return (
      <FormEditor
        trainerId={user.id}
        form={editing === "new" ? null : editing}
        usedBy={editing === "new" ? 0 : (data?.usage[editing.id] ?? 0)}
        onDone={() => {
          setEditing(null);
          reload();
        }}
      />
    );

  return (
    <>
      <PageHeader
        title={tr`Check-in forms`}
        subtitle={tr`Questions your clients answer`}
        back="/clients"
        action={
          <Button variant="primary" size="sm" onClick={() => setEditing("new")} disabled={!data}>
            <IconPlus className="size-4" />
            {tr`Form`}
          </Button>
        }
      />
      {loading && !data ? (
        <Spinner />
      ) : error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data || data.forms.length === 0 ? (
        <EmptyState title={tr`No forms yet`} action={<Button onClick={() => setEditing("new")}>{tr`Make a form`}</Button>} />
      ) : (
        <>
          <ul className="border-t border-line">
            {data.forms.map((f) => (
              <li key={f.id} className="border-b border-line">
                <button type="button" onClick={() => setEditing(f)} className="flex min-h-[68px] w-full items-center gap-3 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold text-ink">{f.name}</span>
                    <span className="mt-0.5 block truncate text-[12.5px] text-muted">
                      {f.questions.length === 1 ? trx`${<span className="num">{f.questions.length}</span>} question · used by ${<span className="num">{data.usage[f.id] ?? 0}</span>}` : trx`${<span className="num">{f.questions.length}</span>} questions · used by ${<span className="num">{data.usage[f.id] ?? 0}</span>}`}
                    </span>
                  </span>
                  <IconChevronRight className="size-4 text-dim" />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-dim">{tr`Pick a client's form and day on their Check-ins page.`}</p>
        </>
      )}
    </>
  );
}

function FormEditor({ trainerId, form, usedBy, onDone }: { trainerId: string; form: CheckinForm | null; usedBy: number; onDone: () => void }) {
  const [name, setName] = useState(form?.name ?? "");
  const [qs, setQs] = useState<Question[]>(form?.questions ?? [{ id: uid(), type: "scale", label: "", required: true }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const patch = (i: number, p: Partial<Question>) => setQs((xs) => xs.map((q, j) => (j === i ? { ...q, ...p } : q)));
  const move = (i: number, d: -1 | 1) =>
    setQs((xs) => {
      const j = i + d;
      if (j < 0 || j >= xs.length) return xs;
      const out = [...xs];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });

  const save = async () => {
    setErr(null);
    if (!name.trim()) return setErr(tr`Give the form a name.`);
    const n = normalizeQuestions(qs);
    if (!n.ok) return setErr(n.error);
    setBusy(true);
    try {
      await saveForm(trainerId, form?.id ?? null, name.trim().slice(0, 80), n.questions);
      onDone();
    } catch (x) {
      setErr(trText((x as Error).message));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!form) return;
    setErr(null);
    setBusy(true);
    try {
      await deleteForm(form.id);
      onDone();
    } catch (x) {
      setErr(trText((x as Error).message));
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title={form ? tr`Edit form` : tr`New form`} back="/clients/forms" />
      <div className="flex flex-col gap-6 pb-8">
        <Field label={tr`Name`}>
          <input className={inputCls} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={tr`Weekly check-in`} />
        </Field>

        <section>
          <h2 className="label mb-1 border-b border-line pb-2">{tr`Questions`}</h2>
          <ol>
            {qs.map((q, i) => (
              <li key={q.id} className="flex flex-col gap-3 border-b border-line py-4">
                <div className="flex items-center gap-2">
                  <span className="num w-6 text-sm font-bold text-dim">{i + 1}</span>
                  <input className={cx(inputCls, "flex-1")} value={q.label} maxLength={200} onChange={(e) => patch(i, { label: e.target.value })} placeholder={tr`Question`} aria-label={tr`Question ${i + 1}`} />
                </div>
                <Segmented label={tr`Answer type`} value={q.type} options={QUESTION_TYPES} onChange={(t: QuestionType) => patch(i, { type: t })} />
                <div className="flex items-center gap-1">
                  <label className="flex min-h-11 flex-1 items-center gap-2 text-sm text-muted">
                    <input type="checkbox" className="size-5 accent-accent" checked={q.required} onChange={(e) => patch(i, { required: e.target.checked })} />
                    {tr`Required`}
                  </label>
                  <Button size="sm" variant="ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label={tr`Move up`}>
                    ↑
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => move(i, 1)} disabled={i === qs.length - 1} aria-label={tr`Move down`}>
                    ↓
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setQs((xs) => xs.filter((_, j) => j !== i))} aria-label={tr`Remove question`}>
                    ✕
                  </Button>
                </div>
              </li>
            ))}
          </ol>
          <Button className="mt-3 w-full" onClick={() => setQs((xs) => [...xs, { id: uid(), type: "text", label: "", required: false }])} disabled={qs.length >= 40}>
            <IconPlus className="size-4" />
            {tr`Add question`}
          </Button>
        </section>

        {usedBy > 0 && (
          <p className="text-xs text-dim">
            {usedBy === 1 ? trx`Used by ${<span className="num">{usedBy}</span>} client. Changes apply to their next check-in; past ones keep their answers.` : trx`Used by ${<span className="num">{usedBy}</span>} clients. Changes apply to their next check-in; past ones keep their answers.`}
          </p>
        )}
        {err && (
          <p role="alert" className="text-sm text-danger">
            {err}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <Button variant="primary" onClick={() => void save()} disabled={busy}>
            {busy ? tr`Saving…` : tr`Save form`}
          </Button>
          <Button variant="ghost" onClick={onDone} disabled={busy}>
            {tr`Cancel`}
          </Button>
          {form && <ConfirmButton label={tr`Delete form`} confirmLabel={tr`Tap again: delete form`} onConfirm={() => void remove()} />}
        </div>
      </div>
    </>
  );
}
