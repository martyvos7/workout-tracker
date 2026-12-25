"use client";
import { tr, locale } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import Link from "next/link";
import { cx, EmptyState, ErrorState, LinkButton, PageHeader, PrBadge, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getMyPRs, getSessions, type SessionSummary, viewingClient } from "@/lib/data";
import { fmtDate, weekStart } from "@/lib/dates";
import { toDisplay } from "@/lib/units";
import { useLoad } from "@/lib/useLoad";
import { useMemo } from "react";
import { RATING_TEXT, rateSessions, type Grade, type Rating } from "@/lib/rating";

const BAR: Record<Grade, string> = { S: "bg-accent", A: "bg-accent", B: "bg-muted", C: "bg-muted", D: "bg-dim", F: "bg-dim" };

export default function HistoryPage() {
  const { profile, user } = useAuth();
  const { data, error, loading, stale, reload } = useLoad((mode) => getSessions(200, mode), [user?.id], { savedFirst: true });
  const { data: prs } = useLoad(() => getMyPRs().catch(() => ({ data: {} as Record<string, string[]>, stale: true })), [user?.id]);
  const units = profile?.preferred_units ?? "kg";
  const showRatings = !!profile?.show_ratings;
  const ratings = useMemo(() => (showRatings ? rateSessions(data ?? []) : new Map<string, Rating>()), [data, showRatings]);

  // Group sessions by Monday-start week, newest first (data is already sorted newest first).
  const groups = useMemo(() => {
    const out: { key: string; sessions: SessionSummary[] }[] = [];
    for (const s of data ?? []) {
      const k = weekStart(s.started_at);
      const g = out[out.length - 1];
      if (g && g.key === k) g.sessions.push(s);
      else out.push({ key: k, sessions: [s] });
    }
    return out;
  }, [data]);

  // Summary over the last 30 days of loaded sessions.
  const summary = useMemo(() => {
    const now = new Date().getTime();
    const recent = (data ?? []).filter((s) => s.status === "completed" && now - new Date(s.started_at).getTime() < 30 * 86400000);
    const scores = recent.map((s) => ratings.get(s.id)?.score).filter((x): x is number => x !== undefined);
    return {
      workouts: recent.length,
      volume: recent.reduce((a, s) => a + s.volume_kg, 0),
      avg: scores.length ? Math.round(scores.reduce((a, n) => a + n, 0) / scores.length) : null,
    };
  }, [data, ratings]);

  const thisWeek = weekStart(new Date().toISOString());
  const lastWeekDate = new Date();
  lastWeekDate.setDate(lastWeekDate.getDate() - 7);
  const lastWeek = weekStart(lastWeekDate.toISOString());
  const groupLabel = (k: string) => (k === thisWeek ? tr`This week` : k === lastWeek ? tr`Last week` : tr`Week of ${fmtDate(k + "T12:00:00")}`);

  return (
    <>
      <PageHeader title={tr`History`} subtitle={tr`Past sessions`} />
      <StaleBanner show={stale} />
      {loading && !data ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data || data.length === 0 ? (
        <EmptyState title={tr`No workouts yet`} body={tr`Finished workouts show up here with every set you logged.`} action={<LinkButton href="/" variant="primary">{tr`Go to Today`}</LinkButton>} />
      ) : (
        <>
          <div className={cx("grid divide-x divide-line border-y border-line", showRatings && summary.avg !== null ? "grid-cols-3" : "grid-cols-2")}>
            <SumStat label={tr`Workouts · 30d`} value={String(summary.workouts)} />
            <SumStat label={tr`Volume · 30d`} value={Math.round(toDisplay(summary.volume, units)).toLocaleString()} unit={units} />
            {showRatings && summary.avg !== null && <SumStat label={tr`Avg score`} value={String(summary.avg)} />}
          </div>

          {groups.map((g) => (
            <section key={g.key}>
              <h2 className="label pb-1.5 pt-6">{groupLabel(g.key)}</h2>
              <ul className="-mx-4 border-t border-line">
                {g.sessions.map((s) => {
                  const inProgress = s.status === "in_progress";
                  const rating = ratings.get(s.id);
                  const d = new Date(s.started_at);
                  return (
                    <li key={s.id} className="border-b border-line">
                      <Link
                        href={inProgress ? (viewingClient() ? `/clients/live?id=${s.user_id}` : `/workout?id=${s.id}`) : `/history/session?id=${s.id}`}
                        className={cx("flex min-h-[68px] items-center gap-3.5 px-4 py-3 transition active:bg-surface", inProgress && "bg-accent/[0.06]")}
                      >
                        <div className="w-10 shrink-0 text-center">
                          <div className="num text-[19px] font-bold leading-none tracking-[-0.03em]">{String(d.getDate()).padStart(2, "0")}</div>
                          <div className="mt-1 text-[10px] font-bold uppercase tracking-[0.1em] text-dim">{d.toLocaleDateString(locale(), { weekday: "short" })}</div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-[15.5px] font-semibold tracking-[-0.01em]">{s.name}</span>
                            {s.is_deload && <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-muted">{tr`Deload`}</span>}
                            {!!prs?.[s.id]?.length && <PrBadge count={new Set(prs[s.id]).size} />}
                          </p>
                          <p className="num mt-0.5 truncate text-[12.5px] text-dim">
                            <span className="text-muted">{s.exercise_count}</span> {s.exercise_count === 1 ? tr`exercise` : tr`exercises`} · <span className="text-muted">{s.set_count}</span> {s.set_count === 1 ? tr`set` : tr`sets`}
                            {(s.volume_kg > 0 || !(s.cardio_sec ?? 0)) && (
                              <>
                                {" "}· <span className="text-muted">{Math.round(toDisplay(s.volume_kg, units)).toLocaleString()}</span> {units}
                              </>
                            )}
                            {(s.cardio_sec ?? 0) > 0 && (
                              <>
                                {trx` · ${<span className="text-muted">{Math.round((s.cardio_sec ?? 0) / 60)}</span>} min cardio`}
                              </>
                            )}
                          </p>
                        </div>
                        {inProgress ? (
                          <span className="shrink-0 rounded-full bg-accent px-3 py-1.5 text-xs font-bold text-accent-ink">{tr`Resume`}</span>
                        ) : rating ? (
                          <div className="num min-w-[66px] shrink-0 text-right leading-none" aria-label={tr`Rated ${rating.score} out of 100, ${rating.label}`}>
                            <span className={cx("text-2xl font-extrabold tracking-[-0.04em]", RATING_TEXT[rating.grade])}>{rating.score}</span>
                            <span className="mt-1 block whitespace-nowrap text-[10.5px] font-bold uppercase tracking-[0.08em] text-muted">{rating.label}</span>
                            <span className="mt-1.5 block h-[3px] overflow-hidden rounded-full bg-line" aria-hidden>
                              <span className={cx("block h-full rounded-full", BAR[rating.grade])} style={{ width: `${Math.max(0, Math.min(100, rating.score))}%` }} />
                            </span>
                          </div>
                        ) : (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-dim" aria-hidden>
                            <path d="m9 6 6 6-6 6" />
                          </svg>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}
    </>
  );
}

function SumStat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="min-w-0 py-3 pl-4 first:pl-0">
      <p className="num truncate text-[22px] font-bold leading-tight tracking-[-0.03em]">
        {value}
        {unit && <span className="ml-0.5 text-[13px] font-semibold text-dim">{unit}</span>}
      </p>
      <p className="label mt-0.5 truncate">{label}</p>
    </div>
  );
}
