"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionsSheet, NameSheet, ReorderButtons } from "@/components/RowActions";
import { IconChevronDown, IconChevronRight, IconMore, IconPlus } from "@/components/LineIcons";
import { Button, EmptyState, ErrorState, PageHeader, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getPlanTree, ownerId, type PlanTree } from "@/lib/data";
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
            <IconPlus className="size-4" />
            Split
          </Button>
        }
      />
      <StaleBanner show={stale} />
      {opError && (
        <p role="alert" className="mb-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {opError}
        </p>
      )}
      <div className="flex flex-col gap-6">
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
          <section>
            <h2 className="label mb-2">Splits</h2>
            <ul className="border-t border-line">
              {active.map((s, i) => (
                <li key={s.id} className="flex items-center gap-1 border-b border-line py-1">
                  <ReorderButtons index={i} count={active.length} label={s.name} onMove={(d) => move(s, d)} />
                  <Link href={`/plan/split?id=${s.id}`} className="flex min-h-16 min-w-0 flex-1 flex-col justify-center pl-1">
                    <span className="truncate text-[17px] font-semibold tracking-[-0.01em]">{s.name}</span>
                    <span className="truncate text-[13px] text-muted">
                      <span className="num font-medium text-ink">{s.days.filter((d) => !d.archived_at).length}</span> days
                      {s.days.length > 0 && <span className="text-dim">{` · ${s.days.filter((d) => !d.archived_at).map((d) => d.name).join(", ")}`}</span>}
                    </span>
                  </Link>
                  <button onClick={() => setMenu(s)} aria-label={`Options for ${s.name}`} className="grid size-11 place-items-center rounded-full text-dim hover:bg-surface-2 hover:text-muted">
                    <IconMore />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <Link href="/exercises" className="flex min-h-14 items-center justify-between rounded-2xl border border-line bg-surface px-4 active:bg-surface-2">
          <span className="font-semibold">Exercise library</span>
          <IconChevronRight className="text-dim" />
        </Link>

        {archived.length > 0 && (
          <section>
            <button className="label flex min-h-11 items-center gap-1.5 hover:text-muted" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived}>
              {showArchived ? <IconChevronDown className="size-3.5" /> : <IconChevronRight className="size-3.5" />} Archived ({archived.length})
            </button>
            {showArchived && (
              <ul className="mt-1 border-t border-line">
                {archived.map((s) => (
                  <li key={s.id} className="flex min-h-14 items-center gap-2 border-b border-line">
                    <span className="min-w-0 flex-1 truncate font-medium text-muted">{s.name}</span>
                    <button onClick={() => setMenu(s)} aria-label={`Options for ${s.name}`} className="grid size-11 place-items-center rounded-full text-dim hover:bg-surface-2 hover:text-muted">
                      <IconMore />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      <NameSheet
        open={creating}
        title="New split"
        cta="Create split"
        onClose={() => setCreating(false)}
        onSubmit={async (name) => {
          await createSplit(ownerId(), name, active.length);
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
