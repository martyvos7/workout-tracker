"use client";
import { tr, trText } from "@/lib/i18n";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { FoodPicker } from "@/components/nutrition/FoodPicker";
import { MacroBars, MacroLine } from "@/components/nutrition/MacroBars";
import { TargetsForm } from "@/components/nutrition/TargetsForm";
import { ActionsSheet, NameSheet, ReorderButtons } from "@/components/RowActions";
import { Button, EmptyState, ErrorState, Field, inputCls, LinkButton, PageHeader, Segmented, Sheet, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { dayLabel, groupByMeal, hasTargets, itemMacros, lastDays, localDay, optionTotals, parseGrams, planDayTotals, sumMacros, totalsByDay, type PlanItem, type PlanOption, type PlanSlot, type Targets } from "@/lib/nutrition";
import * as nd from "@/lib/nutrition-data";
import { listClients } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

export default function ClientNutritionPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <ClientNutrition />
    </Suspense>
  );
}

type Tab = "plan" | "targets" | "log";

function ClientNutrition() {
  const id = useSearchParams().get("id");
  const { user } = useAuth();
  const clients = useLoad(() => listClients(), [user?.id]);
  const targets = useLoad(() => (id ? nd.getTargets(id) : Promise.resolve(null)), [id]);
  const [tab, setTab] = useState<Tab>("plan");
  const client = clients.data?.find((c) => c.client_id === id) ?? null;

  if (clients.loading && !clients.data) return <Spinner />;
  if (clients.error && !clients.data) return <ErrorState error={clients.error} onRetry={clients.reload} />;
  if (!client || !user || !id) return <EmptyState title={tr`Client not found`} action={<LinkButton href="/clients">{tr`Back to Clients`}</LinkButton>} />;
  const t = hasTargets(targets.data) ? targets.data : null;

  return (
    <>
      <PageHeader title={tr`Nutrition`} subtitle={client.username} back={`/clients/view?id=${id}`} />
      <div className="flex flex-col gap-6">
        <Segmented
          label={tr`Section`}
          value={tab}
          onChange={setTab}
          options={[
            { value: "plan", label: tr`Meal plan` },
            { value: "targets", label: tr`Targets` },
            { value: "log", label: tr`Log` },
          ]}
        />
        {targets.error && !targets.data ? (
          <ErrorState error={targets.error} onRetry={targets.reload} />
        ) : targets.loading && !targets.data && tab !== "plan" ? (
          <Spinner />
        ) : tab === "targets" ? (
          <section>
            <p className="mb-4 text-sm text-muted">{tr`Daily targets for ${client.username}. Leave a field empty for no target.`}</p>
            <TargetsForm
              key={JSON.stringify(targets.data)}
              initial={targets.data}
              onSave={async (v) => {
                await nd.saveTargets(id, v);
                targets.reload();
              }}
            />
          </section>
        ) : tab === "log" ? (
          <LogView clientId={id} targets={t} />
        ) : (
          <PlanView clientId={id} trainerId={user.id} targets={t} />
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Last 7 days of the client's log
// ---------------------------------------------------------------------------
function LogView({ clientId, targets }: { clientId: string; targets: Targets | null }) {
  const today = localDay();
  const days = lastDays(today, 7);
  const { data, error, loading, reload } = useLoad(() => nd.listLogs(clientId, days[6], today), [clientId, today]);
  const [open, setOpen] = useState<string | null>(today);
  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const logs = data ?? [];
  if (logs.length === 0) return <EmptyState title={tr`Nothing logged yet`} body={tr`Food the client logs in the last 7 days shows here.`} />;
  const byDay = totalsByDay(logs);
  return (
    <ul className="border-t border-line">
      {days.map((d) => {
        const dayLogs = logs.filter((l) => l.day === d);
        const totals = byDay[d] ?? sumMacros([]);
        const isOpen = open === d && dayLogs.length > 0;
        return (
          <li key={d} className="border-b border-line">
            <button type="button" className="flex w-full flex-col gap-2 py-3 text-left disabled:cursor-default" disabled={dayLogs.length === 0} onClick={() => setOpen(isOpen ? null : d)} aria-expanded={isOpen}>
              <span className="flex items-baseline justify-between">
                <span className="text-[15px] font-semibold">{dayLabel(d, today)}</span>
                <span className="text-[12.5px] text-dim">{dayLogs.length ? (dayLogs.length === 1 ? tr`${dayLogs.length} item` : tr`${dayLogs.length} items`) : tr`Nothing logged`}</span>
              </span>
              {dayLogs.length > 0 && <MacroBars totals={totals} targets={targets} compact />}
            </button>
            {isOpen &&
              groupByMeal(dayLogs).map((g) => (
                <div key={g.meal} className="pb-3">
                  <p className="label">{trText(g.meal)}</p>
                  <ul>
                    {g.logs.map((l) => (
                      <li key={l.id} className="flex items-baseline gap-3 py-1.5">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-ink">{l.name}</span>
                          <MacroLine m={l} />
                        </span>
                        {l.grams !== null && <span className="num shrink-0 text-sm text-muted">{Math.round(l.grams)} g</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Meal plan builder
// ---------------------------------------------------------------------------
type NameAsk = { title: string; initial?: string; cta: string; submit: (name: string) => Promise<void> };
type ActionsAsk = { title: string; actions: { label: string; onClick: () => void }[]; destructive?: { label: string; onConfirm: () => void } };

function PlanView({ clientId, trainerId, targets }: { clientId: string; trainerId: string; targets: Targets | null }) {
  const plans = useLoad(() => nd.listPlans(clientId), [clientId]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const list = plans.data ?? [];
  const plan = list.find((p) => p.id === pickedId) ?? list.find((p) => p.active) ?? list[list.length - 1] ?? null;
  const tree = useLoad(() => (plan ? nd.loadPlanTree(plan.id) : Promise.resolve([] as PlanSlot[])), [plan?.id]);
  const [nameAsk, setNameAsk] = useState<NameAsk | null>(null);
  const [actions, setActions] = useState<ActionsAsk | null>(null);
  const [addTo, setAddTo] = useState<PlanOption | null>(null);
  const [editItem, setEditItem] = useState<PlanItem | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(trText((e as Error).message));
    }
    tree.reload();
  };

  const newPlan = () =>
    setNameAsk({
      title: tr`New meal plan`,
      cta: tr`Create`,
      submit: async (name) => {
        const p = await nd.createPlan(clientId, trainerId, name, true);
        for (const [i, m] of ["Breakfast", "Lunch", "Dinner"].entries()) await nd.addSlot(p.id, m, i);
        setPickedId(p.id);
        setNameAsk(null);
        plans.reload();
      },
    });

  if (plans.loading && !plans.data) return <Spinner />;
  if (plans.error && !plans.data) return <ErrorState error={plans.error} onRetry={plans.reload} />;

  const slots = tree.data ?? [];
  const sheets = (
    <>
      <NameSheet open={!!nameAsk} title={nameAsk?.title ?? ""} initial={nameAsk?.initial} cta={nameAsk?.cta ?? tr`Save`} onClose={() => setNameAsk(null)} onSubmit={async (n) => {
          if (nameAsk) await nameAsk.submit(n);
        }} />
      <ActionsSheet open={!!actions} title={actions?.title ?? ""} onClose={() => setActions(null)} actions={actions?.actions ?? []} destructive={actions?.destructive} />
    </>
  );

  if (!plan)
    return (
      <>
        <EmptyState title={tr`No meal plan yet`} body={tr`Build meals with one or more options. The client logs an option with one tap.`} action={<Button variant="primary" onClick={newPlan}>{tr`New meal plan`}</Button>} />
        {sheets}
      </>
    );

  const planMenu = () =>
    setActions({
      title: plan.name,
      actions: [
        { label: tr`Rename`, onClick: () => (setActions(null), setNameAsk({ title: tr`Rename plan`, initial: plan.name, cta: tr`Save`, submit: async (n) => (await nd.renamePlan(plan.id, n), setNameAsk(null), plans.reload()) })) },
        { label: plan.active ? tr`Stop using this plan` : tr`Use this plan`, onClick: () => (setActions(null), void nd.setPlanActive(plan, !plan.active).then(plans.reload, (e) => setErr(trText((e as Error).message)))) },
        { label: tr`New meal plan`, onClick: () => (setActions(null), newPlan()) },
        ...list.filter((p) => p.id !== plan.id).map((p) => ({ label: (p.active ? tr`Open ${p.name} (in use)` : tr`Open ${p.name}`), onClick: () => (setActions(null), setPickedId(p.id)) })),
      ],
      destructive: { label: tr`Delete plan`, onConfirm: () => (setActions(null), setPickedId(null), void nd.deletePlan(plan.id).then(plans.reload, (e) => setErr(trText((e as Error).message)))) },
    });

  return (
    <>
      <section>
        <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
          <div className="min-w-0">
            <p className="truncate text-[17px] font-bold">{plan.name}</p>
            <p className="text-[12.5px] text-muted">{plan.active ? tr`In use: the client sees this plan` : tr`Not in use: the client doesn't see it`}</p>
          </div>
          <Button size="sm" onClick={planMenu}>
            {tr`Plan`}
          </Button>
        </div>
        <div className="mt-4">
          <p className="label mb-3">{tr`Day total (first option of each meal)`}</p>
          <MacroBars totals={planDayTotals(slots)} targets={targets} />
        </div>
      </section>
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}

      {tree.loading && !tree.data ? (
        <Spinner />
      ) : tree.error && !tree.data ? (
        <ErrorState error={tree.error} onRetry={tree.reload} />
      ) : (
        <>
          {slots.length === 0 && <p className="border-y border-line py-6 text-center text-sm text-muted">{tr`No meals yet. Add the first one.`}</p>}
          {slots.map((s, si) => (
            <section key={s.id}>
              <div className="flex items-center gap-2 border-b border-line pb-2">
                <ReorderButtons index={si} count={slots.length} label={trText(s.name)} onMove={(dir) => void run(() => nd.moveSlot(slots, si, dir))} />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() =>
                    setActions({
                      title: trText(s.name),
                      actions: [
                        { label: tr`Rename meal`, onClick: () => (setActions(null), setNameAsk({ title: tr`Rename meal`, initial: s.name, cta: tr`Save`, submit: async (n) => (await nd.renameSlot(s.id, n), setNameAsk(null), tree.reload()) })) },
                        { label: tr`Add option`, onClick: () => (setActions(null), void run(() => nd.addOption(s.id, tr`Option ${s.options.length + 1}`, Math.max(-1, ...s.options.map((o) => o.position)) + 1))) },
                      ],
                      destructive: { label: tr`Delete meal`, onConfirm: () => (setActions(null), void run(() => nd.deleteSlot(s.id))) },
                    })
                  }
                >
                  <span className="label !text-[13px]">{trText(s.name)}</span>
                </button>
                <button type="button" className="-my-2 py-2 text-[13px] font-semibold text-accent" onClick={() => void run(() => nd.addOption(s.id, tr`Option ${s.options.length + 1}`, Math.max(-1, ...s.options.map((o) => o.position)) + 1))}>
                  {tr`+ Option`}
                </button>
              </div>
              {s.options.map((o) => (
                <div key={o.id} className="border-b border-line py-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-[15px] font-semibold">{o.name}</p>
                    <MacroLine m={optionTotals(o)} />
                  </div>
                  <ul className="mt-1">
                    {o.items.map((i) => (
                      <li key={i.id}>
                        <button type="button" onClick={() => setEditItem(i)} className="flex min-h-11 w-full items-center gap-3 text-left">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm text-ink">{i.food?.name ?? tr`Food`}</span>
                            <MacroLine m={itemMacros(i)} className="!text-[11.5px]" />
                          </span>
                          <span className="num shrink-0 text-sm text-muted">{Math.round(i.grams)} g</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 flex flex-wrap gap-x-5">
                    <button type="button" className="min-h-11 text-[13px] font-semibold text-accent" onClick={() => setAddTo(o)}>
                      {tr`+ Food`}
                    </button>
                    <button type="button" className="min-h-11 text-[13px] font-semibold text-muted" onClick={() => void run(() => nd.duplicateOption(s, o.id))}>
                      {tr`Duplicate`}
                    </button>
                    <button
                      type="button"
                      className="min-h-11 text-[13px] font-semibold text-muted"
                      onClick={() =>
                        setActions({
                          title: o.name,
                          actions: [{ label: tr`Rename option`, onClick: () => (setActions(null), setNameAsk({ title: tr`Rename option`, initial: o.name, cta: tr`Save`, submit: async (n) => (await nd.renameOption(o.id, n), setNameAsk(null), tree.reload()) })) }],
                          destructive: { label: tr`Delete option`, onConfirm: () => (setActions(null), void run(() => nd.deleteOption(o.id))) },
                        })
                      }
                    >
                      {tr`More`}
                    </button>
                  </div>
                </div>
              ))}
            </section>
          ))}
          <Button
            className="w-full"
            onClick={() =>
              setNameAsk({
                title: tr`Add meal`,
                cta: tr`Add`,
                submit: async (n) => {
                  await nd.addSlot(plan.id, n, Math.max(-1, ...slots.map((s) => s.position)) + 1);
                  setNameAsk(null);
                  tree.reload();
                },
              })
            }
          >
            {tr`Add meal`}
          </Button>
        </>
      )}

      {sheets}
      <FoodPicker
        open={!!addTo}
        onClose={() => setAddTo(null)}
        title={addTo ? tr`Add to ${trText(addTo.name)}` : tr`Add food`}
        ownerId={trainerId}
        owners={[trainerId, clientId]}
        onPick={async (food, grams) => {
          if (!addTo) return;
          await nd.addItem(addTo.id, food.id, grams);
          setAddTo(null);
          tree.reload();
        }}
      />
      <Sheet open={!!editItem} onClose={() => setEditItem(null)} title={editItem?.food?.name ?? tr`Food`}>
        {editItem && (
          <EditItem
            key={editItem.id}
            item={editItem}
            onDone={() => {
              setEditItem(null);
              tree.reload();
            }}
          />
        )}
      </Sheet>
    </>
  );
}

function EditItem({ item, onDone }: { item: PlanItem; onDone: () => void }) {
  const [g, setG] = useState(String(item.grams));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const grams = parseGrams(g);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onDone();
    } catch (e) {
      setErr(trText((e as Error).message));
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (grams) void run(() => nd.updateItemGrams(item.id, grams));
      }}
    >
      <Field label={tr`Grams`}>
        <input className={`${inputCls} num text-2xl font-bold`} inputMode="decimal" value={g} onChange={(e) => setG(e.target.value)} />
      </Field>
      <div className="border-y border-line py-3">
        <MacroLine m={itemMacros({ food: item.food, grams: grams ?? 0 })} className="text-[15px] text-ink" />
      </div>
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={busy || !grams}>
        {tr`Save`}
      </Button>
      <Button variant="danger" disabled={busy} onClick={() => void run(() => nd.deleteItem(item.id))}>
        {tr`Remove from option`}
      </Button>
    </form>
  );
}
