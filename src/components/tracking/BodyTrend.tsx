"use client";
import { tr, trText } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { Button, cx, ErrorState, Field, inputCls, Segmented, Sheet, Spinner } from "@/components/ui";
import { fmtDateLong } from "@/lib/dates";
import {
  addDays,
  addWater,
  dayKey,
  fetchMetrics,
  fmtCount,
  fmtKg,
  fmtLitres,
  parseCount,
  parseDay,
  parseWeight,
  saveMetric,
  trendChange,
  usePendingMetrics,
  WATER_STEP_ML,
  weightTrend,
  windowAverage,
  withPending,
  type DailyMetric,
} from "@/lib/tracking";
import { useLoad } from "@/lib/useLoad";

const WeightChart = dynamic(() => import("./WeightChart").then((m) => m.WeightChart), { ssr: false, loading: () => <div className="h-52 w-full" /> });

type Range = "30" | "90";
const longDay = (day: string) => fmtDateLong(parseDay(day).toISOString());

/** Weight trend, 7-day averages and the day list. `editable` for the owner; read-only for a trainer. */
export function BodyTrend({ userId, editable }: { userId: string; editable: boolean }) {
  const today = dayKey();
  const { data, error, loading, reload } = useLoad(() => fetchMetrics(userId, addDays(today, -89), today), [userId, today]);
  const pending = usePendingMetrics(editable ? userId : null);
  const [range, setRange] = useState<Range>("30");
  const [editing, setEditing] = useState<string | null>(null);

  const rows = useMemo(() => (data ? (editable ? withPending(data, pending, userId) : data) : []), [data, pending, editable, userId]);
  const days = Number(range);
  const points = useMemo(() => weightTrend(rows, today, days), [rows, today, days]);
  const change = trendChange(points);
  const w7 = windowAverage(rows, "weight_kg", today);
  const s7 = windowAverage(rows, "steps", today);
  const h7 = windowAverage(rows, "water_ml", today);
  const from = addDays(today, -(days - 1));
  const list = rows.filter((r) => r.day >= from && (r.weight_kg !== null || r.steps !== null || r.water_ml !== null)).reverse();
  const pendingDays = new Set(pending.filter((p) => p.user_id === userId).map((p) => p.day));

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  return (
    <div className="flex flex-col gap-6">
      <section>
        <h2 className="label mb-2">{tr`Last 7 days · average`}</h2>
        <div className="grid grid-cols-3 divide-x divide-line border-y border-line">
          <Stat value={fmtKg(w7?.avg)} unit="kg" label={tr`Weight`} />
          <Stat value={fmtCount(s7?.avg)} label={tr`Steps`} />
          <Stat value={fmtLitres(h7?.avg)} unit="L" label={tr`Water`} />
        </div>
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className="label">{tr`Weight trend`}</h2>
          {change !== null && (
            <span className="num text-[13px] text-muted">
              {trx`${<span className="font-semibold text-ink">
                {change > 0 ? "+" : change < 0 ? "−" : "±"}
                {Math.abs(change).toFixed(1)} kg
              </span>} in ${days} days`}
            </span>
          )}
        </div>
        <Segmented
          label={tr`Range`}
          value={range}
          onChange={setRange}
          options={[
            { value: "30", label: tr`30 days` },
            { value: "90", label: tr`90 days` },
          ]}
        />
        <div className="mt-3">
          <WeightChart points={points} />
        </div>
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between gap-3 border-b border-line pb-2">
          <h2 className="label">{tr`Days`}</h2>
          {editable && (
            <button onClick={() => setEditing(addDays(today, -1))} className="-my-2 py-2 text-[13px] font-semibold text-accent">
              {tr`Log a past day`}
            </button>
          )}
        </div>
        {list.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">{editable ? tr`Nothing logged yet. Add today's numbers on the Today screen or tap Log a past day.` : tr`Nothing logged in this period.`}</p>
        ) : (
          <ul>
            {list.map((r) => {
              const inner = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium text-dim">
                      {r.day === today ? tr`Today` : longDay(r.day)}
                      {pendingDays.has(r.day) && <span className="text-warn">{tr` · not synced yet`}</span>}
                    </span>
                    <span className="num mt-0.5 flex gap-4 text-[15px] font-semibold">
                      <span>{fmtKg(r.weight_kg)} <span className="text-[12px] font-medium text-dim">kg</span></span>
                      <span>{fmtCount(r.steps)} <span className="text-[12px] font-medium text-dim">{tr`steps`}</span></span>
                      <span>{fmtLitres(r.water_ml)} <span className="text-[12px] font-medium text-dim">L</span></span>
                    </span>
                  </span>
                </>
              );
              return (
                <li key={r.day} className="border-b border-line">
                  {editable ? (
                    <button onClick={() => setEditing(r.day)} className="flex min-h-14 w-full items-center gap-3 py-2.5 text-left active:bg-surface-2">
                      {inner}
                      <span className="text-[13px] text-dim">{tr`Edit`}</span>
                    </button>
                  ) : (
                    <div className="flex min-h-14 items-center gap-3 py-2.5">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {editable && editing && (
        <DaySheet
          key={editing}
          userId={userId}
          day={editing}
          row={rows.find((r) => r.day === editing) ?? null}
          onClose={() => setEditing(null)}
          onPickDay={setEditing}
          onSaved={reload}
        />
      )}
    </div>
  );
}

function Stat({ value, unit, label }: { value: string; unit?: string; label: string }) {
  return (
    <div className="min-w-0 py-3 pl-4 first:pl-0">
      <p className="num truncate text-[22px] font-bold leading-tight tracking-[-0.03em]">
        {value}
        {unit && value !== "—" && <span className="ml-1 text-[12px] font-medium text-dim">{unit}</span>}
      </p>
      <p className="label mt-0.5 truncate">{label}</p>
    </div>
  );
}

/** Edit one day's numbers. */
function DaySheet({ userId, day, row, onClose, onPickDay, onSaved }: { userId: string; day: string; row: DailyMetric | null; onClose: () => void; onPickDay: (d: string) => void; onSaved: () => void }) {
  const today = dayKey();
  const [weight, setWeight] = useState(row?.weight_kg != null ? row.weight_kg.toFixed(1) : "");
  const [steps, setSteps] = useState(row?.steps != null ? String(row.steps) : "");
  const [water, setWater] = useState<number | null>(row?.water_ml ?? null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setMsg(null);
    let patch;
    try {
      patch = { weight_kg: parseWeight(weight), steps: parseCount(steps, 200000, tr`Steps`), water_ml: water };
    } catch (e) {
      setMsg({ ok: false, text: trText((e as Error).message) });
      return;
    }
    setBusy(true);
    const ok = await saveMetric(userId, day, patch);
    setBusy(false);
    if (ok) {
      onSaved();
      onClose();
    } else setMsg({ ok: false, text: tr`Couldn't reach the server. Kept on this phone; it will retry.` });
  };

  return (
    <Sheet open onClose={onClose} title={day === today ? tr`Today` : longDay(day)}>
      <div className="flex flex-col gap-4">
        <Field label={tr`Day`}>
          <input className={inputCls} type="date" max={today} value={day} onChange={(e) => e.target.value && e.target.value <= today && onPickDay(e.target.value)} />
        </Field>
        <Field label={tr`Weight (kg)`}>
          <input className={cx(inputCls, "num")} inputMode="decimal" placeholder="—" value={weight} onChange={(e) => setWeight(e.target.value)} />
        </Field>
        <Field label={tr`Steps`}>
          <input className={cx(inputCls, "num")} inputMode="numeric" placeholder="—" value={steps} onChange={(e) => setSteps(e.target.value)} />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-muted">{tr`Water`}</span>
          <div className="flex items-center gap-2">
            <span className="num min-w-0 flex-1 text-[22px] font-bold">
              {fmtLitres(water ?? 0)} <span className="text-[13px] font-medium text-dim">L</span>
            </span>
            <Button size="sm" onClick={() => setWater((w) => (w ? addWater(w, -WATER_STEP_ML) : null))} disabled={!water} aria-label={tr`Remove 250 ml`}>
              −250
            </Button>
            <Button size="sm" onClick={() => setWater((w) => addWater(w))} aria-label={tr`Add 250 ml`}>
              +250
            </Button>
          </div>
        </div>
        {msg && (
          <p role="alert" className={msg.ok ? "text-sm text-accent" : "text-sm text-danger"}>
            {msg.text}
          </p>
        )}
        <Button variant="primary" onClick={() => void save()} disabled={busy}>
          {busy ? tr`Saving…` : tr`Save`}
        </Button>
      </div>
    </Sheet>
  );
}
