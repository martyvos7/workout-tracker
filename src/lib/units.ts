import { tr } from "./i18n.ts";
import type { Units } from "./types";

export const KG_PER_LB = 0.45359237;

/** Convert a stored kg value to the user's display unit. */
export function toDisplay(kg: number, units: Units): number {
  const v = units === "kg" ? kg : kg / KG_PER_LB;
  return roundTo(v, 0.01);
}

/** Convert a value typed in the user's unit to canonical kg (3 dp). */
export function fromDisplay(value: number, units: Units): number {
  const kg = units === "kg" ? value : value * KG_PER_LB;
  return Math.round(kg * 1000) / 1000;
}

export function roundTo(v: number, step: number): number {
  return Math.round(v / step) * step;
}

/** Trim trailing zeros: 80 -> "80", 82.5 -> "82.5", 82.25 -> "82.25". */
export function fmtNumber(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0$/, "");
}

export function fmtWeight(kg: number, units: Units, withUnit = true): string {
  const s = fmtNumber(toDisplay(kg, units));
  return withUnit ? `${s} ${units}` : s;
}

export function fmtSet(weightKg: number, reps: number, units: Units): string {
  if (weightKg === 0) return `BW × ${reps}`;
  return `${fmtWeight(weightKg, units)} × ${reps}`;
}

/** "62.5 kg × 6, 6, 5" for uniform weights, otherwise "60 × 6, 62.5 × 5". Reps only: "12, 10 reps". `w` is empty when there is no single weight to show. */
export function fmtScheme(rows: { weight_kg: number; reps: number }[], units: Units, repsOnly: boolean) {
  if (!rows.length) return null;
  const reps = rows.map((r) => r.reps).join(", ");
  if (repsOnly) return { w: "", rest: tr`${reps} reps` };
  const same = rows.every((r) => r.weight_kg === rows[0].weight_kg);
  if (same) return { w: rows[0].weight_kg === 0 ? tr`BW` : fmtWeight(rows[0].weight_kg, units), rest: ` × ${reps}` };
  return { w: "", rest: rows.map((r) => `${fmtNumber(toDisplay(r.weight_kg, units))} × ${r.reps}`).join(", ") };
}

/** Sensible step for +/- buttons in the user's unit. */
export function displayStep(incrementKg: number, units: Units): number {
  if (units === "kg") return incrementKg;
  const lb = incrementKg / KG_PER_LB;
  // Snap to common lb plate increments.
  const options = [1, 2.5, 5, 10];
  return options.reduce((best, o) => (Math.abs(o - lb) < Math.abs(best - lb) ? o : best), 5);
}

/** Total volume, rounded with thousands separators: 11857.5 kg -> "11,858 kg". */
export function fmtVolume(kg: number, units: Units): string {
  return `${Math.round(toDisplay(kg, units)).toLocaleString()} ${units}`;
}

// ---------------------------------------------------------------------------
// Cardio
// ---------------------------------------------------------------------------
export type CardioFields = { duration_sec?: number | null; distance_km?: number | null; speed_kmh?: number | null; incline_pct?: number | null; level?: number | null };

export const CARDIO_LABEL = { distance: "km", speed: "km/h", incline: tr`% incline`, level: tr`level` } as const;

/** "30 min · 5.5 km/h · 12% incline" (only the exercise's metrics that have values). */
export function fmtCardio(s: CardioFields, metrics: readonly string[] | null | undefined): string {
  const parts: string[] = [];
  const min = Math.round((s.duration_sec ?? 0) / 60);
  parts.push(`${min} min`);
  for (const m of metrics ?? []) {
    if (m === "distance" && s.distance_km) parts.push(`${+Number(s.distance_km).toFixed(2)} km`);
    if (m === "speed" && s.speed_kmh) parts.push(`${+Number(s.speed_kmh).toFixed(1)} km/h`);
    if (m === "incline" && s.incline_pct) parts.push(tr`${+Number(s.incline_pct).toFixed(1)}% incline`);
    if (m === "level" && s.level) parts.push(tr`level ${+Number(s.level).toFixed(1)}`);
  }
  return parts.join(" · ");
}
