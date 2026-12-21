"use client";
import { tr, trText } from "@/lib/i18n";
import Link from "next/link";
import { useMemo, useState } from "react";
import { cx } from "@/components/ui";
import { addWater, dayKey, fetchMetrics, fmtLitres, parseCount, parseWeight, saveMetric, usePendingMetrics, withPending, type MetricPatch } from "@/lib/tracking";
import { useLoad } from "@/lib/useLoad";

/** Compact log for today's weight, steps and water (Today screen). */
export function TodayBody({ userId }: { userId: string }) {
  const today = dayKey();
  const { data, error, loading, reload, setData } = useLoad(() => fetchMetrics(userId, today, today), [userId, today]);
  const pending = usePendingMetrics(userId);
  const row = useMemo(() => withPending(data ?? [], pending, userId).find((r) => r.day === today) ?? null, [data, pending, userId, today]);
  const unsynced = pending.some((p) => p.user_id === userId && p.day === today);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async (patch: MetricPatch) => {
    setErr(null);
    setSaving(true);
    // Show the new value straight away; the queue keeps it if the save fails.
    setData((rows) => withPending(rows ?? [], [{ user_id: userId, day: today, patch }], userId));
    await saveMetric(userId, today, patch);
    setSaving(false);
  };

  return (
    <section className="mt-8">
      <div className="flex items-baseline justify-between gap-2">
        <p className="label">{tr`Body today`}</p>
        <Link href="/track" className="-my-2 py-2 text-[13px] font-semibold text-accent">
          {tr`Trend`}
        </Link>
      </div>
      {loading && !data ? (
        <div className="mt-2 h-[147px] animate-pulse border-y border-line" aria-label={tr`Loading`} />
      ) : error && !data ? (
        <p className="mt-2 border-y border-line py-4 text-[13px] text-muted">
          {tr`Couldn't load today's numbers. `}
          <button onClick={reload} className="font-semibold text-accent">
            {tr`Try again`}
          </button>
        </p>
      ) : (
        <div className="mt-2 border-t border-line">
          <NumberRow
            key={`w:${row?.weight_kg ?? ""}`}
            label={tr`Weight`}
            unit="kg"
            mode="decimal"
            initial={row?.weight_kg != null ? row.weight_kg.toFixed(1) : ""}
            parse={parseWeight}
            onSave={(v) => save({ weight_kg: v })}
            onError={setErr}
          />
          <NumberRow
            key={`s:${row?.steps ?? ""}`}
            label={tr`Steps`}
            mode="numeric"
            initial={row?.steps != null ? String(row.steps) : ""}
            parse={(s) => parseCount(s, 200000, tr`Steps`)}
            onSave={(v) => save({ steps: v })}
            onError={setErr}
          />
          <div className="flex min-h-12 items-center gap-3 border-b border-line py-1.5">
            <span className="w-16 shrink-0 text-[15px] font-medium">{tr`Water`}</span>
            <span className="num min-w-0 flex-1 text-[20px] font-bold tracking-[-0.02em]">
              {fmtLitres(row?.water_ml ?? 0)} <span className="text-[12px] font-medium text-dim">L</span>
            </span>
            <button
              onClick={() => void save({ water_ml: addWater(row?.water_ml ?? null, -250) })}
              disabled={!row?.water_ml}
              aria-label={tr`Remove 250 ml`}
              className="num min-h-10 rounded-xl px-2.5 text-[13px] font-semibold text-muted disabled:opacity-30"
            >
              −250
            </button>
            <button onClick={() => void save({ water_ml: addWater(row?.water_ml ?? null) })} aria-label={tr`Add 250 ml`} className="num min-h-10 rounded-xl border border-line px-3 text-[13px] font-semibold active:scale-[0.97]">
              +250 ml
            </button>
          </div>
          <p role={err ? "alert" : "status"} className={cx("mt-1.5 min-h-[18px] text-[12px]", err ? "text-danger" : unsynced ? "text-warn" : "text-dim")}>
            {err ?? (saving ? tr`Saving…` : unsynced ? tr`Not synced yet. Kept on this phone, retrying.` : "")}
          </p>
        </div>
      )}
    </section>
  );
}

function NumberRow({ label, unit, mode, initial, parse, onSave, onError }: { label: string; unit?: string; mode: "decimal" | "numeric"; initial: string; parse: (s: string) => number | null; onSave: (v: number | null) => void; onError: (e: string | null) => void }) {
  const [v, setV] = useState(initial);
  const commit = () => {
    if (v.trim() === initial) return;
    try {
      const n = parse(v);
      onError(null);
      onSave(n);
    } catch (e) {
      onError(trText((e as Error).message));
    }
  };
  return (
    <label className="flex min-h-12 items-center gap-3 border-b border-line py-1.5">
      <span className="w-16 shrink-0 text-[15px] font-medium">{label}</span>
      <input
        className="num min-w-0 flex-1 bg-transparent text-[20px] font-bold tracking-[-0.02em] text-ink placeholder:text-dim focus:outline-none"
        inputMode={mode}
        enterKeyHint="done"
        placeholder="—"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
      />
      {unit && <span className="text-[12px] font-medium text-dim">{unit}</span>}
    </label>
  );
}
