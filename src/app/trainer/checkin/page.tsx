"use client";
import { tr, trText, locale } from "@/lib/i18n";
import { useState } from "react";
import { AnswerList, FeedbackList } from "@/components/CheckinParts";
import { Button, cx, EmptyState, ErrorState, inputCls, LinkButton, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import {
  answersToValues,
  buildAnswers,
  checkinStatus,
  dayStart,
  statusText,
  validateAnswers,
  type AnswerValue,
  type Checkin,
  type CheckinForm,
  type Question,
} from "@/lib/checkins";
import { getForm, getSchedule, listCheckins, listFeedback, myTrainerId, submitCheckin } from "@/lib/checkins-data";
import { useLoad } from "@/lib/useLoad";

const fmtDay = (day: string) => dayStart(day).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" });

/** Client: fill in the check-in that's due, and look back at past ones with the trainer's feedback. */
export default function ClientCheckinPage() {
  const { user } = useAuth();
  const { data, error, loading, reload, setData } = useLoad(async () => {
    if (!user) return null;
    const [trainerId, schedule, checkins] = await Promise.all([myTrainerId(user.id), getSchedule(user.id), listCheckins(user.id)]);
    const [form, feedback] = await Promise.all([schedule ? getForm(schedule.form_id) : null, listFeedback(checkins.map((c) => c.id))]);
    return { trainerId, schedule, checkins, form, feedback };
  }, [user?.id]);
  const [openId, setOpenId] = useState<string | null>(null);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !user) return <Spinner />;
  const { trainerId, schedule, checkins, form, feedback } = data;
  if (!trainerId)
    return (
      <>
        <PageHeader title={tr`Check-in`} back="/trainer" />
        <EmptyState title={tr`No trainer yet`} body={tr`Check-ins start once a trainer adds you as a client.`} />
      </>
    );

  const st = checkinStatus(schedule, new Date(), Object.fromEntries(checkins.map((c) => [c.due_on, c.status])));
  const current = st.dueOn ? (checkins.find((c) => c.due_on === st.dueOn) ?? null) : null;
  const canFill = !!form && !!schedule && (st.state === "open" || st.state === "overdue" || st.state === "submitted");
  const past = checkins.filter((c) => !(canFill && c.id === current?.id));

  return (
    <>
      <PageHeader title={tr`Check-in`} subtitle={statusText(st)} back="/trainer" />
      <div className="flex flex-col gap-8 pb-10">
        {canFill ? (
          <FillForm
            key={`${st.dueOn}-${current?.id ?? "new"}`}
            form={form!}
            dueOn={st.dueOn!}
            overdue={st.state === "overdue"}
            existing={current}
            onSave={async (answers) => {
              const saved = await submitCheckin({ existingId: current?.id ?? null, clientId: user.id, trainerId, formId: form!.id, dueOn: st.dueOn!, answers });
              setData({ ...data, checkins: [saved, ...checkins.filter((c) => c.id !== saved.id)].sort((a, b) => (a.due_on < b.due_on ? 1 : -1)) });
            }}
          />
        ) : st.state === "off" ? (
          <EmptyState title={tr`No check-ins scheduled`} body={tr`Your trainer hasn't set up check-ins for you yet.`} action={<LinkButton href="/trainer">{tr`Back`}</LinkButton>} />
        ) : st.state === "reviewed" ? (
          <p className="text-sm text-muted">{tr`This one is reviewed. See the feedback below.`}</p>
        ) : (
          <p className="text-sm text-muted">{tr`Nothing to fill in right now. ${statusText(st)}.`}</p>
        )}

        <section>
          <h2 className="label mb-0 border-b border-line pb-2">{tr`Past check-ins`}</h2>
          {past.length === 0 ? (
            <p className="py-3 text-sm text-muted">{tr`None yet.`}</p>
          ) : (
            <ul>
              {past.map((c) => {
                const fb = feedback.filter((f) => f.checkin_id === c.id);
                const open = openId === c.id;
                return (
                  <li key={c.id} className="border-b border-line">
                    <button type="button" onClick={() => setOpenId(open ? null : c.id)} aria-expanded={open} className="flex min-h-[60px] w-full items-center gap-3 text-left">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[16px] font-semibold text-ink">{fmtDay(c.due_on)}</span>
                        <span className="mt-0.5 block text-[12.5px] text-muted">
                          {c.status === "reviewed" ? tr`Reviewed` : tr`Sent`}
                          {fb.length > 0 && tr` · ${fb.length} feedback`}
                        </span>
                      </span>
                      {fb.length > 0 && <span className="size-2 rounded-full bg-accent" aria-hidden />}
                      <span className="text-dim">{open ? "−" : "+"}</span>
                    </button>
                    {open && (
                      <div className="pb-4">
                        {fb.length > 0 && (
                          <>
                            <p className="label mb-1 text-accent">{tr`From your trainer`}</p>
                            <FeedbackList items={fb} />
                          </>
                        )}
                        <p className="label mb-1 mt-4">{tr`Your answers`}</p>
                        <AnswerList answers={c.answers} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        {canFill && current && feedback.some((f) => f.checkin_id === current.id) && (
          <section>
            <h2 className="label mb-0 border-b border-line pb-2">{tr`Feedback on this one`}</h2>
            <FeedbackList items={feedback.filter((f) => f.checkin_id === current.id)} />
          </section>
        )}
      </div>
    </>
  );
}

function FillForm({
  form,
  dueOn,
  overdue,
  existing,
  onSave,
}: {
  form: CheckinForm;
  dueOn: string;
  overdue: boolean;
  existing: Checkin | null;
  onSave: (answers: ReturnType<typeof buildAnswers>) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, AnswerValue>>(() => (existing ? answersToValues(existing.answers) : {}));
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (id: string, v: AnswerValue) => setValues((x) => ({ ...x, [id]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const ve = validateAnswers(form.questions, values);
    setErrs(ve);
    if (Object.keys(ve).length) return setMsg({ ok: false, text: tr`Some answers need a look.` });
    setBusy(true);
    try {
      await onSave(buildAnswers(form.questions, values));
      setMsg({ ok: true, text: existing ? tr`Updated.` : tr`Sent to your trainer.` });
    } catch (x) {
      setMsg({ ok: false, text: trText((x as Error).message) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <h2 className="label border-b border-line pb-2">
        {form.name} · {fmtDay(dueOn)}
        {overdue && !existing && <span className="ml-2 text-accent">{tr`Late`}</span>}
      </h2>
      {existing && <p className="text-xs text-dim">{tr`Sent. You can change it until your trainer reviews it.`}</p>}
      <ol className="flex flex-col">
        {form.questions.map((q) => (
          <li key={q.id} className="border-b border-line py-4">
            <p className="mb-2 text-[15px] font-semibold text-ink">
              {trText(q.label)}
              {q.required && <span className="text-accent"> *</span>}
            </p>
            <QuestionInput q={q} value={values[q.id] ?? null} onChange={(v) => set(q.id, v)} />
            {errs[q.id] && (
              <p role="alert" className="mt-1 text-xs text-danger">
                {errs[q.id]}
              </p>
            )}
          </li>
        ))}
      </ol>
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? tr`Sending…` : existing ? tr`Update check-in` : tr`Send check-in`}
      </Button>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-accent" : "text-sm text-danger"}>
          {msg.text}
        </p>
      )}
    </form>
  );
}

function QuestionInput({ q, value, onChange }: { q: Question; value: AnswerValue; onChange: (v: AnswerValue) => void }) {
  if (q.type === "scale")
    return (
      <div className="grid grid-cols-10 gap-1" role="radiogroup" aria-label={trText(q.label)}>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            onClick={() => onChange(value === n ? null : n)}
            className={cx("num min-h-11 rounded-lg border text-sm font-semibold", value === n ? "border-accent bg-accent text-accent-ink" : "border-line text-muted")}
          >
            {n}
          </button>
        ))}
      </div>
    );
  if (q.type === "yesno")
    return (
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={trText(q.label)}>
        {[
          [true, tr`Yes`],
          [false, tr`No`],
        ].map(([v, label]) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={value === v}
            onClick={() => onChange(value === v ? null : (v as boolean))}
            className={cx("min-h-11 rounded-lg border text-sm font-semibold", value === v ? "border-accent bg-accent text-accent-ink" : "border-line text-muted")}
          >
            {label as string}
          </button>
        ))}
      </div>
    );
  if (q.type === "number")
    return (
      <input
        className={inputCls}
        type="number"
        inputMode="decimal"
        step="any"
        value={typeof value === "number" ? value : ""}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        aria-label={trText(q.label)}
      />
    );
  return <textarea className={cx(inputCls, "min-h-20 py-3")} maxLength={2000} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} aria-label={trText(q.label)} />;
}
