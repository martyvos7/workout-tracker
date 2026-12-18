"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { EmptyState, ErrorState, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { fmtDate, relativeDays } from "@/lib/dates";
import { friendLiveWorkout, friendWorkouts, type LiveWorkout, useFriendAvatars } from "@/lib/friends";
import { useLoad } from "@/lib/useLoad";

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
  const username = params.get("u") || "Friend";
  const { user } = useAuth();
  const avatars = useFriendAvatars();
  // Friends only ever see exercises and reps; weights never leave the database.
  const { data, error, loading, reload } = useLoad(() => (id ? friendWorkouts(id, 30) : Promise.resolve([])), [id, user?.id]);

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
      <PageHeader title={username} subtitle="Workouts · weights hidden" back="/friends" action={id ? <Avatar src={avatars[id]} name={username} size={44} /> : undefined} />
      {live && <LiveCard live={live} />}
      {loading && !data ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data || data.length === 0 ? (
        <EmptyState title="No workouts yet" body={`Finished workouts from ${username} show up here.`} />
      ) : (
        <ul className="flex flex-col gap-8">
          {data.map((w) => (
            <li key={w.session_id}>
              <div className="flex min-w-0 items-baseline justify-between gap-3">
                <p className="truncate text-[20px] font-bold tracking-[-0.02em]">{w.name}</p>
                <p className="shrink-0 text-[13px] text-dim">
                  {fmtDate(w.started_at, { weekday: "short", day: "numeric", month: "short" })} · {relativeDays(w.started_at)}
                </p>
              </div>
              {w.exercises.length > 0 && (
                <ul className="mt-3 border-t border-line">
                  {w.exercises.map((e, i) => (
                    <li key={i} className="flex min-h-11 items-center justify-between gap-3 border-b border-line">
                      <span className="min-w-0 truncate text-[15px] font-medium">{e.name}</span>
                      <span className="num shrink-0 text-[13px] text-dim">
                        {e.minutes != null ? (
                          <>
                            <span className="font-semibold text-muted">{Math.round(Number(e.minutes))}</span> min
                          </>
                        ) : (
                          <>
                            <span className="font-semibold text-muted">{e.reps.join(" · ")}</span> reps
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

function LiveCard({ live }: { live: LiveWorkout }) {
  const done = live.exercises.reduce((a, e) => a + (e.minutes != null ? (e.minutes > 0 ? 1 : 0) : e.reps.length), 0);
  const total = live.exercises.reduce((a, e) => a + (e.skipped ? 0 : Math.max(e.target_sets, e.minutes != null ? 1 : e.reps.length)), 0);
  // "Current" exercise = first one not finished yet.
  const current = live.exercises.findIndex((e) => !e.skipped && (e.minutes != null ? !e.minutes : e.reps.length < e.target_sets));
  return (
    <section className="mb-8 rounded-2xl border border-accent/40 bg-accent/[0.06] p-4" aria-live="polite">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.12em] text-accent">
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-accent" />
          </span>
          Live now
        </p>
        <p className="num text-[13px] text-dim">
          <span className="font-semibold text-muted">{done}</span>/{total} sets
        </p>
      </div>
      <p className="mt-1 truncate text-[22px] font-bold tracking-[-0.02em]">{live.name}</p>
      {live.exercises.length > 0 ? (
        <ul className="mt-3 border-t border-line">
          {live.exercises.map((e, i) => (
            <li key={i} className="flex min-h-11 items-center justify-between gap-3 border-b border-line last:border-b-0">
              <span className={`min-w-0 truncate text-[15px] ${i === current ? "font-bold text-ink" : e.skipped ? "text-dim line-through" : "font-medium"}`}>
                {i === current && <span className="mr-1.5 text-accent">▸</span>}
                {e.name}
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
                    <span className="font-semibold text-muted">{e.reps.join(" · ")}</span> reps
                  </>
                ) : (
                  `0/${e.target_sets}`
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[13px] text-dim">Just started.</p>
      )}
    </section>
  );
}
