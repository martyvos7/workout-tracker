"use client";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { durationMin, fmtDate, relativeDays } from "@/lib/dates";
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
        <ul className="flex flex-col gap-2">
          {data.map((w) => (
            <li key={w.session_id}>
              <Card>
                <div className="min-w-0">
                  <p className="truncate text-lg font-bold">{w.name}</p>
                  <p className="text-sm text-muted">
                    {fmtDate(w.started_at, { weekday: "short", day: "numeric", month: "short" })} · {relativeDays(w.started_at)}
                    {w.completed_at && ` · ${durationMin(w.started_at, w.completed_at)} min`}
                  </p>
                </div>
                {w.exercises.length > 0 && (
                  <ul className="mt-3 flex flex-col divide-y divide-line/60">
                    {w.exercises.map((e, i) => (
                      <li key={i} className="flex items-baseline justify-between gap-3 py-2">
                        <span className="min-w-0 truncate font-medium">{e.name}</span>
                        <span className="num shrink-0 text-sm text-muted">{e.reps.join(" · ")} reps</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
