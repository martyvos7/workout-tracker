"use client";
import { tr, trText } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import { useState } from "react";
import { Button, Field, inputCls } from "@/components/ui";
import { kcalFromMacros, type Targets } from "@/lib/nutrition";

const toStr = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
const toInt = (s: string): number | null => {
  if (s.trim() === "") return null;
  const n = Math.round(Number(s.replace(",", ".")));
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};

/** Daily kcal / protein / carbs / fat. Empty fields are saved as "no target". */
export function TargetsForm({ initial, onSave }: { initial: Targets | null; onSave: (t: Targets) => Promise<void> }) {
  const [v, setV] = useState({ kcal: toStr(initial?.kcal), protein_g: toStr(initial?.protein_g), carbs_g: toStr(initial?.carbs_g), fat_g: toStr(initial?.fat_g) });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const parsed = { kcal: toInt(v.kcal), protein_g: toInt(v.protein_g), carbs_g: toInt(v.carbs_g), fat_g: toInt(v.fat_g) };
  const invalid = Object.values(parsed).some((n) => Number.isNaN(n));
  const fromMacros = parsed.protein_g !== null && parsed.carbs_g !== null && parsed.fat_g !== null && !invalid ? kcalFromMacros({ protein_g: parsed.protein_g, carbs_g: parsed.carbs_g, fat_g: parsed.fat_g }) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (invalid) return setMsg({ ok: false, text: tr`Use whole numbers, 0 or more.` });
    setBusy(true);
    setMsg(null);
    try {
      await onSave(parsed);
      setMsg({ ok: true, text: tr`Targets saved.` });
    } catch (x) {
      setMsg({ ok: false, text: trText((x as Error).message) });
    } finally {
      setBusy(false);
    }
  };

  const input = (k: keyof typeof v, label: string) => (
    <Field label={label}>
      <input className={`${inputCls} num`} inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} placeholder="–" />
    </Field>
  );

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        {input("kcal", tr`Calories (kcal)`)}
        {input("protein_g", tr`Protein (g)`)}
        {input("carbs_g", tr`Carbs (g)`)}
        {input("fat_g", tr`Fat (g)`)}
      </div>
      {fromMacros !== null && (
        <p className="text-xs text-dim">
          {trx`Macros add up to ${<span className="num">{fromMacros.toLocaleString()}</span>} kcal. `}
          {parsed.kcal !== fromMacros && (
            <button type="button" className="text-muted underline underline-offset-2" onClick={() => setV({ ...v, kcal: String(fromMacros) })}>
              {tr`Use that`}
            </button>
          )}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={busy || invalid}>
        {tr`Save targets`}
      </Button>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-accent" : "text-sm text-danger"}>
          {msg.text}
        </p>
      )}
    </form>
  );
}
