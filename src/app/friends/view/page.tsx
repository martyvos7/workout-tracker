"use client";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { EmptyState, ErrorState, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { fmtDate, relativeDays } from "@/lib/dates";
import { friendWorkouts } from "@/lib/friends";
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
  // Friends only ever see exercises and reps; weights never leave the database.
  const { data, error, loading, reload } = useLoad(() => (id ? friendWorkouts(id, 30) : Promise.resolve([])), [id, user?.id]);

  return (
    <>
      <PageHeader title={username} subtitle="Workouts · weights hidden" back="/friends" />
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
