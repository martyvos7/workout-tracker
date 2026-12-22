"use client";
import { tr, trText, locale } from "@/lib/i18n";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { IconChevronRight } from "@/components/LineIcons";
import { Button, cx, EmptyState, ErrorState, Field, inputCls, LinkButton, PageHeader, Segmented, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { checkinStatus, dayStart, scheduleText, statusText, WEEKDAYS, type Checkin, type CheckinForm, type CheckinSchedule } from "@/lib/checkins";
import { getSchedule, listCheckins, listFormsSeeded, saveSchedule } from "@/lib/checkins-data";
import { listClients } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

export default function ClientCheckinsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <ClientCheckins />
    </Suspense>
  );
}

const fmtDue = (day: string) => dayStart(day).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short", year: "numeric" });

/** Trainer: one client's check-in form, schedule and submissions. */
function ClientCheckins() {
  const id = useSearchParams().get("id");
  const { user } = useAuth();
  const { data, error, loading, reload, setData } = useLoad(async () => {
    if (!user || !id) return null;
    const [clients, forms, schedule, checkins] = await Promise.all([listClients(), listFormsSeeded(user.id), getSchedule(id), listCheckins(id)]);
    return { client: clients.find((c) => c.client_id === id) ?? null, forms, schedule, checkins };
  }, [user?.id, id]);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data?.client || !user || !id) return <EmptyState title={tr`Client not found`} action={<LinkButton href="/clients">{tr`Back to Clients`}</LinkButton>} />;

  const { client, forms, schedule, checkins } = data;
  const st = checkinStatus(schedule, new Date(), Object.fromEntries(checkins.map((c) => [c.due_on, c.status])));
  const waiting = checkins.filter((c) => c.status === "submitted").length;

  return (
    <>
      <PageHeader title={tr`Check-ins`} subtitle={client.username} back={`/clients/view?id=${id}`} />
      <div className="flex flex-col gap-7 pb-8">
        <section>
          <div className="grid grid-cols-2 border-y border-line">
            <div className="py-4">
              <div className="num text-4xl font-bold leading-none tracking-tight">{checkins.length}</div>
              <div className="label mt-2">{tr`Sent`}</div>
            </div>
            <div className="border-l border-line py-4 pl-4">
              <div className={cx("num text-4xl font-bold leading-none tracking-tight", waiting > 0 && "text-accent")}>{waiting}</div>
              <div className="label mt-2">{tr`To review`}</div>
            </div>
          </div>
          <p className="mt-3 text-sm text-muted">{statusText(st)}</p>
        </section>

        <ScheduleEditor
          key={schedule?.updated_at ?? "none"}
          clientId={id}
          trainerId={user.id}
          forms={forms}
          schedule={schedule}
          onSaved={(s) => setData({ ...data, schedule: s })}
        />

        <section>
          <h2 className="label mb-0 border-b border-line pb-2">{tr`Submissions`}</h2>
          {checkins.length === 0 ? (
            <p className="py-4 text-sm text-muted">{tr`Nothing sent yet.`}</p>
          ) : (
            <ul>
              {checkins.map((c) => (
                <SubmissionRow key={c.id} c={c} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

function SubmissionRow({ c }: { c: Checkin }) {
  const reviewed = c.status === "reviewed";
  return (
    <li className="border-b border-line">
      <Link href={`/clients/checkin?id=${c.id}`} className="flex min-h-[64px] items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-semibold text-ink">{fmtDue(c.due_on)}</span>
          <span className="mt-0.5 block truncate text-[12.5px] text-muted">
            {tr`Sent ${new Date(c.submitted_at).toLocaleString(locale(), { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`}
          </span>
        </span>
        <span className={cx("text-[10.5px] font-bold uppercase tracking-[0.08em]", reviewed ? "text-dim" : "rounded-md bg-accent/15 px-1.5 py-0.5 text-accent")}>{reviewed ? tr`Reviewed` : tr`New`}</span>
        <IconChevronRight className="size-4 text-dim" />
      </Link>
    </li>
  );
}

function ScheduleEditor({
  clientId,
  trainerId,
  forms,
  schedule,
  onSaved,
}: {
  clientId: string;
  trainerId: string;
  forms: CheckinForm[];
  schedule: CheckinSchedule | null;
  onSaved: (s: CheckinSchedule) => void;
}) {
  const [formId, setFormId] = useState(schedule?.form_id ?? forms[0]?.id ?? "");
  const [frequency, setFrequency] = useState<"weekly" | "daily">(schedule?.frequency ?? "weekly");
  const [weekday, setWeekday] = useState(schedule?.weekday ?? 1);
  const [hours, setHours] = useState(String(schedule?.window_hours ?? 48));
  const [active, setActive] = useState(schedule?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async () => {
    setMsg(null);
    const h = Number(hours);
    if (!Number.isInteger(h) || h < 1 || h > 168) return setMsg({ ok: false, text: tr`Window must be 1 to 168 hours.` });
    if (!formId) return setMsg({ ok: false, text: tr`Pick a form.` });
    setBusy(true);
    try {
      const s = await saveSchedule({ client_id: clientId, trainer_id: trainerId, form_id: formId, frequency, weekday: frequency === "weekly" ? weekday : null, window_hours: h, active });
      onSaved(s);
      setMsg({ ok: true, text: s.active ? tr`Saved. ${scheduleText(s)}.` : tr`Saved. Check-ins are paused.` });
    } catch (x) {
      setMsg({ ok: false, text: trText((x as Error).message) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <h2 className="label border-b border-line pb-2">{tr`Schedule`}</h2>
      <Field label={tr`Form`}>
        <select className={inputCls} value={formId} onChange={(e) => setFormId(e.target.value)}>
          {forms.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </Field>
      <Link href="/clients/forms" className="-mt-2 text-xs text-muted underline underline-offset-2">
        {tr`Edit forms`}
      </Link>
      <Segmented
        label={tr`How often`}
        value={frequency}
        options={[
          { value: "weekly", label: tr`Weekly` },
          { value: "daily", label: tr`Daily` },
        ]}
        onChange={setFrequency}
      />
      {frequency === "weekly" && (
        <Field label={tr`Due on`}>
          <select className={inputCls} value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
            {WEEKDAYS.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label={tr`Hours to fill in`} hint={tr`From the start of the due day. After that it shows as overdue.`}>
        <input className={inputCls} type="number" inputMode="numeric" min={1} max={168} value={hours} onChange={(e) => setHours(e.target.value)} />
      </Field>
      <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
        <input type="checkbox" className="size-5 accent-accent" checked={active} onChange={(e) => setActive(e.target.checked)} />
        {tr`Check-ins on`}
      </label>
      <Button variant="primary" onClick={() => void save()} disabled={busy}>
        {busy ? tr`Saving…` : schedule ? tr`Save schedule` : tr`Start check-ins`}
      </Button>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-accent" : "text-sm text-danger"}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
