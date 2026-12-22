/**
 * Nutrition math (pure, no imports): per-100 g scaling, totals, label conversion,
 * Open Food Facts product parsing, plan totals and day helpers.
 */
import { tr } from "./i18n.ts";

export interface Macros {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

export interface Targets {
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
}

/** A food row (values per 100 g). */
export interface Food extends Macros {
  id: string;
  owner_id: string | null;
  source: "off" | "custom";
  barcode: string | null;
  name: string;
  brand: string | null;
  serving_g: number | null;
}

/** A food before it is stored: what we parsed from Open Food Facts or a label. */
export type FoodDraft = Omit<Food, "id" | "owner_id" | "source">;

export interface FoodLog extends Macros {
  id: string;
  user_id: string;
  day: string;
  meal: string | null;
  name: string;
  grams: number | null;
  food_id: string | null;
  meal_option_id: string | null;
  created_at: string;
}

export const ZERO: Macros = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
export const MACRO_KEYS = ["kcal", "protein_g", "carbs_g", "fat_g"] as const;
export const DEFAULT_MEALS = ["Breakfast", "Lunch", "Dinner", "Snacks"];

const num = (v: unknown): number => {
  const n = typeof v === "string" ? parseFloat(v.replace(",", ".")) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : 0;
};

export function round(n: number, decimals = 1): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

/** Values for `grams` of a food given per 100 g. */
export function scale(per100: Macros, grams: number): Macros {
  const f = Math.max(0, num(grams)) / 100;
  return {
    kcal: round(num(per100.kcal) * f, 1),
    protein_g: round(num(per100.protein_g) * f, 1),
    carbs_g: round(num(per100.carbs_g) * f, 1),
    fat_g: round(num(per100.fat_g) * f, 1),
  };
}

/** Sum of any rows with macro fields (null/strings tolerated: Supabase returns numeric as number or string). */
export function sumMacros(rows: Partial<Record<keyof Macros, unknown>>[]): Macros {
  const t = { ...ZERO };
  for (const r of rows) for (const k of MACRO_KEYS) t[k] += num(r[k]);
  return { kcal: round(t.kcal, 1), protein_g: round(t.protein_g, 1), carbs_g: round(t.carbs_g, 1), fat_g: round(t.fat_g, 1) };
}

/** kcal implied by macros (4/4/9). */
export function kcalFromMacros(m: Pick<Macros, "protein_g" | "carbs_g" | "fat_g">): number {
  return round(num(m.protein_g) * 4 + num(m.carbs_g) * 4 + num(m.fat_g) * 9, 0);
}

export interface LabelInput {
  basis: "serving" | "100g";
  serving_g: string | number | null;
  kcal: string | number;
  protein_g: string | number;
  carbs_g: string | number;
  fat_g: string | number;
}

/**
 * Convert values read from a label to per-100 g. Returns an error message instead when the input
 * can't make a valid food (per-serving without a serving size, or more than 100 g of macros per 100 g).
 */
export function labelToPer100(l: LabelInput): { ok: true; per100: Macros; serving_g: number | null } | { ok: false; error: string } {
  const serving = l.serving_g === null || l.serving_g === "" ? null : num(l.serving_g);
  if (serving !== null && (serving <= 0 || serving > 5000)) return { ok: false, error: tr`Serving size must be between 0 and 5000 g.` };
  if (l.basis === "serving" && !serving) return { ok: false, error: tr`Enter the serving size in grams.` };
  const raw = { kcal: num(l.kcal), protein_g: num(l.protein_g), carbs_g: num(l.carbs_g), fat_g: num(l.fat_g) };
  if (MACRO_KEYS.some((k) => raw[k] < 0)) return { ok: false, error: tr`Values can't be negative.` };
  const f = l.basis === "serving" ? 100 / (serving as number) : 1;
  const per100: Macros = {
    kcal: round(raw.kcal * f, 1),
    protein_g: round(raw.protein_g * f, 2),
    carbs_g: round(raw.carbs_g * f, 2),
    fat_g: round(raw.fat_g * f, 2),
  };
  if (per100.kcal > 1000) return { ok: false, error: tr`That's over 1000 kcal per 100 g. Check the numbers.` };
  if (per100.protein_g + per100.carbs_g + per100.fat_g > 105) return { ok: false, error: tr`Protein, carbs and fat add up to more than 100 g per 100 g. Check the serving size.` };
  return { ok: true, per100, serving_g: serving };
}

/** EAN-8 / UPC-A / EAN-13 / GTIN-14 style barcode (digits only). */
export function cleanBarcode(s: string): string | null {
  const d = s.replace(/[\s-]/g, "");
  return /^[0-9]{6,14}$/.test(d) ? d : null;
}

type OffNutriments = Record<string, unknown>;
interface OffProduct {
  code?: unknown;
  _id?: unknown;
  product_name?: unknown;
  product_name_en?: unknown;
  generic_name?: unknown;
  brands?: unknown;
  nutriments?: OffNutriments;
  serving_quantity?: unknown;
  serving_quantity_unit?: unknown;
  serving_size?: unknown;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const has = (n: OffNutriments, k: string) => n[k] !== undefined && n[k] !== null && n[k] !== "";

/**
 * Parse an Open Food Facts product (from /api/v2/product/<code>.json `product`, or a search result)
 * into a per-100 g draft. Returns null when it lacks a name, a barcode or energy per 100 g.
 */
export function parseOffProduct(p: unknown): FoodDraft | null {
  if (!p || typeof p !== "object") return null;
  const o = p as OffProduct;
  const barcode = cleanBarcode(str(o.code) || str(o._id));
  const name = str(o.product_name) || str(o.product_name_en) || str(o.generic_name);
  const n = o.nutriments ?? {};
  if (!barcode || !name) return null;
  let kcal: number | null = null;
  if (has(n, "energy-kcal_100g")) kcal = num(n["energy-kcal_100g"]);
  else if (has(n, "energy_100g")) kcal = num(n["energy_100g"]) / 4.184; // energy_100g is kJ
  else if (has(n, "energy-kj_100g")) kcal = num(n["energy-kj_100g"]) / 4.184;
  if (kcal === null) return null;
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const m = {
    kcal: round(clamp(kcal, 1000), 1),
    protein_g: round(clamp(num(n["proteins_100g"]), 100), 2),
    carbs_g: round(clamp(num(n["carbohydrates_100g"]), 100), 2),
    fat_g: round(clamp(num(n["fat_100g"]), 100), 2),
  };
  if (m.protein_g + m.carbs_g + m.fat_g > 105) return null;
  return { barcode, name: name.slice(0, 200), brand: str(o.brands).split(",")[0].trim().slice(0, 200) || null, ...m, serving_g: parseServing(o) };
}

function parseServing(o: OffProduct): number | null {
  const unit = str(o.serving_quantity_unit).toLowerCase();
  const q = num(o.serving_quantity);
  if (q > 0 && q <= 5000 && (!unit || unit === "g" || unit === "ml")) return round(q, 1);
  const m = /([0-9]+(?:[.,][0-9]+)?)\s*(g|ml)\b/i.exec(str(o.serving_size));
  if (m) {
    const v = num(m[1]);
    if (v > 0 && v <= 5000) return round(v, 1);
  }
  return null;
}

/** Products from an Open Food Facts search response, parsed and deduplicated by barcode. */
export function parseOffSearch(json: unknown): FoodDraft[] {
  const products = (json as { products?: unknown[] } | null)?.products;
  if (!Array.isArray(products)) return [];
  const seen = new Set<string>();
  const out: FoodDraft[] = [];
  for (const p of products) {
    const d = parseOffProduct(p);
    if (d && d.barcode && !seen.has(d.barcode)) {
      seen.add(d.barcode);
      out.push(d);
    }
  }
  return out;
}

/** Open Food Facts product lookup response: the product draft, or null when not found / unusable. */
export function parseOffLookup(json: unknown): FoodDraft | null {
  const j = json as { status?: unknown; product?: unknown } | null;
  if (!j || (j.status !== 1 && j.status !== "success" && j.status !== "1")) return null;
  return parseOffProduct(j.product);
}

// ---------------------------------------------------------------------------
// Meal plans
// ---------------------------------------------------------------------------
export interface PlanItem {
  id: string;
  option_id: string;
  food_id: string;
  grams: number;
  food: Food | null;
}
export interface PlanOption {
  id: string;
  slot_id: string;
  name: string;
  position: number;
  items: PlanItem[];
}
export interface PlanSlot {
  id: string;
  meal_plan_id: string;
  name: string;
  position: number;
  options: PlanOption[];
}

export function itemMacros(i: Pick<PlanItem, "grams" | "food">): Macros {
  return i.food ? scale(i.food, i.grams) : { ...ZERO };
}

export function optionTotals(o: Pick<PlanOption, "items">): Macros {
  return sumMacros(o.items.map(itemMacros));
}

/** Day total for a plan: the first option of every meal. */
export function planDayTotals(slots: Pick<PlanSlot, "options">[]): Macros {
  return sumMacros(slots.map((s) => (s.options.length ? optionTotals(sortByPosition(s.options)[0]) : ZERO)));
}

export function sortByPosition<T extends { position: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.position - b.position);
}

/** Food log rows for one tap on a plan option. */
export function optionToLogs(o: Pick<PlanOption, "id" | "items">, meal: string, day: string): Omit<FoodLog, "id" | "user_id" | "created_at">[] {
  return o.items
    .filter((i) => i.food)
    .map((i) => ({
      day,
      meal,
      name: (i.food as Food).name,
      grams: i.grams,
      ...itemMacros(i),
      food_id: i.food_id,
      meal_option_id: o.id,
    }));
}

// ---------------------------------------------------------------------------
// Days and logs
// ---------------------------------------------------------------------------
const pad = (n: number) => String(n).padStart(2, "0");

/** Local calendar day as YYYY-MM-DD. */
export function localDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Day string shifted by n days (works across DST and month ends). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** The `count` days ending at `last` (inclusive), newest first. */
export function lastDays(last: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(last, -i));
}

/** Logs grouped by meal: known meals in their usual order first, then others, then "Other" for no meal. */
export function groupByMeal<T extends { meal: string | null }>(logs: T[], order: string[] = DEFAULT_MEALS): { meal: string; logs: T[] }[] {
  const map = new Map<string, T[]>();
  for (const l of logs) {
    const k = l.meal?.trim() || "Other";
    map.set(k, [...(map.get(k) ?? []), l]);
  }
  const rank = (m: string) => {
    const i = order.findIndex((o) => o.toLowerCase() === m.toLowerCase());
    return i === -1 ? (m === "Other" ? 1e6 : 1e3) : i;
  };
  return [...map.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0])).map(([meal, logs]) => ({ meal, logs }));
}

/** Logs per day (for the trainer's last-7-days view). */
export function totalsByDay<T extends Macros & { day: string }>(logs: T[]): Record<string, Macros> {
  const by: Record<string, T[]> = {};
  for (const l of logs) (by[l.day] ??= []).push(l);
  return Object.fromEntries(Object.entries(by).map(([d, ls]) => [d, sumMacros(ls)]));
}

/** 0..1 bar fill for value vs target (null target = no bar). */
export function fill(value: number, target: number | null | undefined): number | null {
  if (!target || target <= 0) return null;
  return Math.max(0, Math.min(1, value / target));
}

export function hasTargets(t: Targets | null | undefined): t is Targets {
  return !!t && MACRO_KEYS.some((k) => t[k] !== null && t[k] !== undefined);
}

/** Parse a grams input: positive number up to 5000, else null. */
export function parseGrams(s: string): number | null {
  const n = parseFloat(s.replace(",", "."));
  return Number.isFinite(n) && n > 0 && n <= 5000 ? round(n, 1) : null;
}

const WEEKDAYS = [tr`Sun`, tr`Mon`, tr`Tue`, tr`Wed`, tr`Thu`, tr`Fri`, tr`Sat`];
const MONTHS = [tr`Jan`, tr`Feb`, tr`Mar`, tr`Apr`, tr`May`, tr`Jun`, tr`Jul`, tr`Aug`, tr`Sep`, tr`Oct`, tr`Nov`, tr`Dec`];

/** "Today", "Yesterday", "Tomorrow", else "Mon 14 Dec". */
export function dayLabel(day: string, today: string): string {
  if (day === today) return tr`Today`;
  if (day === addDays(today, -1)) return tr`Yesterday`;
  if (day === addDays(today, 1)) return tr`Tomorrow`;
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${WEEKDAYS[dt.getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}

/** Meal names to offer: the plan's meals in order, then the usual ones not already there. */
export function mealChoices(planMeals: string[]): string[] {
  const out: string[] = [];
  for (const m of [...planMeals, ...DEFAULT_MEALS]) if (m.trim() && !out.some((o) => o.toLowerCase() === m.trim().toLowerCase())) out.push(m.trim());
  return out;
}

/** New macros for a logged item when its grams change (same food, same values per gram). */
export function rescaleLog(log: Macros & { grams: number | null }, grams: number): Macros {
  const old = num(log.grams);
  if (old <= 0) return { kcal: num(log.kcal), protein_g: num(log.protein_g), carbs_g: num(log.carbs_g), fat_g: num(log.fat_g) };
  const per100 = (k: keyof Macros) => (num(log[k]) * 100) / old;
  return scale({ kcal: per100("kcal"), protein_g: per100("protein_g"), carbs_g: per100("carbs_g"), fat_g: per100("fat_g") }, grams);
}
