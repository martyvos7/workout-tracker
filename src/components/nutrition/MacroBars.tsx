"use client";
import { tr } from "@/lib/i18n";
import { cx } from "@/components/ui";
import { fill, type Macros, type Targets } from "@/lib/nutrition";

const ROWS = [
  { key: "kcal", label: tr`Calories`, unit: "kcal" },
  { key: "protein_g", label: tr`Protein`, unit: "g" },
  { key: "carbs_g", label: tr`Carbs`, unit: "g" },
  { key: "fat_g", label: tr`Fat`, unit: "g" },
] as const;

export const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "–" : Math.round(n).toLocaleString());

/** Totals vs targets: big tabular numbers with thin bars. Without targets, just the totals. */
export function MacroBars({ totals, targets, compact }: { totals: Macros; targets: Targets | null; compact?: boolean }) {
  return (
    <div className={cx("grid gap-x-5", compact ? "grid-cols-4 gap-y-1" : "grid-cols-2 gap-y-4")}>
      {ROWS.map((r) => {
        const target = targets?.[r.key] ?? null;
        const f = fill(totals[r.key], target);
        const over = target !== null && target > 0 && totals[r.key] > target * 1.05;
        return (
          <div key={r.key} className="min-w-0">
            <div className="label">{r.label}</div>
            <div className={cx("num mt-1 flex items-baseline gap-1 leading-none", compact ? "text-[17px]" : "text-[26px]")}>
              <span className={cx("font-bold tracking-tight", over && "text-accent")}>{fmt(totals[r.key])}</span>
              {target !== null && <span className="text-[12px] font-medium text-dim">/ {fmt(target)}</span>}
              {!compact && <span className="text-[12px] font-medium text-dim">{r.unit}</span>}
            </div>
            {f !== null && (
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-line" role="meter" aria-label={tr`${r.label} vs target`} aria-valuemin={0} aria-valuemax={target ?? 0} aria-valuenow={Math.round(totals[r.key])}>
                <div className={cx("h-full rounded-full", over ? "bg-accent" : "bg-ink")} style={{ width: `${f * 100}%` }} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** "520 kcal · P 40 · C 55 · F 12" */
export function MacroLine({ m, className }: { m: Macros; className?: string }) {
  return (
    <span className={cx("num text-[12.5px] text-muted", className)}>
      {fmt(m.kcal)} kcal · P {fmt(m.protein_g)} · C {fmt(m.carbs_g)} · F {fmt(m.fat_g)}
    </span>
  );
}
