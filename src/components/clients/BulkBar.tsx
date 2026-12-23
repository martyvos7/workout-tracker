"use client";
import { tr, trText } from "@/lib/i18n";
import { useState } from "react";
import { IconCheck, IconClose } from "@/components/LineIcons";
import { Button, cx, EmptyState, ErrorState, Field, inputCls, LinkButton, Segmented, Sheet, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { WEEKDAYS } from "@/lib/checkins";
import { listFormsSeeded } from "@/lib/checkins-data";
import { labelClients, messageClients, scheduleClients } from "@/lib/labels";
import { assignTemplate, listTemplates } from "@/lib/templates-api";
import { templateSummary, type ProgramTemplate } from "@/lib/templates";
import { refreshChatThreads } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

export interface Picked {
  id: string;
  username: string;
}
type Action = "template" | "checkin" | "message" | "label";
const clientsText = (n: number) => (n === 1 ? tr`${n} client` : tr`${n} clients`);

/** Bar under the client list while selecting, with what can be done to all picked clients at once. */
export function BulkBar({ picked, total, labels, pane, onAll, onClose, onChanged }: { picked: Picked[]; total: number; labels: Record<string, string[]>; pane: boolean; onAll: () => void; onClose: () => void; onChanged: () => void }) {
  const [action, setAction] = useState<Action | null>(null);
  const none = picked.length === 0;
  const titles: Record<Action, string> = {
    template: tr`Give a template`,
    checkin: tr`Set check-ins`,
    message: tr`Message ${clientsText(picked.length)}`,
    label: tr`Groups`,
  };
  const buttons: [Action, string][] = [
    ["template", tr`Template`],
    ["checkin", tr`Check-in`],
    ["message", tr`Message`],
    ["label", tr`Group`],
  ];
  const done = () => {
    setAction(null);
    onChanged();
  };
  return (
    <>
      <div role="toolbar" aria-label={tr`Selected clients`} className={cx("z-40 border-t border-line bg-bg px-4 pt-1", pane ? "sticky bottom-0 -mx-4 pb-3" : "pb-safe fixed inset-x-0 bottom-0")}>
        <div className="mx-auto max-w-2xl">
          <div className="flex min-h-11 items-center gap-3">
            <button type="button" onClick={onClose} aria-label={tr`Stop selecting`} className="-ml-2 grid size-11 place-items-center rounded-full text-muted">
              <IconClose className="size-5" />
            </button>
            <span aria-live="polite" className="num min-w-0 flex-1 truncate font-semibold">{tr`${picked.length} selected`}</span>
            <button type="button" onClick={onAll} className="min-h-11 text-sm font-semibold text-accent">
              {picked.length === total && !none ? tr`Select none` : tr`Select all ${total}`}
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1.5 pb-2">
            {buttons.map(([a, label]) => (
              <button key={a} type="button" disabled={none} onClick={() => setAction(a)} className="min-h-11 truncate rounded-xl border border-line bg-surface-2 px-1 text-[13px] font-semibold text-ink disabled:opacity-40">
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <Sheet open={!!action} onClose={() => setAction(null)} title={action ? titles[action] : ""}>
        {action === "template" && <GiveTemplate picked={picked} onDone={done} />}
        {action === "checkin" && <SetCheckins picked={picked} onDone={done} />}
        {action === "message" && <SendMessage picked={picked} onDone={done} />}
        {action === "label" && <SetLabels picked={picked} labels={labels} onChanged={onChanged} />}
      </Sheet>
    </>
  );
}

function Problem({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="text-sm text-danger">
      {text}
    </p>
  ) : null;
}

function Finished({ text, onDone }: { text: string; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-4 pb-2">
      <p role="status" className="text-[15px] text-ink">
        {text}
      </p>
      <Button variant="primary" onClick={onDone}>
        {tr`Done`}
      </Button>
    </div>
  );
}

function GiveTemplate({ picked, onDone }: { picked: Picked[]; onDone: () => void }) {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => listTemplates(user!.id), [user?.id]);
  const [choice, setChoice] = useState<ProgramTemplate | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  // Who is still to get it: after a failure "Try again" must not give it twice to the others.
  const [left, setLeft] = useState(picked);
  const [failed, setFailed] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);

  const give = async () => {
    if (!choice) return;
    setFailed(null);
    setProgress(0);
    const queue = [...left];
    const missed: Picked[] = [];
    let problem = "";
    let n = 0;
    const worker = async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        try {
          await assignTemplate(choice.id, c.id);
        } catch (e) {
          missed.push(c);
          problem = trText((e as Error).message);
        }
        setProgress(++n);
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    setProgress(null);
    setLeft(missed);
    if (missed.length) setFailed(tr`${clientsText(missed.length)} didn't get it: ${problem}`);
    else setFinished(true);
  };

  if (finished) return <Finished text={tr`“${choice!.name}” is now in the plan of ${clientsText(picked.length)}.`} onDone={onDone} />;
  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data?.length) return <EmptyState title={tr`No templates yet`} action={<LinkButton href="/clients/templates">{tr`Go to Templates`}</LinkButton>} />;
  const started = left.length < picked.length || progress !== null;
  return (
    <div className="flex flex-col gap-4 pb-2">
      <p className="text-sm text-muted">{tr`Each of them gets a new split with these days. Their current plan stays as it is.`}</p>
      <div role="radiogroup" aria-label={tr`Template`} className="divide-y divide-line border-y border-line">
        {data.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={choice?.id === t.id} disabled={started} onClick={() => setChoice(t)} className="flex min-h-14 w-full items-center gap-3 py-2 text-left">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{t.name}</span>
              <span className="num block truncate text-[12.5px] text-muted">{templateSummary(t.data)}</span>
            </span>
            <IconCheck className={choice?.id === t.id ? "text-accent" : "invisible"} />
          </button>
        ))}
      </div>
      <Problem text={failed} />
      <Button variant="primary" disabled={!choice || progress !== null} onClick={() => void give()}>
        {progress !== null ? tr`${progress} of ${left.length} done` : failed ? tr`Try again` : tr`Give to ${clientsText(left.length)}`}
      </Button>
    </div>
  );
}

function SetCheckins({ picked, onDone }: { picked: Picked[]; onDone: () => void }) {
  const { user } = useAuth();
  const { data: forms, error, loading, reload } = useLoad(() => listFormsSeeded(user!.id), [user?.id]);
  const [formId, setFormId] = useState<string | null>(null);
  const [frequency, setFrequency] = useState<"weekly" | "daily">("weekly");
  const [weekday, setWeekday] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  if (finished) return <Finished text={tr`Check-ins are set for ${clientsText(picked.length)}.`} onDone={onDone} />;
  if (loading && !forms) return <Spinner />;
  if (error && !forms) return <ErrorState error={error} onRetry={reload} />;
  const form = formId ?? forms?.[0]?.id;
  const save = async () => {
    if (!form || !user) return;
    setErr(null);
    setBusy(true);
    try {
      await scheduleClients(picked.map((p) => p.id), { trainer_id: user.id, form_id: form, frequency, weekday: frequency === "weekly" ? weekday : null, window_hours: 48, active: true });
      setFinished(true);
    } catch (e) {
      setErr(trText((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4 pb-2">
      <p className="text-sm text-muted">{tr`Replaces the check-in schedule they have now. They get 48 hours to fill it in.`}</p>
      <Field label={tr`Form`}>
        <select className={inputCls} value={form} onChange={(e) => setFormId(e.target.value)}>
          {forms?.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </Field>
      <Segmented
        label={tr`How often`}
        value={frequency}
        onChange={setFrequency}
        options={[
          { value: "weekly", label: tr`Weekly` },
          { value: "daily", label: tr`Daily` },
        ]}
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
      <Problem text={err} />
      <Button variant="primary" disabled={busy || !form} onClick={() => void save()}>
        {busy ? tr`Saving…` : tr`Set for ${clientsText(picked.length)}`}
      </Button>
    </div>
  );
}

function SendMessage({ picked, onDone }: { picked: Picked[]; onDone: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  if (sent !== null) return <Finished text={tr`Sent to ${clientsText(sent)}.`} onDone={onDone} />;
  const send = async () => {
    setErr(null);
    setBusy(true);
    try {
      setSent(await messageClients(picked.map((p) => p.id), text));
      void refreshChatThreads();
    } catch (e) {
      setErr(trText((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4 pb-2">
      <p className="text-sm text-muted">{tr`Each of them gets it in their own chat with you. They don't see who else got it.`}</p>
      <textarea className={cx(inputCls, "min-h-28 py-3")} value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder={tr`Write a message`} aria-label={tr`Message`} />
      <Problem text={err} />
      <Button variant="primary" disabled={busy || !text.trim()} onClick={() => void send()}>
        {busy ? tr`Sending…` : tr`Send to ${clientsText(picked.length)}`}
      </Button>
    </div>
  );
}

function SetLabels({ picked, labels, onChanged }: { picked: Picked[]; labels: Record<string, string[]>; onChanged: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const known = [...new Set(Object.values(labels).flat())].sort((a, b) => a.localeCompare(b));
  const set = async (label: string, on: boolean) => {
    setErr(null);
    setBusy(true);
    try {
      await labelClients(picked.map((p) => p.id), label, on);
      setName("");
      onChanged();
    } catch (e) {
      setErr(trText((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4 pb-2">
      <p className="text-sm text-muted">{tr`Only you see groups. A client can be in several.`}</p>
      {known.length > 0 && (
        <ul className="divide-y divide-line border-y border-line">
          {known.map((l) => {
            const n = picked.filter((p) => labels[p.id]?.includes(l)).length;
            const all = n === picked.length;
            return (
              <li key={l}>
                <button type="button" role="checkbox" aria-checked={all ? true : n ? "mixed" : false} disabled={busy} onClick={() => void set(l, !all)} className="flex min-h-14 w-full items-center gap-3 text-left">
                  <span className="min-w-0 flex-1 truncate font-semibold">{l}</span>
                  {n > 0 && !all && <span className="num text-[13px] text-muted">{tr`${n} of ${picked.length}`}</span>}
                  <IconCheck className={all ? "text-accent" : "invisible"} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void set(name, true);
        }}
      >
        <div className="min-w-0 flex-1">
          <Field label={tr`New group`}>
            <input className={inputCls} value={name} maxLength={24} onChange={(e) => setName(e.target.value)} placeholder={tr`e.g. Online`} autoComplete="off" />
          </Field>
        </div>
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
          {tr`Add`}
        </Button>
      </form>
      <Problem text={err} />
    </div>
  );
}
