/**
 * Plate calculator: which plates go on each side of the bar for a total weight.
 * Pure logic (no React), so it is unit-tested.
 */

export const BAR_KG = 20;
export const PLATES_KG = [25, 20, 15, 10, 5, 2.5, 1.25];

export interface PlateLoad {
  bar: number;
  perSide: number[];
  /** kg per side that can't be made with plates (0 when exact) */
  leftover: number;
  /** total actually loaded */
  loaded: number;
}

/** Plates per side, largest first. Null when the weight is lighter than the bar. */
export function platesFor(totalKg: number, opts?: { bar?: number; plates?: number[] }): PlateLoad | null {
  const bar = opts?.bar ?? BAR_KG;
  const plates = [...(opts?.plates ?? PLATES_KG)].sort((a, b) => b - a);
  if (!Number.isFinite(totalKg) || totalKg < bar) return null;
  // Work in grams so 1.25 kg steps never drift.
  const g = (kg: number) => Math.round(kg * 1000);
  let side = Math.floor((g(totalKg) - g(bar)) / 2);
  const perSide: number[] = [];
  for (const p of plates) {
    const pg = g(p);
    if (pg <= 0) continue;
    while (side >= pg) {
      perSide.push(p);
      side -= pg;
    }
  }
  const leftover = Math.round(side / 10) / 100;
  const loaded = (g(bar) + 2 * perSide.reduce((a, p) => a + g(p), 0)) / 1000;
  return { bar, perSide, leftover, loaded };
}

/** Competition-style plate colours. */
export function plateColor(kg: number): string {
  switch (kg) {
    case 25: return "#d62828";
    case 20: return "#1f5fbf";
    case 15: return "#e0b000";
    case 10: return "#2e8b3e";
    case 5: return "#e8e8e8";
    case 2.5: return "#222";
    case 1.25: return "#9aa0a6";
    default: return "#777";
  }
}

/** Relative plate height (0..1) for drawing. */
export function plateHeight(kg: number): number {
  if (kg >= 20) return 1;
  if (kg >= 15) return 0.9;
  if (kg >= 10) return 0.78;
  if (kg >= 5) return 0.6;
  if (kg >= 2.5) return 0.48;
  return 0.4;
}
