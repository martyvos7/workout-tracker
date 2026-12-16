"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionsSheet, NameSheet, ReorderButtons } from "@/components/RowActions";
import { Button, Card, EmptyState, ErrorState, LinkButton, PageHeader, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getPlanTree, type PlanTree } from "@/lib/data";
import { createSplit, deleteSplit, reorder, updateSplit } from "@/lib/plans";
import { useLoad } from "@/lib/useLoad";

type Split = PlanTree["splits"][number];

export default function PlanPage() {
  const { user } = useAuth();
  const router = useRouter();
  const { data, error, loading, stale, reload } = useLoad(() => getPlanTree(), [user?.id]);
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<Split | null>(null);
  const [renaming, setRenaming] = useState<Split | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [opError, setOpError] = useState<string | null>(null);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !user) return null;

  const active = data.splits.filter((s) => !s.archived_at);
  const archived = data.splits.filter((s) => s.archived_at);

  const run = async (fn: () => Promise<unknown>) => {
    setOpError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setOpError((e as Error).message);
    }
  };

  const move = (s: Split, dir: -1 | 1) =>
    run(async () => {
      const list = [...active];
      const i = list.findIndex((x) => x.id === s.id);
      const j = i + dir;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      await reorder("training_splits", list);
    });

  return (
    <>
      <PageHeader
        title="Plan"
        subtitle="Training splits and workout days"
        action={
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            + Split
          </Button>
        }
      />
      <StaleBanner show={stale} />
      {opError && (
        <p role="alert" className="mb-3 rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
          {opError}
        </p>
      )}
      <div className="flex flex-col gap-3">
        {active.length === 0 ? (
          <EmptyState
            title="No training splits yet"
            body="A split holds your workout days, like Push / Pull / Legs or Upper / Lower. Name it however you like."
            action={
              <Button variant="primary" onClick={() => setCreating(true)}>
                Create a split
              </Button>
            }
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {active.map((s, i) => (
              <li key={s.id}>
                <Card className="flex items-center gap-2 p-2">
                  <ReorderButtons index={i} count={active.length} label={s.name} onMove={(d) => move(s, d)} />
                  <Link href={`/plan/split?id=${s.id}`} className="flex min-h-14 min-w-0 flex-1 flex-col justify-center">
                    <span className="truncate text-lg font-bold">{s.name}</span>
                    <span className="truncate text-sm text-muted">
                      {s.days.filter((d) => !d.archived_at).length} days
                      {s.days.length > 0 && ` · ${s.days.filter((d) => !d.archived_at).map((d) => d.name).join(", ")}`}
                    </span>
                  </Link>
                  <button onClick={() => setMenu(s)} aria-label={`Options for ${s.name}`} className="grid size-11 place-items-center rounded-full text-xl text-muted">
                    ⋯
                  </button>
                </Card>
              </li>
            ))}
          </ul>
        )}

        <LinkButton href="/exercises" className="w-full">
          Exercise library
        </LinkButton>

        {archived.length > 0 && (
          <div>
            <button className="min-h-11 text-sm font-semibold text-muted" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived}>
              {showArchived ? "▾" : "▸"} Archived ({archived.length})
            </button>
            {showArchived && (
              <ul className="mt-2 flex flex-col gap-2">
                {archived.map((s) => (
                  <li key={s.id}>
                    <Card className="flex items-center gap-2 p-3 opacity-70">
                      <span className="min-w-0 flex-1 truncate font-semibold">{s.name}</span>
                      <button onClick={() => setMenu(s)} aria-label={`Options for ${s.name}`} className="grid size-11 place-items-center rounded-full text-xl text-muted">
                        ⋯
                      </button>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <NameSheet
        open={creating}
        title="New split"
        cta="Create split"
        onClose={() => setCreating(false)}
        onSubmit={async (name) => {
          await createSplit(user.id, name, active.length);
          setCreating(false);
          reload();
        }}
      />
      <NameSheet
        open={!!renaming}
        title="Rename split"
        initial={renaming?.name}
        cta="Save"
        onClose={() => setRenaming(null)}
        onSubmit={async (name) => {
          await updateSplit(renaming!.id, { name });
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
                { label: "Open", onClick: () => router.push(`/plan/split?id=${menu.id}`) },
                { label: "Rename", onClick: () => (setRenaming(menu), setMenu(null)) },
                {
                  label: menu.archived_at ? "Unarchive" : "Archive",
                  onClick: () => {
                    const m = menu;
                    setMenu(null);
                    void run(() => updateSplit(m.id, { archived_at: m.archived_at ? null : new Date().toISOString() }));
                  },
                },
              ]
            : []
        }
        destructive={
          menu
            ? {
                label: "Delete split and its days",
                onConfirm: () => {
                  const m = menu;
                  setMenu(null);
                  void run(() => deleteSplit(m.id));
                },
              }
            : undefined
        }
      />
    </>
  );
}
