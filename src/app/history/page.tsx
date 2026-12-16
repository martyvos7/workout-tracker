"use client";
import Link from "next/link";
import { Card, EmptyState, ErrorState, LinkButton, PageHeader, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getSessions } from "@/lib/data";
import { durationMin, fmtDateLong, relativeDays } from "@/lib/dates";
import { fmtWeight, fmtVolume } from "@/lib/units";
import { useLoad } from "@/lib/useLoad";

export default function HistoryPage() {
  const { profile, user } = useAuth();
  const { data, error, loading, stale, reload } = useLoad(() => getSessions(200), [user?.id]);
  const units = profile?.preferred_units ?? "kg";

  return (
    <>
      <PageHeader title="History" subtitle="Past sessions" />
      <StaleBanner show={stale} />
      {loading && !data ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data || data.length === 0 ? (
        <EmptyState title="No workouts yet" body="Finished workouts show up here with every set you logged." action={<LinkButton href="/" variant="primary">Go to Today</LinkButton>} />
      ) : (
        <ul className="flex flex-col gap-2">
          {data.map((s) => {
            const inProgress = s.status === "in_progress";
            return (
              <li key={s.id}>
                <Link href={inProgress ? `/workout?id=${s.id}` : `/history/session?id=${s.id}`} className="block">
                  <Card className={inProgress ? "border-accent/40" : ""}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-lg font-bold">{s.name}</p>
                        <p className="text-sm text-muted">
                          {fmtDateLong(s.started_at)} · {relativeDays(s.started_at)}
                        </p>
                      </div>
                      {inProgress ? (
                        <span className="shrink-0 rounded-full bg-accent/15 px-3 py-1 text-xs font-bold text-accent">Resume</span>
                      ) : (
                        <span className="text-muted" aria-hidden>
                          ›
                        </span>
                      )}
                    </div>
                    <div className="num mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
                      {!inProgress && <span>{durationMin(s.started_at, s.completed_at)} min</span>}
                      <span>{s.exercise_count} exercises</span>
                      <span>{s.set_count} sets</span>
                      <span>{fmtVolume(s.volume_kg, units)}</span>
                    </div>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
