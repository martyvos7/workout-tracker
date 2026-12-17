"use client";
import Link from "next/link";
import { Card, EmptyState, ErrorState, LinkButton, PageHeader, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getSessions } from "@/lib/data";
import { fmtDateLong, relativeDays } from "@/lib/dates";
import { fmtWeight, fmtVolume } from "@/lib/units";
import { useLoad } from "@/lib/useLoad";
import { useMemo } from "react";
import { RATING_TEXT, rateSessions, type Rating } from "@/lib/rating";

export default function HistoryPage() {
  const { profile, user } = useAuth();
  const { data, error, loading, stale, reload } = useLoad(() => getSessions(200), [user?.id]);
  const units = profile?.preferred_units ?? "kg";
  const showRatings = !!profile?.show_ratings;
  const ratings = useMemo(() => (showRatings ? rateSessions(data ?? []) : new Map<string, Rating>()), [data, showRatings]);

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
            const rating = ratings.get(s.id);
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
                      ) : rating ? (
                        <div className="num flex shrink-0 flex-col items-end leading-none" aria-label={`Rated ${rating.score} out of 100, ${rating.label}`}>
                          <span className={`text-3xl font-black tracking-tight ${RATING_TEXT[rating.grade]}`}>{rating.score}</span>
                          <span className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">{rating.label}</span>
                        </div>
                      ) : (
                        <span className="text-muted" aria-hidden>
                          ›
                        </span>
                      )}
                    </div>
                    <div className="num mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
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
