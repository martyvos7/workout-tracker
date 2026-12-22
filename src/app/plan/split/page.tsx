"use client";
import { tr, trText } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ActionsSheet, NameSheet, ReorderButtons } from "@/components/RowActions";
import { IconMore, IconPlus } from "@/components/LineIcons";
import { Button, EmptyState, ErrorState, LinkButton, PageHeader, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getExercises, getPlanTree, ownerId, type PlanTree } from "@/lib/data";
import { saveSplitAsTemplate } from "@/lib/templates-api";
import { createDay, deleteDay, duplicateDay, nextOrder, reorder, updateDay } from "@/lib/plans";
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
  const { user, profile } = useAuth();
  const { data, error, loading, stale, reload } = useLoad((mode) => getPlanTree(mode), [user?.id], { savedFirst: true });
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<Day | null>(null);
  const [renaming, setRenaming] = useState<Day | null>(null);
  const [opError, setOpError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedTemplate, setSavedTemplate] = useState<string | null>(null);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !user) return null;
  const split = data.splits.find((s) => s.id === id);
  if (!split && loading) return <Spinner />;
  if (!split) return <EmptyState title={tr`Split not found`} action={<LinkButton href="/plan">{tr`Back to Plan`}</LinkButton>} />;

  const days = split.days.filter((d) => !d.archived_at);
  const archived = split.days.filter((d) => d.archived_at);

  const run = async (fn: () => Promise<unknown>) => {
    setOpError(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setOpError(trText((e as Error).message));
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
        subtitle={split.archived_at ? tr`Archived split` : tr`${days.length} workout days`}
        back="/plan"
        action={
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            <IconPlus className="size-4" />
            {tr`Day`}
          </Button>
        }
      />
      <StaleBanner show={stale} />
      {opError && (
        <p role="alert" className="mb-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {opError}
        </p>
      )}
      {days.length === 0 ? (
        <EmptyState
          title={tr`No workout days yet`}
          body={tr`Add the days in this split, e.g. Push, Pull, Legs. Days run in this order, but you can start any day any time.`}
          action={
            <Button variant="primary" onClick={() => setCreating(true)}>
              {tr`Add a day`}
            </Button>
          }
        />
      ) : (
        <section>
          <h2 className="label mb-2">{tr`Workout days`}</h2>
          <ul className="border-t border-line">
            {days.map((d, i) => (
              <li key={d.id} className="flex items-center gap-1 border-b border-line py-1">
                <ReorderButtons index={i} count={days.length} label={d.name} onMove={(dir) => move(d, dir)} />
                <Link href={`/plan/day?id=${d.id}`} className="flex min-h-16 min-w-0 flex-1 flex-col justify-center pl-1">
                  <span className="truncate text-[17px] font-semibold tracking-[-0.01em]">{d.name}</span>
                  <span className="text-[13px] text-muted">
                    {d.planned.length === 1 ? trx`${<span className="num font-medium text-ink">{d.planned.length}</span>} exercise` : trx`${<span className="num font-medium text-ink">{d.planned.length}</span>} exercises`}
                  </span>
                </Link>
                <button onClick={() => setMenu(d)} aria-label={tr`Options for ${d.name}`} className="grid size-11 place-items-center rounded-full text-dim hover:bg-surface-2 hover:text-muted">
                  <IconMore />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {profile?.is_trainer && profile.trainer_mode && days.length > 0 && (
        <div className="mt-5 flex flex-col gap-2">
          <Button onClick={() => (setSavedTemplate(null), setSaving(true))}>{tr`Save as template`}</Button>
          {savedTemplate && (
            <p role="status" className="text-sm text-ink">
              {trx`Saved as “${savedTemplate}”. ${<Link href="/clients/templates" className="font-semibold text-accent underline underline-offset-2">
                {tr`See templates`}
              </Link>}`}
            </p>
          )}
        </div>
      )}
      {archived.length > 0 && (
        <section className="mt-6">
          <h2 className="label mb-2">{tr`Archived days`}</h2>
          <ul className="border-t border-line">
            {archived.map((d) => (
              <li key={d.id} className="flex min-h-14 items-center gap-2 border-b border-line">
                <span className="min-w-0 flex-1 truncate font-medium text-muted">{d.name}</span>
                <button onClick={() => setMenu(d)} aria-label={tr`Options for ${d.name}`} className="grid size-11 place-items-center rounded-full text-dim hover:bg-surface-2 hover:text-muted">
                  <IconMore />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <NameSheet
        open={creating}
        title={tr`New workout day`}
        cta={tr`Add day`}
        onClose={() => setCreating(false)}
        onSubmit={async (name) => {
          await createDay(ownerId(), split.id, name, nextOrder(split.days));
          setCreating(false);
          reload();
        }}
      />
      <NameSheet
        open={!!renaming}
        title={tr`Rename day`}
        initial={renaming?.name}
        cta={tr`Save`}
        onClose={() => setRenaming(null)}
        onSubmit={async (name) => {
          await updateDay(renaming!.id, { name });
          setRenaming(null);
          reload();
        }}
      />
      <NameSheet
        open={saving}
        title={tr`Save as template`}
        initial={split.name}
        cta={tr`Save template`}
        onClose={() => setSaving(false)}
        onSubmit={async (name) => {
          const ex = await getExercises();
          const names = new Map(ex.data.map((e) => [e.id, e.name]));
          const t = await saveSplitAsTemplate(user.id, name, split, (eid) => names.get(eid));
          setSaving(false);
          setSavedTemplate(t.name);
        }}
      />
      <ActionsSheet
        open={!!menu}
        title={menu?.name ?? ""}
        onClose={() => setMenu(null)}
        actions={
          menu
            ? [
                { label: tr`Rename`, onClick: () => (setRenaming(menu), setMenu(null)) },
                {
                  label: tr`Duplicate`,
                  onClick: () => {
                    const m = menu;
                    setMenu(null);
                    void run(() => duplicateDay(ownerId(), m, m.planned, nextOrder(split.days)));
                  },
                },
                {
                  label: menu.archived_at ? tr`Unarchive` : tr`Archive`,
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
                label: tr`Delete day`,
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
