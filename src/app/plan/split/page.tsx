"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ActionsSheet, NameSheet, ReorderButtons } from "@/components/RowActions";
import { Button, Card, EmptyState, ErrorState, LinkButton, PageHeader, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getPlanTree, type PlanTree } from "@/lib/data";
import { createDay, deleteDay, duplicateDay, reorder, updateDay } from "@/lib/plans";
import { useLoad } from "@/lib/useLoad";

type Day = PlanTree["splits"][number]["days"][number];

export default function SplitPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <SplitView />
    </Suspense>
  );
}

function SplitView() {
  const id = useSearchParams().get("id");
  const { user } = useAuth();
  const { data, error, loading, stale, reload } = useLoad(() => getPlanTree(), [user?.id]);
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<Day | null>(null);
  const [renaming, setRenaming] = useState<Day | null>(null);
  const [opError, setOpError] = useState<string | null>(null);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !user) return null;
  const split = data.splits.find((s) => s.id === id);
  if (!split) return <EmptyState title="Split not found" action={<LinkButton href="/plan">Back to Plan</LinkButton>} />;

  const days = split.days.filter((d) => !d.archived_at);
  const archived = split.days.filter((d) => d.archived_at);

  const run = async (fn: () => Promise<unknown>) => {
    setOpError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setOpError((e as Error).message);
    }
  };

  const move = (d: Day, dir: -1 | 1) =>
    run(async () => {
      const list = [...days];
      const i = list.findIndex((x) => x.id === d.id);
      const j = i + dir;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      await reorder("workout_days", list);
    });

  return (
    <>
      <PageHeader
        title={split.name}
        subtitle={split.archived_at ? "Archived split" : `${days.length} workout days`}
        back="/plan"
        action={
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            + Day
          </Button>
        }
      />
      <StaleBanner show={stale} />
      {opError && (
        <p role="alert" className="mb-3 rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
          {opError}
        </p>
      )}
      {days.length === 0 ? (
        <EmptyState
          title="No workout days yet"
          body="Add the days in this split, e.g. Push, Pull, Legs. Days run in this order, but you can start any day any time."
          action={
            <Button variant="primary" onClick={() => setCreating(true)}>
              Add a day
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {days.map((d, i) => (
            <li key={d.id}>
              <Card className="flex items-center gap-2 p-2">
                <ReorderButtons index={i} count={days.length} label={d.name} onMove={(dir) => move(d, dir)} />
                <Link href={`/plan/day?id=${d.id}`} className="flex min-h-14 min-w-0 flex-1 flex-col justify-center">
                  <span className="truncate text-lg font-bold">{d.name}</span>
                  <span className="text-sm text-muted">
                    {d.planned.length} exercise{d.planned.length === 1 ? "" : "s"}
                  </span>
                </Link>
                <button onClick={() => setMenu(d)} aria-label={`Options for ${d.name}`} className="grid size-11 place-items-center rounded-full text-xl text-muted">
                  ⋯
                </button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {archived.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-sm font-semibold text-muted">Archived days</p>
          <ul className="flex flex-col gap-2">
            {archived.map((d) => (
              <li key={d.id}>
                <Card className="flex items-center gap-2 p-3 opacity-70">
                  <span className="min-w-0 flex-1 truncate font-semibold">{d.name}</span>
                  <button onClick={() => setMenu(d)} aria-label={`Options for ${d.name}`} className="grid size-11 place-items-center rounded-full text-xl text-muted">
                    ⋯
                  </button>
                </Card>
              </li>
            ))}
          </ul>
        </div>
      )}

      <NameSheet
        open={creating}
        title="New workout day"
        cta="Add day"
        onClose={() => setCreating(false)}
        onSubmit={async (name) => {
          await createDay(user.id, split.id, name, split.days.length);
          setCreating(false);
          reload();
        }}
      />
      <NameSheet
        open={!!renaming}
        title="Rename day"
        initial={renaming?.name}
        cta="Save"
        onClose={() => setRenaming(null)}
        onSubmit={async (name) => {
          await updateDay(renaming!.id, { name });
          setRenaming(null);
          reload();
        }}
      />
      <ActionsSheet
        open={!!menu}
        title={menu?.name ?? ""}
        onClose={() => setMenu(null)}
        actions={
          menu
            ? [
                { label: "Rename", onClick: () => (setRenaming(menu), setMenu(null)) },
                {
                  label: "Duplicate",
                  onClick: () => {
                    const m = menu;
                    setMenu(null);
                    void run(() => duplicateDay(user.id, m, m.planned, split.days.length));
                  },
                },
                {
                  label: menu.archived_at ? "Unarchive" : "Archive",
                  onClick: () => {
                    const m = menu;
                    setMenu(null);
                    void run(() => updateDay(m.id, { archived_at: m.archived_at ? null : new Date().toISOString() }));
                  },
                },
              ]
            : []
        }
        destructive={
          menu
            ? {
                label: "Delete day",
                onConfirm: () => {
                  const m = menu;
                  setMenu(null);
                  void run(() => deleteDay(m.id));
                },
              }
            : undefined
        }
      />
    </>
  );
}
