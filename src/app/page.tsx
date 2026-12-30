"use client";
import { tr, trText, trExercise, locale } from "@/lib/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Button, cx, EmptyState, ErrorState, LinkButton, Logo, Segmented, Sheet, Spinner, StaleBanner } from "@/components/ui";
import { FriendsButton } from "@/components/FriendsButton";
import { CoachingTodo } from "@/components/CoachingTodo";
import { TodayBody } from "@/components/tracking/TodayBody";
import { useAuth } from "@/lib/auth";
import { cached, fetchInProgress, getExercises, getPlanTree, getSessions, type LoadMode, type PlanTree } from "@/lib/data";
import { fmtDate, fmtDateLong, relativeDays, weekStart } from "@/lib/dates";
import { isoWeekday, nextUp, weekdayName } from "@/lib/schedule";
import { fmtWeight, fmtVolume } from "@/lib/units";
import { shareScores } from "@/lib/share-scores";
import { useLoad } from "@/lib/useLoad";
import { deloadAdvice } from "@/lib/deload";
import { autoFinishIfStale, closedHere, dropIfTrainerDiscarded, getActiveId, loadLocal, startSession } from "@/lib/workout";

type Day = PlanTree["splits"][number]["days"][number];

/** The workout in progress: prefer the copy on this phone (works offline), else ask the server. */
async function findActive(userId: string, mode: LoadMode): Promise<{ id: string; name: string; started_at: string } | null> {
  const localId = await getActiveId(userId);
  if (localId) {
    const l = await loadLocal(userId, localId);
    if (l?.session.status === "in_progress") {
      const active = { id: l.session.id, name: l.session.name, started_at: l.session.started_at };
      if (mode === "saved") return active;
      // Forgotten workout (3h since the last set): close it instead of offering Resume.
      if (!(await autoFinishIfStale(userId, l)) && !(await dropIfTrainerDiscarded(userId, localId))) return active;
    }
  }
  const remote = await cached("in-progress", fetchInProgress, mode).catch(() => null);
  // Finished or discarded here, but the server hasn't heard yet: don't offer to resume it.
  if (!remote?.data || (await closedHere(userId, remote.data.id))) return null;
  return remote.data;
}

export default function TodayPage() {
  const { user, profile, updateProfile } = useAuth();
  const router = useRouter();
  const [picker, setPicker] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  // null = follow the deload week; true/false = picked in the sheet.
  const [pickDeload, setPickDeload] = useState<boolean | null>(null);
  // Declining a deload suggestion snoozes it for a week (per device).
  const snoozeKey = user ? `deload-snooze:${user.id}` : null;
  const [snoozedUntil, setSnoozedUntil] = useState<number>(() => (snoozeKey && typeof localStorage !== "undefined" ? Number(localStorage.getItem(snoozeKey) ?? 0) : 0));
  function declineDeload() {
    const until = Date.now() + 7 * 86400000;
    if (snoozeKey) localStorage.setItem(snoozeKey, String(until));
    setSnoozedUntil(until);
  }

  const { data, error, loading, stale, reload, latest } = useLoad(
    async (mode) => {
      const [plan, sessions, exercises, active] = await Promise.all([getPlanTree(mode), getSessions(80, mode), getExercises(mode), findActive(user!.id, mode)]);
      return { data: { plan: plan.data, sessions: sessions.data, exercises: exercises.data, active }, stale: plan.stale || sessions.stale };
    },
    [user?.id],
    { savedFirst: true },
  );

  // Friends see my scores while Workout ratings is on.
  const sharing = !!profile?.show_ratings;
  useEffect(() => {
    if (sharing && data && !loading && !stale && !error) void shareScores(data.sessions).catch(() => {});
  }, [sharing, data, loading, stale, error]);

  const deloadUntil = profile?.deload_until ? Date.parse(profile.deload_until) : 0;
  const inDeloadWeek = deloadUntil > Date.now();
  async function acceptDeload(day: Day & { splitName: string }) {
    try {
      await updateProfile({ deload_until: new Date(Date.now() + 7 * 86400000).toISOString() });
    } catch {
      setStartError(tr`Couldn't save your deload week. Check your connection and try again.`);
      return;
    }
    await start(day, true);
  }
  const advice = useMemo(() => (data && profile?.show_deload !== false ? deloadAdvice(data.sessions) : null), [data, profile?.show_deload]);

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !profile) return null;

  const { plan, sessions, active, exercises } = data;
  const splits = plan.splits.filter((s) => !s.archived_at);
  const allDays: (Day & { splitName: string })[] = splits.flatMap((s) => s.days.filter((d) => !d.archived_at).map((d) => ({ ...d, splitName: s.name })));
  const completed = sessions.filter((s) => s.status === "completed");
  const last = completed[0];

  // The day Today suggests (see schedule.ts). Any day can still be chosen.
  const up = nextUp(plan.splits, completed);
  const next: (Day & { splitName: string }) | undefined = up ? { ...up.day, splitName: up.split.name } : undefined;
  const whenNext = !up?.inDays ? null : up.inDays === 1 ? tr`Tomorrow` : weekdayName(((isoWeekday(new Date()) - 1 + up.inDays) % 7) + 1);
  // In the sheet, the split being followed comes first.
  const pickDays = [...allDays].sort((a, b) => Number(b.split_id === up?.split.id) - Number(a.split_id === up?.split.id));

  async function start(day: (Day & { splitName: string }) | null, deload = false) {
    if (!user || !profile) return;
    setStarting(day?.id ?? "free");
    setStartError(null);
    try {
      // The screen may still show the saved copy: start from the newest plan, and never next to a running workout.
      const now = loading ? await latest() : null;
      const fresh = day && now?.plan.splits.flatMap((s) => s.days).find((d) => d.id === day.id);
      if (now?.active || (day && now && !fresh)) return setStarting(null);
      const id = await startSession({
        userId: user.id,
        profile,
        name: day ? day.name : tr`Wing it`,
        splitId: day?.split_id ?? null,
        dayId: day?.id ?? null,
        planned: (fresh || day)?.planned ?? [],
        exercises: now?.exercises ?? exercises,
        deload,
      });
      router.push(`/workout?id=${id}`);
    } catch (e) {
      setStartError(trText((e as Error).message));
      setStarting(null);
    }
  }

  const weeks = new Map<string, number>();
  completed.forEach((s) => weeks.set(weekStart(s.started_at), (weeks.get(weekStart(s.started_at)) ?? 0) + 1));
  const thisWeek = weeks.get(weekStart(new Date().toISOString())) ?? 0;
  // "Week N · Day N": training weeks since the first workout, and which session of this week you're on.
  const firstWorkout = completed.length ? completed.reduce((a, s) => (s.started_at < a ? s.started_at : a), completed[0].started_at) : null;
  const trainingWeek = firstWorkout ? Math.round((new Date(weekStart(new Date().toISOString())).getTime() - new Date(weekStart(firstWorkout)).getTime()) / (7 * 86400000)) + 1 : 0;
  const trainedToday = completed.some((s) => new Date(s.started_at).toDateString() === new Date().toDateString());
  const trainingDay = Math.max(1, thisWeek + (trainedToday ? 0 : 1));
  const last28 = completed.filter((s) => Date.now() - new Date(s.started_at).getTime() < 28 * 86400000).length;

  // Week strip (Mon–Sun) marking days with a completed session.
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const doneDays = new Set(completed.map((s) => new Date(s.started_at).toDateString()));
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return { date: d, isToday: d.getTime() === today.getTime(), done: doneDays.has(d.toDateString()) };
  });

  // Last weight used per exercise (top completed working set of the most recent session that had it).
  const lastWeight = new Map<string, number>();
  for (const s of completed) {
    if (s.is_deload) continue; // show normal working weights, like the engine does
    for (const e of s.exercises) {
      if (lastWeight.has(e.exercise_id)) continue;
      const w = e.sets.filter((x) => x.is_completed && x.set_type === "working").reduce((m, x) => Math.max(m, x.weight_kg), 0);
      if (w > 0) lastWeight.set(e.exercise_id, w);
    }
  }
  const nextSplitDays = next ? splits.find((s) => s.id === next!.split_id)?.days.filter((d) => !d.archived_at) ?? [] : [];
  const nextIndex = next ? nextSplitDays.findIndex((d) => d.id === next!.id) : -1;
  const nextSets = next ? next.planned.reduce((a, p) => a + p.target_sets, 0) : 0;
  const lastOfNext = next ? completed.find((s) => s.workout_day_id === next!.id) : undefined;

  return (
    <>
      <header className="pt-safe sticky top-0 z-20 -mx-4 mb-4 bg-bg px-4">
        <div className="flex min-h-16 items-center gap-3 pb-2 pt-3">
          <Logo align="start" className="[&>span:first-child]:text-[26px]" />
          <div className="ml-auto">
            <FriendsButton />
          </div>
          <div className="text-right leading-tight">
            <h1 className="text-[15px] font-semibold">{new Date().toLocaleDateString(locale("en-AU"), { weekday: "short", day: "numeric", month: "short" }).replace(",", "")}</h1>
            {trainingWeek > 0 && (
              <p className="num text-[12.5px] text-dim">
                {tr`Week ${trainingWeek} · Day ${trainingDay}`}
              </p>
            )}
          </div>
        </div>
      </header>
      <StaleBanner show={stale} />

      <div className="-mx-4 mb-5 flex justify-between border-b border-line px-4 pb-4" aria-hidden>
        {week.map((d) => (
          <div key={d.date.toISOString()} className="w-10 text-center">
            <div className="text-[11px] font-semibold tracking-[0.06em] text-dim">{d.date.toLocaleDateString(locale(), { weekday: "narrow" })}</div>
            <div
              className={cx(
                "num mx-auto mt-1.5 grid size-8 place-items-center rounded-full text-[13px] font-semibold",
                d.isToday ? "bg-ink text-bg" : d.done ? "bg-surface-2 text-ink" : "text-muted",
              )}
            >
              {d.date.getDate()}
            </div>
            <span className={cx("mx-auto mt-1 block size-1 rounded-full", d.done ? "bg-accent" : "bg-transparent")} />
          </div>
        ))}
      </div>

      <CoachingTodo />

      <div className="flex flex-col">
        {active ? (
          <section>
            <p className="label text-accent!">{tr`Workout in progress`}</p>
            <p className="mt-2 text-[40px] font-extrabold leading-none tracking-[-0.04em]">{active.name}</p>
            <LinkButton href={`/workout?id=${active.id}`} variant="primary" size="lg" className="mt-5 w-full">
              {tr`Resume workout`}
              <ArrowIcon />
            </LinkButton>
          </section>
        ) : next ? (
          <section>
            {inDeloadWeek && (
              <div className="mb-6 flex items-center gap-3 border-b border-line pb-5">
                <div className="min-w-0 flex-1">
                  <p className="label text-accent!">{tr`Deload week`}</p>
                  <p className="mt-1 text-[13.5px] text-muted">
                    {tr`Every workout is lighter until ${new Date(deloadUntil).toLocaleDateString(locale("en-AU"), { weekday: "long" })}. 1–2 sets, 75–80% weight, 4–5 reps in reserve.`}
                  </p>
                </div>
                <Button size="sm" onClick={() => void updateProfile({ deload_until: null }).catch(() => {})}>
                  {tr`End early`}
                </Button>
              </div>
            )}
            {!inDeloadWeek && advice && advice.level !== "none" && Date.now() > snoozedUntil && (
              <div className="mb-6 border-b border-line pb-5">
                <p className="label text-accent!">{advice.level === "overdue" ? tr`Deload recommended` : tr`Deload suggested`}</p>
                <p className="mt-1.5 text-[22px] font-bold leading-tight tracking-[-0.02em]">{tr`Take a deload week?`}</p>
                <ul className="mt-2.5 flex flex-col gap-1">
                  {advice.reasons.map((r) => (
                    <li key={r} className="flex items-baseline gap-2 text-[13.5px] text-muted">
                      <span className="size-1.5 shrink-0 translate-y-[-1px] rounded-full bg-accent" aria-hidden />
                      {r}
                    </li>
                  ))}
                </ul>
                <p className="mt-2.5 text-[12.5px] leading-relaxed text-dim">{tr`1–2 sets per exercise at 75–80% weight, 4–5 reps in reserve, never to failure. 7 days, then your progress picks up right where you left off.`}</p>
                <div className="mt-3.5 grid grid-cols-2 gap-2">
                  <Button variant="primary" disabled={!!starting} onClick={() => acceptDeload(next!)}>
                    {starting === next.id ? tr`Starting…` : tr`Start deload week`}
                  </Button>
                  <Button disabled={!!starting} onClick={declineDeload}>
                    {tr`Not now`}
                  </Button>
                </div>
              </div>
            )}
            {up?.restDay && (
              <div className="mb-6 border-b border-line pb-5">
                <p className="label text-accent!">{tr`Rest day`}</p>
                <p className="mt-1 text-[13.5px] text-muted">{tr`Nothing planned today. You can still start any workout.`}</p>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-2">
              <p className="label truncate">
                {up?.inDays === 0 ? tr`Today` : last || whenNext ? tr`Up next` : tr`Start here`}
                {whenNext && ` · ${whenNext}`} · {next.splitName}
              </p>
              {nextIndex >= 0 && nextSplitDays.length > 1 && (
                <span className="num shrink-0 rounded-full border border-line px-2.5 py-1 text-[11px] font-semibold text-muted">
                  {tr`Day ${nextIndex + 1} of ${nextSplitDays.length}`}
                </span>
              )}
            </div>
            <p className="mt-2 text-[40px] font-extrabold leading-none tracking-[-0.04em]">{next.name}</p>
            <p className="num mt-2.5 text-[13px] text-muted">
              {next.planned.length === 1 ? tr`${next.planned.length} exercise` : tr`${next.planned.length} exercises`}
              {nextSets > 0 && (
                <>
                  <span className="mx-1.5 text-dim">·</span>
                  {tr`${nextSets} sets`}
                </>
              )}
              {lastOfNext && (
                <>
                  <span className="mx-1.5 text-dim">·</span>
                  {tr`Last: ${fmtDate(lastOfNext.started_at)}`}
                </>
              )}
            </p>
            {next.planned.length > 0 && (
              <ol className="mt-4 border-t border-line">
                {next.planned.map((p, i) => {
                  const w = lastWeight.get(p.exercise_id);
                  return (
                    <li key={p.id} className="flex min-h-11 items-center gap-3.5 border-b border-line py-2">
                      <span className="num w-4 shrink-0 text-xs font-semibold text-dim">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate text-[15px] font-medium tracking-[-0.01em]">{trExercise(exercises.find((e) => e.id === p.exercise_id)?.name) ?? tr`Exercise`}</span>
                      {w !== undefined && (
                        <span className="num shrink-0 text-[13px] text-muted">
                          <span className="font-semibold text-ink">{fmtWeight(w, profile.preferred_units, false)}</span> {profile.preferred_units}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
            <Button variant="primary" size="lg" className="mt-4 w-full" disabled={!!starting} onClick={() => start(next!, inDeloadWeek)}>
              {starting === next.id ? (
                tr`Starting…`
              ) : (
                <>
                  {tr`Start ${next.name}`}
                  {inDeloadWeek && tr` (deload)`}
                  <ArrowIcon />
                </>
              )}
            </Button>
            <Button className="mt-2.5 w-full" onClick={() => setPicker(true)} disabled={!!starting}>
              {tr`Choose a different day`}
            </Button>
          </section>
        ) : (
          <EmptyState
            title={tr`Build your first plan`}
            body={tr`Create a training split with workout days and exercises, or just wing it.`}
            action={
              <div className="flex w-full flex-col gap-2">
                <LinkButton href="/plan" variant="primary">
                  {tr`Create a plan`}
                </LinkButton>
                <Button onClick={() => start(null, inDeloadWeek)} disabled={!!starting}>
                  {starting === "free" ? tr`Starting…` : tr`Wing it`}
                </Button>
              </div>
            }
          />
        )}
        {!active && next && (
          <button
            onClick={() => start(null, inDeloadWeek)}
            disabled={!!starting}
            className="mt-2.5 flex min-h-14 w-full items-center gap-3.5 rounded-xl border border-line px-4 text-left transition active:scale-[0.99] disabled:opacity-60"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 text-muted" aria-hidden>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                <path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3z" />
              </svg>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">{starting === "free" ? tr`Starting…` : tr`Wing it`}</span>
              <span className="block text-[13px] text-dim">{tr`Empty workout. Add exercises as you go.`}</span>
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-dim" aria-hidden>
              <path d="m9 6 6 6-6 6" />
            </svg>
          </button>
        )}
        {startError && (
          <p role="alert" className="mt-3 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">
            {tr`Couldn't start: ${startError}`}
          </p>
        )}

        {user && !(profile.is_trainer && profile.trainer_mode) && <TodayBody userId={user.id} />}

        {last && (
          <section className="mt-8">
            <div className="flex items-baseline justify-between gap-2">
              <p className="label">{tr`Last session`}</p>
              <Link href={`/history/session?id=${last.id}`} className="-my-2 py-2 text-[13px] font-semibold text-accent">
                {tr`Details`}
              </Link>
            </div>
            <p className="mt-2 text-lg font-bold tracking-tight">{last.name}</p>
            <p className="text-[13px] text-muted">
              {fmtDateLong(last.started_at)} · {relativeDays(last.started_at)}
            </p>
            <div className="mt-3 grid grid-cols-3 divide-x divide-line border-y border-line">
              <Stat label={tr`Exercises`} value={String(last.exercise_count)} />
              <Stat label={tr`Sets`} value={String(last.set_count)} />
              <Stat label={tr`Volume`} value={fmtVolume(last.volume_kg, profile.preferred_units)} />
            </div>
          </section>
        )}

        {completed.length > 0 && (
          <section className="mt-8">
            <p className="label">{tr`Recent activity`}</p>
            <div className="mt-2 grid grid-cols-2 divide-x divide-line border-y border-line">
              <Stat label={tr`This week`} value={String(thisWeek)} />
              <Stat label={tr`Last 4 weeks`} value={String(last28)} />
            </div>
          </section>
        )}
      </div>

      <Sheet
        open={picker}
        onClose={() => {
          setPicker(false);
          setPickDeload(null);
        }} title={tr`Choose a workout`}>
        {allDays.length === 0 ? (
          <EmptyState title={tr`No workout days yet`} action={<LinkButton href="/plan">{tr`Go to Plan`}</LinkButton>} />
        ) : (
          <>
          <div className="mb-3">
            <Segmented
              label={tr`Workout type`}
              value={(pickDeload ?? inDeloadWeek) ? "deload" : "normal"}
              onChange={(v) => setPickDeload(v === "deload")}
              options={[
                { value: "normal", label: tr`Normal` },
                { value: "deload", label: tr`Deload` },
              ]}
            />
            {(pickDeload ?? inDeloadWeek) && <p className="mt-2 text-[12.5px] text-dim">{tr`1–2 sets per exercise at 75–80% weight, 4–5 reps in reserve. Doesn't count against your progress.`}</p>}
          </div>
          <ul className="border-t border-line">
            {pickDays.map((d) => (
              <li key={d.id} className="border-b border-line">
                <button
                  className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left active:opacity-70"
                  onClick={() => {
                    setPicker(false);
                    setPickDeload(null);
                    void start(d, pickDeload ?? inDeloadWeek);
                  }}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-semibold">{d.name}</span>
                    <span className="num block text-[13px] text-muted">
                      {tr`${d.splitName} · ${d.planned.length} exercises`}
                      {!!d.weekdays?.length && (
                        <>
                          {" · "}
                          <span className="capitalize">{[...d.weekdays].sort((a, b) => a - b).map((w) => weekdayName(w, "short")).join(", ")}</span>
                        </>
                      )}
                    </span>
                  </span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-dim" aria-hidden>
                    <path d="m9 6 6 6-6 6" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
          </>
        )}
      </Sheet>
    </>
  );
}

function ArrowIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 py-3 pl-4 first:pl-0">
      <p className="num truncate text-[22px] font-bold leading-tight tracking-[-0.03em]">{value}</p>
      <p className="label mt-0.5 truncate">{label}</p>
    </div>
  );
}
