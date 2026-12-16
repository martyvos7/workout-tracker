"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Card, cx, EmptyState, ErrorState, inputCls, LinkButton, PageHeader, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getExercises } from "@/lib/data";
import { useLoad } from "@/lib/useLoad";

export default function ExercisesPage() {
  const { user } = useAuth();
  const { data, error, loading, stale, reload } = useLoad(() => getExercises(), [user?.id]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "custom" | "archived">("all");

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data ?? [])
      .filter((e) => (filter === "archived" ? !!e.archived_at : !e.archived_at))
      .filter((e) => filter !== "custom" || e.is_custom)
      .filter((e) => !needle || e.name.toLowerCase().includes(needle) || e.muscle_groups.some((m) => m.toLowerCase().includes(needle)) || e.equipment.toLowerCase().includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name));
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
            + New
          </LinkButton>
        }
      />
      <StaleBanner show={stale} />
      <div className="mb-3 flex flex-col gap-2">
        <input className={inputCls} placeholder="Search name, muscle or equipment" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exercises" />
        <div className="flex gap-2" role="radiogroup" aria-label="Filter">
          {(["all", "custom", ...(hasArchived ? ["archived"] : [])] as const).map((f) => (
            <button
              key={f}
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f as typeof filter)}
              className={cx("min-h-11 rounded-full border px-4 text-sm font-semibold capitalize", filter === f ? "border-accent bg-accent/15 text-ink" : "border-line text-muted")}
            >
              {f}
            </button>
          ))}
        </div>
      </div>
      {list.length === 0 ? (
        <EmptyState
          title={filter === "custom" ? "No custom exercises yet" : "No matches"}
          body={filter === "custom" ? "Create exercises for your own equipment and variations." : "Try a different search."}
          action={
            <LinkButton href="/exercises/edit" variant="primary">
              Create exercise
            </LinkButton>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((e) => (
            <li key={e.id}>
              <Link href={`/exercises/edit?id=${e.id}`}>
                <Card className="flex min-h-16 items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{e.name}</p>
                    <p className="truncate text-sm text-muted">
                      {e.muscle_groups.join(", ") || "—"} · {e.equipment}
                    </p>
                  </div>
                  {e.is_custom && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">Custom</span>}
                  <span className="text-muted" aria-hidden>
                    ›
                  </span>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
