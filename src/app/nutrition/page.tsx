"use client";
import { tr, trText } from "@/lib/i18n";
import { useEffect, useState } from "react";
import { FoodPicker } from "@/components/nutrition/FoodPicker";
import { MacroBars, MacroLine } from "@/components/nutrition/MacroBars";
import { TargetsForm } from "@/components/nutrition/TargetsForm";
import { Button, ConfirmButton, cx, ErrorState, Field, inputCls, PageHeader, Sheet, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { addDays, dayLabel, groupByMeal, hasTargets, localDay, mealChoices, optionToLogs, optionTotals, parseGrams, rescaleLog, scale, sumMacros, type FoodLog, type PlanOption, type PlanSlot } from "@/lib/nutrition";
import { activePlan, addLogs, deleteLog, getTargets, listLogs, loadPlanTree, saveTargets, updateLogGrams } from "@/lib/nutrition-data";
import { myTrainer } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

/** Client's food log: one day at a time, totals vs targets, the trainer's meal plan one tap away. */
export default function NutritionPage() {
  const { user } = useAuth();
  const [today, setToday] = useState(() => localDay());
  const [day, setDay] = useState(today);
  const uid = user?.id ?? "";

  // Roll "today" over if the app stays open past midnight.
  useEffect(() => {
    const iv = setInterval(() => setToday(localDay()), 60000);
    return () => clearInterval(iv);
  }, []);

  const base = useLoad(async () => {
    const [targets, plan, trainer] = await Promise.all([getTargets(uid), activePlan(uid), myTrainer().catch(() => null)]);
    const slots = plan ? await loadPlanTree(plan.id) : [];
    return { targets, plan, slots, trainer };
  }, [uid]);
  const logs = useLoad(() => listLogs(uid, day, day), [uid, day]);

  const [adding, setAdding] = useState(false);
  const [meal, setMeal] = useState("Breakfast");
  const [editing, setEditing] = useState<FoodLog | null>(null);
  const [editTargets, setEditTargets] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  if (!user || (base.loading && !base.data)) return <Spinner />;
  if (base.error && !base.data) return <ErrorState error={base.error} onRetry={base.reload} />;
  const { targets, plan, slots, trainer } = base.data!;
  const meals = mealChoices(slots.map((s) => s.name));
  const rows = logs.data ?? [];
  const totals = sumMacros(rows);

  const logOption = async (slot: PlanSlot, o: PlanOption) => {
    setMsg(null);
    try {
      await addLogs(uid, optionToLogs(o, slot.name, day));
      setMsg(tr`Logged ${trText(slot.name)}: ${o.name}.`);
      logs.reload();
    } catch (e) {
      setMsg(trText((e as Error).message));
    }
  };

  const openAdd = (m: string) => {
    setMeal(m);
    setAdding(true);
  };

  return (
    <>
      <PageHeader title={tr`Nutrition`} subtitle={plan ? plan.name : undefined} back={trainer ? "/trainer" : undefined} />
      <div className="flex flex-col gap-7">
        <div className="flex items-center justify-between border-y border-line">
          <button type="button" className="grid size-12 place-items-center text-2xl text-muted" aria-label={tr`Previous day`} onClick={() => setDay(addDays(day, -1))}>
            ‹
          </button>
          <button type="button" className="min-h-12 flex-1 text-center text-[16px] font-semibold" onClick={() => setDay(today)} aria-label={tr`Go to today`}>
            {dayLabel(day, today)}
          </button>
          <button type="button" className="grid size-12 place-items-center text-2xl text-muted disabled:opacity-25" aria-label={tr`Next day`} disabled={day >= today} onClick={() => setDay(addDays(day, 1))}>
            ›
          </button>
        </div>

        <section>
          <MacroBars totals={totals} targets={hasTargets(targets) ? targets : null} />
          <div className="mt-3 flex items-center justify-between gap-2">
            <p className="text-xs text-dim">{hasTargets(targets) ? (trainer ? tr`Targets set by ${trainer.username}.` : tr`Your daily targets.`) : trainer ? tr`No targets yet. Your trainer can set them.` : tr`No targets yet.`}</p>
            {!trainer && (
              <button type="button" className="-my-2 py-2 text-[13px] font-semibold text-accent" onClick={() => setEditTargets(true)}>
                {hasTargets(targets) ? tr`Edit targets` : tr`Set targets`}
              </button>
            )}
          </div>
        </section>

        <Button variant="primary" className="w-full" onClick={() => openAdd(meals[0])}>
          {tr`Add food`}
        </Button>
        {msg && (
          <p role="status" className="-mt-4 text-sm text-muted">
            {msg}
          </p>
        )}

        {logs.loading && !logs.data ? (
          <Spinner />
        ) : logs.error ? (
          <ErrorState error={logs.error} onRetry={logs.reload} />
        ) : rows.length === 0 ? (
          <p className="border-y border-line py-6 text-center text-sm text-muted">{day === today ? tr`Nothing logged today yet.` : tr`Nothing logged this day yet.`}</p>
        ) : (
          groupByMeal(rows, meals).map((g) => (
            <section key={g.meal}>
              <div className="flex items-baseline justify-between border-b border-line pb-2">
                <h2 className="label">{trText(g.meal)}</h2>
                <span className="num text-[12.5px] text-muted">{Math.round(sumMacros(g.logs).kcal)} kcal</span>
              </div>
              <ul>
                {g.logs.map((l) => (
                  <li key={l.id} className="border-b border-line">
                    <button type="button" onClick={() => setEditing(l)} className="flex min-h-[60px] w-full items-center gap-3 py-2 text-left">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-ink">{l.name}</span>
                        <MacroLine m={l} />
                      </span>
                      {l.grams !== null && <span className="num shrink-0 text-[15px] text-muted">{Math.round(l.grams)} g</span>}
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="py-3 text-[13px] font-semibold text-accent" onClick={() => openAdd(g.meal)}>
                {tr`+ Add to ${trText(g.meal)}`}
              </button>
            </section>
          ))
        )}

        {plan && slots.length > 0 && (
          <section>
            <h2 className="label border-b border-line pb-2">{tr`Meal plan · ${plan.name}`}</h2>
            {slots.map((s) => (
              <div key={s.id} className="border-b border-line py-3">
                <p className="text-[15px] font-semibold">{trText(s.name)}</p>
                {s.options.length === 0 && <p className="text-sm text-dim">{tr`No options yet.`}</p>}
                <ul className="mt-1">
                  {s.options.map((o) => (
                    <li key={o.id} className="flex items-center gap-3 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-ink">
                          {s.options.length > 1 && <span className="text-muted">{o.name}: </span>}
                          {o.items.map((i) => `${i.food?.name ?? tr`Food`} ${Math.round(i.grams)} g`).join(", ") || tr`Empty`}
                        </p>
                        <MacroLine m={optionTotals(o)} />
                      </div>
                      <Button size="sm" disabled={o.items.length === 0} onClick={() => void logOption(s, o)} aria-label={tr`Log ${trText(s.name)} ${o.name}`}>
                        {tr`Log|verb`}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}
      </div>

      <FoodPicker
        open={adding}
        onClose={() => setAdding(false)}
        title={tr`Add to ${trText(meal)}`}
        ownerId={uid}
        header={<MealChips meals={meals} value={meal} onChange={setMeal} />}
        onPick={async (food, grams) => {
          await addLogs(uid, [{ day, meal, name: food.name, grams, ...scale(food, grams), food_id: food.id, meal_option_id: null }]);
          setAdding(false);
          setMsg(null);
          logs.reload();
        }}
      />

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={editing?.name ?? tr`Food`}>
        {editing && (
          <EditLog
            key={editing.id}
            log={editing}
            onDone={() => {
              setEditing(null);
              logs.reload();
            }}
          />
        )}
      </Sheet>

      {!trainer && (
        <Sheet open={editTargets} onClose={() => setEditTargets(false)} title={tr`Daily targets`}>
          {editTargets && (
            <TargetsForm
              initial={targets}
              onSave={async (t) => {
                await saveTargets(uid, t);
                base.reload();
              }}
            />
          )}
        </Sheet>
      )}
    </>
  );
}

function MealChips({ meals, value, onChange }: { meals: string[]; value: string; onChange: (m: string) => void }) {
  const list = meals.includes(value) ? meals : [value, ...meals];
  return (
    <div role="radiogroup" aria-label={tr`Meal`} className="flex flex-wrap gap-2">
      {list.map((m) => (
        <button key={m} type="button" role="radio" aria-checked={m === value} onClick={() => onChange(m)} className={cx("min-h-11 rounded-xl border px-3 text-sm", m === value ? "border-accent text-ink" : "border-line text-muted")}>
          {trText(m)}
        </button>
      ))}
    </div>
  );
}

function EditLog({ log, onDone }: { log: FoodLog; onDone: () => void }) {
  const [g, setG] = useState(log.grams === null ? "" : String(log.grams));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const grams = parseGrams(g);
  const preview = grams ? rescaleLog(log, grams) : log;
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
        if (grams) void run(() => updateLogGrams(log, grams));
      }}
    >
      {log.meal && <p className="text-sm text-muted">{trText(log.meal)}</p>}
      <Field label={tr`Grams`}>
        <input className={`${inputCls} num text-2xl font-bold`} inputMode="decimal" value={g} onChange={(e) => setG(e.target.value)} />
      </Field>
      <div className="border-y border-line py-3">
        <MacroLine m={preview} className="text-[15px] text-ink" />
      </div>
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={busy || !grams || log.grams === null}>
        {tr`Save`}
      </Button>
      <ConfirmButton label={tr`Delete`} confirmLabel={tr`Tap again to delete`} onConfirm={() => void run(() => deleteLog(log.id))} />
    </form>
  );
}
