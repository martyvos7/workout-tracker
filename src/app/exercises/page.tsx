"use client";
import { searchExercises } from "@/lib/search";
import Link from "next/link";
import { useMemo, useState } from "react";
import { IconChevronRight, IconPlus, IconSearch } from "@/components/LineIcons";
import { cx, EmptyState, ErrorState, inputCls, LinkButton, PageHeader, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getExercises } from "@/lib/data";
import { useLoad } from "@/lib/useLoad";

export default function ExercisesPage() {
  const { user } = useAuth();
  const { data, error, loading, stale, reload } = useLoad(() => getExercises(), [user?.id]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "cardio" | "custom" | "archived">("all");

  const list = useMemo(() => {
    const base = (data ?? [])
      .filter((e) => (filter === "archived" ? !!e.archived_at : !e.archived_at))
      .filter((e) => filter !== "custom" || e.is_custom)
      .filter((e) => filter !== "cardio" || e.cardio_metrics != null)
      .sort((a, b) => a.name.localeCompare(b.name));
    return searchExercises(base, q);
  }, [data, q, filter]);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const hasArchived = (data ?? []).some((e) => e.archived_at);

  return (
    <>
      <PageHeader
        title="Exercises"
        subtitle={`${(data ?? []).filter((e) => !e.archived_at).length} in your library`}
        back="/plan"
        action={
          <LinkButton href="/exercises/edit" variant="primary" size="sm">
            <IconPlus className="size-4" />
            New
          </LinkButton>
        }
      />
      <StaleBanner show={stale} />
      <div className="mb-4 flex flex-col gap-3">
        <div className="relative">
          <IconSearch className="pointer-events-none absolute left-3.5 top-1/2 size-4.5 -translate-y-1/2 text-dim" />
          <input className={cx(inputCls, "pl-10")} placeholder="Search name, muscle or equipment" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exercises" />
        </div>
        <div className="flex gap-2" role="radiogroup" aria-label="Filter">
          {(["all", "cardio", "custom", ...(hasArchived ? ["archived"] : [])] as const).map((f) => (
            <button
              key={f}
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f as typeof filter)}
              className={cx("min-h-10 rounded-full border px-4 text-[13px] font-semibold capitalize transition", filter === f ? "border-accent/60 bg-accent/10 text-ink" : "border-line text-dim hover:text-muted")}
            >
              {f}
            </button>
          ))}
        </div>
      </div>
      {list.length === 0 ? (
        <EmptyState
          title={filter === "custom" ? "No custom exercises yet" : filter === "cardio" ? "No cardio exercises" : "No matches"}
          body={filter === "custom" ? "Create exercises for your own equipment and variations." : "Try a different search."}
          action={
            <LinkButton href="/exercises/edit" variant="primary">
              Create exercise
            </LinkButton>
          }
        />
      ) : (
        <ul className="border-t border-line">
          {list.map((e) => (
            <li key={e.id} className="border-b border-line">
              <Link href={`/exercises/edit?id=${e.id}`} className="flex min-h-15 items-center gap-3 py-2 active:bg-surface">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-medium tracking-[-0.01em]">{e.name}</p>
                  <p className="truncate text-[13px] capitalize text-dim">
                    {e.muscle_groups.join(", ") || "—"} · {e.equipment}
                  </p>
                </div>
                {e.is_custom && <span className="rounded-full border border-line px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">Custom</span>}
                <IconChevronRight className="size-4 text-dim" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
