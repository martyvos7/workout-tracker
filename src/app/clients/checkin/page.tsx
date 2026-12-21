"use client";
import { tr, trText, locale } from "@/lib/i18n";
import { poseLabel } from "@/lib/tracking-math";
import { trx } from "@/lib/i18n-jsx";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AnswerList, FeedbackList, VoiceRecorder, type VoiceClip } from "@/components/CheckinParts";
import { Button, cx, EmptyState, ErrorState, inputCls, LinkButton, PageHeader, Spinner } from "@/components/ui";
import { answerText, checkinPeriod, dayStart, type Answer, type Checkin, type CheckinFeedback } from "@/lib/checkins";
import { addFeedback, deleteFeedback, getCheckin, listCheckins, listFeedback, setReviewed } from "@/lib/checkins-data";
import { loadCheckinWeek, readPhotos, type CheckinWeek, type WeekPhoto } from "@/lib/checkin-week";
import { listClients } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

export default function CheckinReviewPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <CheckinReview />
    </Suspense>
  );
}

const fmtDay = (day: string) => dayStart(day).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" });
const kg = (n: number | null) => (n === null ? "—" : n.toFixed(1));
const whole = (n: number | null) => (n === null ? "—" : Math.round(n).toLocaleString());

/** Trainer: review one check-in with the client's week, compare with an earlier one, leave feedback. */
function CheckinReview() {
  const id = useSearchParams().get("id");
  const { data, error, loading, reload, setData } = useLoad(async () => {
    if (!id) return null;
    const c = await getCheckin(id);
    if (!c) return null;
    const [clients, all, feedback, week] = await Promise.all([listClients(), listCheckins(c.client_id), listFeedback([c.id]), loadCheckinWeek(c.client_id, c.due_on)]);
    return { c, username: clients.find((x) => x.client_id === c.client_id)?.username ?? tr`Client`, earlier: all.filter((x) => x.due_on < c.due_on), feedback, week };
  }, [id]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <EmptyState title={tr`Check-in not found`} action={<LinkButton href="/clients">{tr`Back to Clients`}</LinkButton>} />;

  const { c, username, earlier, feedback, week } = data;
  const reviewed = c.status === "reviewed";

  const toggleReviewed = async () => {
    setErr(null);
    setBusy(true);
    try {
      setData({ ...data, c: await setReviewed(c.id, !reviewed) });
    } catch (x) {
      setErr(trText((x as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title={tr`Check-in · ${fmtDay(c.due_on)}`} subtitle={`${username} · ${reviewed ? tr`Reviewed` : tr`Waiting for review`}`} back={`/clients/checkins?id=${c.client_id}`} />
      <div className="flex flex-col gap-8 pb-10">
        <section>
          <h2 className="label border-b border-line pb-2">{tr`Answers`}</h2>
          <AnswerList answers={c.answers} />
          <p className="mt-2 text-xs text-dim">{tr`Sent ${new Date(c.submitted_at).toLocaleString(locale(), { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`}</p>
        </section>

        <WeekSections week={week} />

        {earlier.length > 0 && <Compare current={c} earlier={earlier} currentPhotos={week.photos} />}

        <section>
          <h2 className="label mb-0 border-b border-line pb-2">{tr`Feedback`}</h2>
          <FeedbackList
            items={feedback}
            onDelete={async (f) => {
              setErr(null);
              try {
                await deleteFeedback(f);
                setData({ ...data, feedback: feedback.filter((x) => x.id !== f.id) });
              } catch (x) {
                setErr(trText((x as Error).message));
              }
            }}
          />
          <FeedbackComposer checkin={c} onSent={(f) => setData({ ...data, feedback: [...feedback, f] })} />
        </section>

        <div className="flex flex-col gap-2">
          <Button variant={reviewed ? "secondary" : "primary"} onClick={() => void toggleReviewed()} disabled={busy}>
            {reviewed ? tr`Mark as not reviewed` : tr`Mark reviewed`}
          </Button>
          {reviewed && <p className="text-xs text-dim">{tr`${username} can't change this check-in any more.`}</p>}
          {err && (
            <p role="alert" className="text-sm text-danger">
              {err}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

function WeekSections({ week }: { week: CheckinWeek }) {
  const delta = week.weightAvg !== null && week.prevWeightAvg !== null ? week.weightAvg - week.prevWeightAvg : null;
  const weights = (week.metrics ?? []).map((m) => m.weight_kg);
  const present = weights.filter((w): w is number => w !== null);
  const lo = Math.min(...present);
  const hi = Math.max(...present);
  return (
    <>
      <section>
        <h2 className="label border-b border-line pb-2">
          {tr`Week · ${fmtDay(week.from)} – ${fmtDay(week.to)}`}
        </h2>
        <div className="grid grid-cols-3 border-b border-line">
          <Stat value={kg(week.weightAvg)} unit="kg" label={tr`Avg weight`} />
          <Stat value={delta === null ? "—" : `${delta > 0 ? "+" : ""}${delta.toFixed(1)}`} unit={delta === null ? "" : "kg"} label={tr`vs week before`} className="border-l border-line pl-3" />
          <Stat value={whole(week.stepsAvg)} label={tr`Avg steps`} className="border-l border-line pl-3" />
        </div>
        {present.length > 0 ? (
          <div className="mt-3 flex h-24 items-end gap-1.5" aria-label={tr`Daily weight`}>
            {(week.metrics ?? []).map((m) => {
              const h = m.weight_kg === null ? 0 : hi === lo ? 60 : 20 + ((m.weight_kg - lo) / (hi - lo)) * 80;
              return (
                <div key={m.day} className="flex flex-1 flex-col items-center gap-1">
                  <span className="num text-[10px] text-muted">{m.weight_kg === null ? "" : m.weight_kg.toFixed(1)}</span>
                  <div className={cx("w-full rounded-sm", m.weight_kg === null ? "h-px bg-line" : "bg-accent/70")} style={m.weight_kg === null ? undefined : { height: `${h}%` }} />
                  <span className="text-[10px] text-dim">{dayStart(m.day).toLocaleDateString(locale(), { weekday: "narrow" })}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted">{tr`No weigh-ins this week.`}</p>
        )}
      </section>

      <section>
        <h2 className="label border-b border-line pb-2">{tr`Photos`}</h2>
        <PhotoStrip photos={week.photos} />
      </section>

      <section>
        <h2 className="label mb-0 border-b border-line pb-2">{tr`Training`}</h2>
        {week.sessions.length === 0 ? (
          <p className="py-3 text-sm text-muted">{tr`No workouts this week.`}</p>
        ) : (
          <ul>
            {week.sessions.map((s) => (
              <li key={s.id} className="flex min-h-12 items-center justify-between gap-3 border-b border-line py-2">
                <span className="min-w-0 truncate text-[15px] text-ink">{s.name}</span>
                <span className="shrink-0 text-[12.5px] text-muted">
                  {trx`${new Date(s.started_at).toLocaleDateString(locale(), { weekday: "short", day: "numeric" })} · ${<span className="num">{s.exercises}</span>} ex`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="label mb-0 border-b border-line pb-2">{tr`Nutrition`}</h2>
        {!week.nutrition ? (
          <p className="py-3 text-sm text-muted">{tr`No food logged and no targets set.`}</p>
        ) : (
          <>
            <ul>
              {(
                [
                  [tr`Calories`, "kcal", ""],
                  [tr`Protein`, "protein_g", "g"],
                  [tr`Carbs`, "carbs_g", "g"],
                  [tr`Fat`, "fat_g", "g"],
                ] as const
              ).map(([label, key, unit]) => {
                const target = week.nutrition!.target?.[key] ?? null;
                const avg = week.nutrition!.daysLogged ? week.nutrition!.avg[key] : null;
                return (
                  <li key={key} className="flex min-h-12 items-baseline justify-between gap-3 border-b border-line py-2">
                    <span className="text-[15px] text-ink">{label}</span>
                    <span className="text-[13px] text-muted">
                      <span className="num text-[17px] font-semibold text-ink">{whole(avg)}</span>
                      {unit} / <span className="num">{whole(target)}</span>
                      {unit}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-xs text-dim">
              {week.nutrition.daysLogged === 1 ? trx`Daily average over ${<span className="num">{week.nutrition.daysLogged}</span>} logged day vs target.` : trx`Daily average over ${<span className="num">{week.nutrition.daysLogged}</span>} logged days vs target.`}
            </p>
          </>
        )}
      </section>
    </>
  );
}

function Stat({ value, unit, label, className }: { value: string; unit?: string; label: string; className?: string }) {
  return (
    <div className={cx("py-3", className)}>
      <div className="num text-2xl font-bold leading-none tracking-tight">
        {value}
        {unit && value !== "—" && <span className="ml-0.5 text-sm font-semibold text-muted">{unit}</span>}
      </div>
      <div className="label mt-2">{label}</div>
    </div>
  );
}

function PhotoStrip({ photos }: { photos: WeekPhoto[] | null }) {
  if (!photos || photos.length === 0) return <p className="py-3 text-sm text-muted">{tr`No photos.`}</p>;
  return (
    <div className="mt-3 flex gap-2 overflow-x-auto">
      {photos.map((p) => (
        <figure key={p.id} className="w-28 shrink-0">
          {p.url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.url} alt={`${p.pose ? poseLabel(p.pose) : tr`Photo`} ${p.taken_on}`} className="aspect-[3/4] w-full rounded-lg border border-line object-cover" />
          ) : (
            <div className="grid aspect-[3/4] w-full place-items-center rounded-lg border border-line text-xs text-dim">{tr`Can't load`}</div>
          )}
          <figcaption className="mt-1 truncate text-[11px] text-muted">{[p.pose && poseLabel(p.pose), fmtDay(p.taken_on)].filter(Boolean).join(" · ")}</figcaption>
        </figure>
      ))}
    </div>
  );
}

/** Side-by-side answers and photos with an earlier check-in. */
function Compare({ current, earlier, currentPhotos }: { current: Checkin; earlier: Checkin[]; currentPhotos: WeekPhoto[] | null }) {
  const [otherId, setOtherId] = useState(earlier[0].id);
  const other = earlier.find((x) => x.id === otherId) ?? earlier[0];
  const { data: otherPhotos, loading } = useLoad(() => {
    const p = checkinPeriod(other.due_on);
    return readPhotos(other.client_id, p.from, p.to);
  }, [other.id]);
  const byId = new Map<string, Answer>(other.answers.map((a) => [a.id, a]));
  const rows = current.answers.map((a) => ({ label: trText(a.label), now: a, then: byId.get(a.id) ?? null }));
  return (
    <section>
      <h2 className="label border-b border-line pb-2">{tr`Compare`}</h2>
      <select className={cx(inputCls, "mt-3")} value={other.id} onChange={(e) => setOtherId(e.target.value)} aria-label={tr`Compare with`}>
        {earlier.map((x) => (
          <option key={x.id} value={x.id}>
            {fmtDay(x.due_on)}
          </option>
        ))}
      </select>
      <div className="mt-3 grid grid-cols-[1fr_auto_auto] gap-x-4 border-b border-line pb-2 text-right">
        <span />
        <span className="label">{fmtDay(other.due_on)}</span>
        <span className="label text-ink">{fmtDay(current.due_on)}</span>
      </div>
      <ul>
        {rows.map((r) => (
          <li key={r.now.id} className="grid grid-cols-[1fr_auto_auto] items-baseline gap-x-4 border-b border-line py-2">
            <span className="min-w-0 text-[13px] text-muted">{r.label}</span>
            <span className={cx("max-w-[7rem] text-right text-sm text-muted", r.now.type !== "text" && "num")}>{r.then ? answerText(r.then) : "—"}</span>
            <span className={cx("max-w-[7rem] text-right text-sm text-ink", r.now.type !== "text" && "num font-semibold")}>{answerText(r.now)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div>
          <p className="label mb-1">{fmtDay(other.due_on)}</p>
          {loading ? <Spinner label={tr`Photos`} /> : <PhotoStrip photos={otherPhotos ?? null} />}
        </div>
        <div>
          <p className="label mb-1 text-ink">{fmtDay(current.due_on)}</p>
          <PhotoStrip photos={currentPhotos} />
        </div>
      </div>
    </section>
  );
}

function FeedbackComposer({ checkin, onSent }: { checkin: Checkin; onSent: (f: CheckinFeedback) => void }) {
  const [body, setBody] = useState("");
  const [clip, setClip] = useState<VoiceClip | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    if (!body.trim() && !clip) return;
    setErr(null);
    setBusy(true);
    try {
      const f = await addFeedback({ checkinId: checkin.id, clientId: checkin.client_id, body, voice: clip });
      if (clip) URL.revokeObjectURL(clip.url);
      setBody("");
      setClip(null);
      onSent(f);
    } catch (x) {
      setErr(trText((x as Error).message));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-4 flex flex-col gap-3">
      <textarea className={cx(inputCls, "min-h-24 py-3")} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} placeholder={tr`Write feedback`} aria-label={tr`Feedback`} />
      <VoiceRecorder clip={clip} onClip={setClip} />
      <Button variant="primary" onClick={() => void send()} disabled={busy || (!body.trim() && !clip)}>
        {busy ? tr`Sending…` : tr`Send feedback`}
      </Button>
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
    </div>
  );
}
