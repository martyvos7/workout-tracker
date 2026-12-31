"use client";
import { tr, trExercise } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { EmptyState, ErrorState, PageHeader, PrBadge, Segmented, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { fmtDate, relativeDays } from "@/lib/dates";
import { friendLiveWorkout, friendPlans, friendWorkouts, friendWorkoutScores, type FriendPlan, type LiveWorkout, useFriendAvatars } from "@/lib/friends";
import { useLoad } from "@/lib/useLoad";
import { WorkoutScore } from "@/components/WorkoutScore";

export default function FriendViewPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <FriendView />
    </Suspense>
  );
}

function FriendView() {
  const params = useSearchParams();
  const id = params.get("id");
  const username = params.get("u") || tr`Friend`;
  const { user } = useAuth();
  const avatars = useFriendAvatars();
  const [tab, setTab] = useState<"workouts" | "plan">(params.get("tab") === "plan" ? "plan" : "workouts");
  // Friends only ever see exercises, reps and the 0-100 score; weights never leave the database.
  const { data, error, loading, reload } = useLoad(() => (id ? friendWorkouts(id, 30) : Promise.resolve([])), [id, user?.id]);
  const { data: scores } = useLoad(() => (id ? friendWorkoutScores(id).catch(() => ({}) as Record<string, number>) : Promise.resolve({} as Record<string, number>)), [id, user?.id]);

  // Live workout: poll while the page is open and visible.
  const [live, setLive] = useState<LiveWorkout | null>(null);
  useEffect(() => {
    if (!id || !user) return;
    let alive = true;
    const tick = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      friendLiveWorkout(id)
        .then((w) => alive && setLive(w))
        .catch(() => {});
    };
    tick();
    const t = setInterval(tick, 8000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [id, user]);

  return (
    <>
      <PageHeader title={username} subtitle={tab === "plan" ? tr`Plan` : tr`Workouts`} back="/friends" action={id ? <Avatar src={avatars[id]} name={username} size={44} /> : undefined} />
      {live && <LiveCard live={live} />}
      <div className="mb-6">
        <Segmented
          label={tr`Show`}
          value={tab}
          onChange={setTab}
          options={[
            { value: "workouts", label: tr`Workouts` },
            { value: "plan", label: tr`Plan` },
          ]}
        />
      </div>
      {tab === "plan" ? (
        id && <PlanView id={id} username={username} />
      ) : loading && !data ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data || data.length === 0 ? (
        <EmptyState title={tr`No workouts yet`} body={tr`Finished workouts from ${username} show up here.`} />
      ) : (
        <ul className="flex flex-col gap-8">
          {data.map((w) => (
            <li key={w.session_id}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[20px] font-bold tracking-[-0.02em]">{w.name}</span>
                    {w.exercises.some((e) => e.pr) && <PrBadge count={w.exercises.filter((e) => e.pr).length} />}
                  </p>
                  <p className="mt-0.5 text-[13px] text-dim">
                    {fmtDate(w.started_at, { weekday: "short", day: "numeric", month: "short" })} · {relativeDays(w.started_at)}
                  </p>
                </div>
                {scores?.[w.session_id] !== undefined && <WorkoutScore score={scores[w.session_id]} />}
              </div>
              {w.exercises.length > 0 && (
                <ul className="mt-3 border-t border-line">
                  {w.exercises.map((e, i) => (
                    <li key={i} className="flex min-h-11 items-center justify-between gap-3 border-b border-line">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 truncate text-[15px] font-medium">{trExercise(e.name)}</span>
                        {e.pr && <PrBadge />}
                      </span>
                      <span className="num shrink-0 text-[13px] text-dim">
                        {e.minutes != null ? (
                          <>
                            <span className="font-semibold text-muted">{Math.round(Number(e.minutes))}</span> min
                          </>
                        ) : (
                          <>
                            {trx`${<span className="font-semibold text-muted">{e.reps.join(" · ")}</span>} reps`}
                          </>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function PlanView({ id, username }: { id: string; username: string }) {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => friendPlans(id), [id, user?.id]);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const plans = (data ?? []).filter((p: FriendPlan) => p.days.length > 0);
  if (!plans.length) return <EmptyState title={tr`No plan yet`} body={tr`${username} hasn't set up a plan.`} />;
  return (
    <div className="flex flex-col gap-9">
      {plans.map((p, pi) => (
        <section key={pi}>
          {plans.length > 1 && <h2 className="label mb-3">{p.name}</h2>}
          <div className="flex flex-col gap-7">
            {p.days.map((d, di) => (
              <div key={di}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="truncate text-[20px] font-bold tracking-[-0.02em]">{d.name}</p>
                  <p className="num shrink-0 text-[13px] text-dim">
                    {d.exercises.length === 1 ? tr`${d.exercises.length} exercise` : tr`${d.exercises.length} exercises`}
                  </p>
                </div>
                {d.exercises.length > 0 ? (
                  <ul className="mt-3 border-t border-line">
                    {d.exercises.map((e, i) => (
                      <li key={i} className="flex min-h-11 items-center justify-between gap-3 border-b border-line">
                        <span className="min-w-0 truncate text-[15px] font-medium">{trExercise(e.name)}</span>
                        <span className="num shrink-0 text-[13px] text-dim">
                          {e.cardio ? (
                            tr`Cardio`
                          ) : (
                            <>
                              <span className="font-semibold text-muted">{e.sets}</span> × {e.min_reps === e.max_reps ? e.min_reps : `${e.min_reps}–${e.max_reps}`}
                            </>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-[13px] text-dim">{tr`No exercises yet`}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function LiveCard({ live }: { live: LiveWorkout }) {
  const done = live.exercises.reduce((a, e) => a + (e.minutes != null ? (e.minutes > 0 ? 1 : 0) : e.reps.length), 0);
  const total = live.exercises.reduce((a, e) => a + (e.skipped ? 0 : Math.max(e.target_sets, e.minutes != null ? 1 : e.reps.length)), 0);
  // "Current" exercise = first one not finished yet.
  const current = live.exercises.findIndex((e) => !e.skipped && (e.minutes != null ? !e.minutes : e.reps.length < e.target_sets));
  return (
    <section className="mb-8 rounded-2xl border border-accent/40 bg-accent/[0.06] p-4" aria-live="polite">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.12em] text-accent">
          {trx`${<span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-accent" />
          </span>}Live now`}
        </p>
        <p className="num text-[13px] text-dim">
          {trx`${<span className="font-semibold text-muted">{done}</span>}/${total} sets`}
        </p>
      </div>
      <p className="mt-1 truncate text-[22px] font-bold tracking-[-0.02em]">{live.name}</p>
      {live.exercises.length > 0 ? (
        <ul className="mt-3 border-t border-line">
          {live.exercises.map((e, i) => (
            <li key={i} className="flex min-h-11 items-center justify-between gap-3 border-b border-line last:border-b-0">
              <span className={`min-w-0 truncate text-[15px] ${i === current ? "font-bold text-ink" : e.skipped ? "text-dim line-through" : "font-medium"}`}>
                {i === current && <span className="mr-1.5 text-accent">▸</span>}
                {trExercise(e.name)}
              </span>
              <span className="num shrink-0 text-[13px] text-dim">
                {e.minutes != null ? (
                  e.minutes > 0 ? (
                    <>
                      <span className="font-semibold text-muted">{e.minutes}</span> min
                    </>
                  ) : (
                    "–"
                  )
                ) : e.reps.length ? (
                  <>
                    {trx`${<span className="font-semibold text-muted">{e.reps.join(" · ")}</span>} reps`}
                  </>
                ) : (
                  `0/${e.target_sets}`
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[13px] text-dim">{tr`Just started.`}</p>
      )}
    </section>
  );
}
