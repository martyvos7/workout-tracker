"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, EmptyState, ErrorState, LinkButton, PageHeader, Sheet, Spinner, StaleBanner } from "@/components/ui";
import { FriendsButton } from "@/components/FriendsButton";
import { useAuth } from "@/lib/auth";
import { cached, fetchInProgress, getExercises, getPlanTree, getSessions, type PlanTree } from "@/lib/data";
import { fmtDateLong, relativeDays, weekStart } from "@/lib/dates";
import { fmtWeight, fmtVolume } from "@/lib/units";
import { useLoad } from "@/lib/useLoad";
import { getActiveId, loadLocal, startSession } from "@/lib/workout";

type Day = PlanTree["splits"][number]["days"][number];

export default function TodayPage() {
  const { user, profile } = useAuth();
  const router = useRouter();
  const [picker, setPicker] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);

  const { data, error, loading, stale, reload } = useLoad(async () => {
    const [plan, sessions, exercises] = await Promise.all([getPlanTree(), getSessions(30), getExercises()]);
    // Active workout: prefer the local copy (works offline), else ask the server.
    let active: { id: string; name: string; started_at: string } | null = null;
    const localId = await getActiveId(user!.id);
    if (localId) {
      const l = await loadLocal(user!.id, localId);
      if (l && l.session.status === "in_progress") active = { id: l.session.id, name: l.session.name, started_at: l.session.started_at };
    }
    if (!active) {
      const remote = await cached("in-progress", fetchInProgress).catch(() => ({ data: null, stale: true }));
      if (remote.data) active = remote.data;
    }
    return { data: { plan: plan.data, sessions: sessions.data, exercises: exercises.data, active }, stale: plan.stale || sessions.stale };
  }, [user?.id]);

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !profile) return null;

  const { plan, sessions, active, exercises } = data;
  const splits = plan.splits.filter((s) => !s.archived_at);
  const allDays: (Day & { splitName: string })[] = splits.flatMap((s) => s.days.filter((d) => !d.archived_at).map((d) => ({ ...d, splitName: s.name })));
  const completed = sessions.filter((s) => s.status === "completed");
  const last = completed[0];

  // Next scheduled day = the one after the last completed day in its split (wrapping). Any day can still be chosen.
  let next: (Day & { splitName: string }) | undefined;
  if (last?.workout_day_id) {
    const split = splits.find((s) => s.days.some((d) => d.id === last.workout_day_id));
    if (split) {
      const days = split.days.filter((d) => !d.archived_at);
      const i = days.findIndex((d) => d.id === last.workout_day_id);
      const d = days[(i + 1) % days.length];
      if (d) next = { ...d, splitName: split.name };
    }
  }
  next ??= allDays[0];

  async function start(day: (Day & { splitName: string }) | null) {
    if (!user || !profile) return;
    setStarting(day?.id ?? "free");
    setStartError(null);
    try {
      const id = await startSession({
        userId: user.id,
        profile,
        name: day ? day.name : "Wing it",
        splitId: day?.split_id ?? null,
        dayId: day?.id ?? null,
        planned: day?.planned ?? [],
        exercises,
      });
      router.push(`/workout?id=${id}`);
    } catch (e) {
      setStartError((e as Error).message);
      setStarting(null);
    }
  }

  const weeks = new Map<string, number>();
  completed.forEach((s) => weeks.set(weekStart(s.started_at), (weeks.get(weekStart(s.started_at)) ?? 0) + 1));
  const thisWeek = weeks.get(weekStart(new Date().toISOString())) ?? 0;
  const last28 = completed.filter((s) => Date.now() - new Date(s.started_at).getTime() < 28 * 86400000).length;

  return (
    <>
      <PageHeader title="Today" subtitle={new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })} action={<FriendsButton />} />
      <StaleBanner show={stale} />
      <div className="flex flex-col gap-4">
        {active ? (
          <Card className="border-accent/40 bg-accent/10">
            <p className="text-sm font-semibold text-accent">Workout in progress</p>
            <p className="mt-1 text-2xl font-bold">{active.name}</p>
            <LinkButton href={`/workout?id=${active.id}`} variant="primary" size="lg" className="mt-4 w-full">
              Resume workout
            </LinkButton>
          </Card>
        ) : next ? (
          <Card>
            <p className="text-sm font-semibold text-muted">{last ? "Up next" : "Start here"} · {next.splitName}</p>
            <p className="mt-1 text-3xl font-bold tracking-tight">{next.name}</p>
            <p className="mt-1 text-sm text-muted">
              {next.planned.length} exercise{next.planned.length === 1 ? "" : "s"}
              {next.planned.length > 0 && <> · {next.planned.slice(0, 3).map((p) => exercises.find((e) => e.id === p.exercise_id)?.name).filter(Boolean).join(", ")}{next.planned.length > 3 ? "…" : ""}</>}
            </p>
            <Button variant="primary" size="lg" className="mt-4 w-full" disabled={!!starting} onClick={() => start(next!)}>
              {starting === next.id ? "Starting…" : "Start workout"}
            </Button>
            <Button className="mt-2 w-full" onClick={() => setPicker(true)} disabled={!!starting}>
              Choose a different day
            </Button>
          </Card>
        ) : (
          <EmptyState
            title="Build your first plan"
            body="Create a training split with workout days and exercises, or just wing it."
            action={
              <div className="flex w-full flex-col gap-2">
                <LinkButton href="/plan" variant="primary">
                  Create a plan
                </LinkButton>
                <Button onClick={() => start(null)} disabled={!!starting}>
                  {starting === "free" ? "Starting…" : "Wing it"}
                </Button>
              </div>
            }
          />
        )}
        {!active && next && (
          <button
            onClick={() => start(null)}
            disabled={!!starting}
            className="flex min-h-20 w-full items-center gap-4 rounded-3xl border border-line bg-surface px-5 text-left active:scale-[0.99] disabled:opacity-60"
          >
            <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#ff6b5e] to-[#c1121f] text-2xl" aria-hidden>
              ⚡
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-bold">{starting === "free" ? "Starting…" : "Wing it"}</span>
              <span className="block text-sm text-muted">Empty workout. Add exercises as you go.</span>
            </span>
            <span className="text-2xl text-muted" aria-hidden>
              ›
            </span>
          </button>
        )}
        {startError && (
          <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
            Couldn&apos;t start: {startError}
          </p>
        )}

        {last && (
          <Card>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-semibold text-muted">Last session</p>
              <Link href={`/history/session?id=${last.id}`} className="text-sm font-semibold text-accent">
                Details
              </Link>
            </div>
            <p className="mt-1 text-lg font-bold">{last.name}</p>
            <p className="text-sm text-muted">
              {fmtDateLong(last.started_at)} · {relativeDays(last.started_at)}
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <Stat label="Exercises" value={String(last.exercise_count)} />
              <Stat label="Sets" value={String(last.set_count)} />
              <Stat label="Volume" value={fmtVolume(last.volume_kg, profile.preferred_units)} />
            </div>
          </Card>
        )}

        {completed.length > 0 && (
          <Card>
            <p className="text-sm font-semibold text-muted">Recent activity</p>
            <div className="mt-2 flex gap-6">
              <div>
                <p className="num text-2xl font-bold">{thisWeek}</p>
                <p className="text-xs text-muted">this week</p>
              </div>
              <div>
                <p className="num text-2xl font-bold">{last28}</p>
                <p className="text-xs text-muted">last 4 weeks</p>
              </div>
            </div>
          </Card>
        )}
      </div>

      <Sheet open={picker} onClose={() => setPicker(false)} title="Choose a workout">
        {allDays.length === 0 ? (
          <EmptyState title="No workout days yet" action={<LinkButton href="/plan">Go to Plan</LinkButton>} />
        ) : (
          <ul className="flex flex-col gap-2">
            {allDays.map((d) => (
              <li key={d.id}>
                <button
                  className="flex min-h-14 w-full items-center justify-between rounded-2xl border border-line bg-surface-2 px-4 text-left"
                  onClick={() => {
                    setPicker(false);
                    void start(d);
                  }}
                >
                  <span>
                    <span className="block font-semibold">{d.name}</span>
                    <span className="block text-xs text-muted">
                      {d.splitName} · {d.planned.length} exercises
                    </span>
                  </span>
                  <span className="text-muted">›</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Sheet>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-surface-2 px-2 py-2">
      <p className="num truncate text-lg font-bold">{value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );
}
