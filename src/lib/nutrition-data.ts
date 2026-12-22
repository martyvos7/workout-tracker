"use client";
/** Nutrition data access (Supabase + Open Food Facts). Math lives in nutrition.ts. */
import { tr } from "./i18n.ts";
import { cleanBarcode, parseOffLookup, parseOffSearch, rescaleLog, sortByPosition, type Food, type FoodDraft, type FoodLog, type PlanSlot, type Targets } from "./nutrition";
import { sb } from "./supabase";

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

const toNum = <T extends object>(row: T): T => {
  const out = { ...row } as Record<string, unknown>;
  for (const k of ["kcal", "protein_g", "carbs_g", "fat_g", "grams", "serving_g"]) if (typeof out[k] === "string") out[k] = Number(out[k]);
  return out as T;
};

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------
export async function getTargets(userId: string): Promise<Targets | null> {
  return must(await sb().from("nutrition_targets").select("kcal, protein_g, carbs_g, fat_g").eq("user_id", userId).maybeSingle()) as Targets | null;
}

export async function saveTargets(userId: string, t: Targets): Promise<void> {
  must(await sb().from("nutrition_targets").upsert({ user_id: userId, ...t }, { onConflict: "user_id" }));
}

// ---------------------------------------------------------------------------
// Food log
// ---------------------------------------------------------------------------
const LOG_COLS = "id, user_id, day, meal, name, grams, kcal, protein_g, carbs_g, fat_g, food_id, meal_option_id, created_at";

export async function listLogs(userId: string, from: string, to: string): Promise<FoodLog[]> {
  const rows = must(await sb().from("food_logs").select(LOG_COLS).eq("user_id", userId).gte("day", from).lte("day", to).order("created_at")) as FoodLog[];
  return rows.map(toNum);
}

export type NewLog = Omit<FoodLog, "id" | "user_id" | "created_at">;

export async function addLogs(userId: string, rows: NewLog[]): Promise<void> {
  if (!rows.length) return;
  must(await sb().from("food_logs").insert(rows.map((r) => ({ ...r, user_id: userId }))));
}

/** Change grams; macros rescale from the stored values (same food, same per-gram values). */
export async function updateLogGrams(log: FoodLog, grams: number): Promise<void> {
  must(await sb().from("food_logs").update({ grams, ...rescaleLog(log, grams) }).eq("id", log.id));
}

export async function deleteLog(id: string): Promise<void> {
  must(await sb().from("food_logs").delete().eq("id", id));
}

// ---------------------------------------------------------------------------
// Foods
// ---------------------------------------------------------------------------
const FOOD_COLS = "id, owner_id, source, barcode, name, brand, kcal, protein_g, carbs_g, fat_g, serving_g";

/** Custom foods (own, trainer's/clients' as RLS allows) and cached Open Food Facts products matching `q`. */
export async function searchSavedFoods(q: string, owners?: string[]): Promise<Food[]> {
  const term = `%${q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  let custom = sb().from("foods").select(FOOD_COLS).eq("source", "custom").ilike("name", term).order("name").limit(20);
  if (owners) custom = custom.in("owner_id", owners);
  const [c, s] = await Promise.all([custom, sb().from("foods").select(FOOD_COLS).is("owner_id", null).ilike("name", term).order("name").limit(10)]);
  return [...(must(c) as Food[]), ...(must(s) as Food[])].map(toNum);
}

export async function recentCustomFoods(owners?: string[]): Promise<Food[]> {
  let qb = sb().from("foods").select(FOOD_COLS).eq("source", "custom").order("created_at", { ascending: false }).limit(15);
  if (owners) qb = qb.in("owner_id", owners);
  return (must(await qb) as Food[]).map(toNum);
}

const OFF = "https://world.openfoodfacts.org";
const OFF_FIELDS = "code,product_name,product_name_en,generic_name,brands,nutriments,serving_quantity,serving_quantity_unit,serving_size";

export async function searchOff(q: string, signal?: AbortSignal): Promise<FoodDraft[]> {
  const url = `${OFF}/cgi/search.pl?search_terms=${encodeURIComponent(q.trim())}&search_simple=1&action=process&json=1&page_size=24&fields=${OFF_FIELDS}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(tr`Open Food Facts search failed (${res.status}).`);
  return parseOffSearch(await res.json());
}

/** Find a product by barcode: shared cache first, then Open Food Facts. */
export async function lookupBarcode(raw: string): Promise<Food | FoodDraft | null> {
  const code = cleanBarcode(raw);
  if (!code) throw new Error(tr`That doesn't look like a barcode.`);
  const cached = must(await sb().from("foods").select(FOOD_COLS).is("owner_id", null).eq("barcode", code).maybeSingle()) as Food | null;
  if (cached) return toNum(cached);
  const res = await fetch(`${OFF}/api/v2/product/${code}.json?fields=${OFF_FIELDS}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(tr`Open Food Facts lookup failed (${res.status}).`);
  return parseOffLookup(await res.json());
}

export const isSaved = (f: Food | FoodDraft): f is Food => "id" in f && typeof (f as Food).id === "string";

/** Make sure a picked food has a row (Open Food Facts products go to the shared cache). */
export async function ensureFood(f: Food | FoodDraft): Promise<Food> {
  if (isSaved(f)) return f;
  const id = must(
    await sb().rpc("cache_off_food", {
      p_barcode: f.barcode,
      p_name: f.name,
      p_brand: f.brand,
      p_kcal: f.kcal,
      p_protein_g: f.protein_g,
      p_carbs_g: f.carbs_g,
      p_fat_g: f.fat_g,
      p_serving_g: f.serving_g,
    }),
  ) as string;
  return toNum(must(await sb().from("foods").select(FOOD_COLS).eq("id", id).single()) as Food);
}

export async function createCustomFood(ownerId: string, d: FoodDraft): Promise<Food> {
  const row = { owner_id: ownerId, source: "custom", barcode: d.barcode ? cleanBarcode(d.barcode) : null, name: d.name.trim(), brand: d.brand?.trim() || null, kcal: d.kcal, protein_g: d.protein_g, carbs_g: d.carbs_g, fat_g: d.fat_g, serving_g: d.serving_g };
  return toNum(must(await sb().from("foods").insert(row).select(FOOD_COLS).single()) as Food);
}

// ---------------------------------------------------------------------------
// Meal plans
// ---------------------------------------------------------------------------
export interface MealPlan {
  id: string;
  client_id: string;
  trainer_id: string | null;
  name: string;
  active: boolean;
  created_at: string;
}

export async function listPlans(clientId: string): Promise<MealPlan[]> {
  return must(await sb().from("meal_plans").select("id, client_id, trainer_id, name, active, created_at").eq("client_id", clientId).order("created_at")) as MealPlan[];
}

export async function activePlan(clientId: string): Promise<MealPlan | null> {
  return must(await sb().from("meal_plans").select("id, client_id, trainer_id, name, active, created_at").eq("client_id", clientId).eq("active", true).maybeSingle()) as MealPlan | null;
}

/** Full plan: meals > options > items with their food, sorted. */
export async function loadPlanTree(planId: string): Promise<PlanSlot[]> {
  const rows = must(
    await sb()
      .from("meal_slots")
      .select(`id, meal_plan_id, name, position, options:meal_options(id, slot_id, name, position, items:meal_items(id, option_id, food_id, grams, food:foods(${FOOD_COLS})))`)
      .eq("meal_plan_id", planId),
  ) as unknown as PlanSlot[];
  return sortByPosition(rows).map((s) => ({
    ...s,
    options: sortByPosition(s.options ?? []).map((o) => ({ ...o, items: (o.items ?? []).map((i) => ({ ...toNum(i), food: i.food ? toNum(i.food) : null })) })),
  }));
}

export async function createPlan(clientId: string, trainerId: string, name: string, makeActive: boolean): Promise<MealPlan> {
  if (makeActive) must(await sb().from("meal_plans").update({ active: false }).eq("client_id", clientId).eq("active", true));
  return must(await sb().from("meal_plans").insert({ client_id: clientId, trainer_id: trainerId, name, active: makeActive }).select().single()) as MealPlan;
}

export async function setPlanActive(plan: MealPlan, active: boolean): Promise<void> {
  if (active) must(await sb().from("meal_plans").update({ active: false }).eq("client_id", plan.client_id).eq("active", true));
  must(await sb().from("meal_plans").update({ active }).eq("id", plan.id));
}

export async function renamePlan(id: string, name: string) {
  must(await sb().from("meal_plans").update({ name }).eq("id", id));
}
export async function deletePlan(id: string) {
  must(await sb().from("meal_plans").delete().eq("id", id));
}

export async function addSlot(planId: string, name: string, position: number) {
  const s = must(await sb().from("meal_slots").insert({ meal_plan_id: planId, name, position }).select("id").single()) as { id: string };
  must(await sb().from("meal_options").insert({ slot_id: s.id, name: tr`Option 1`, position: 0 }));
}
export async function renameSlot(id: string, name: string) {
  must(await sb().from("meal_slots").update({ name }).eq("id", id));
}
export async function deleteSlot(id: string) {
  must(await sb().from("meal_slots").delete().eq("id", id));
}
export async function moveSlot(slots: PlanSlot[], index: number, dir: -1 | 1) {
  const j = index + dir;
  if (j < 0 || j >= slots.length) return;
  const a = slots[index];
  const b = slots[j];
  await Promise.all([sb().from("meal_slots").update({ position: j }).eq("id", a.id), sb().from("meal_slots").update({ position: index }).eq("id", b.id)]);
}

export async function addOption(slotId: string, name: string, position: number) {
  must(await sb().from("meal_options").insert({ slot_id: slotId, name, position }));
}
export async function renameOption(id: string, name: string) {
  must(await sb().from("meal_options").update({ name }).eq("id", id));
}
export async function deleteOption(id: string) {
  must(await sb().from("meal_options").delete().eq("id", id));
}
/** Copy an option with all its foods, placed last in its meal. */
export async function duplicateOption(slot: PlanSlot, optionId: string) {
  const src = slot.options.find((o) => o.id === optionId);
  if (!src) return;
  const pos = Math.max(-1, ...slot.options.map((o) => o.position)) + 1;
  const o = must(await sb().from("meal_options").insert({ slot_id: slot.id, name: tr`${src.name} copy`.slice(0, 60), position: pos }).select("id").single()) as { id: string };
  if (src.items.length) must(await sb().from("meal_items").insert(src.items.map((i) => ({ option_id: o.id, food_id: i.food_id, grams: i.grams }))));
}

export async function addItem(optionId: string, foodId: string, grams: number) {
  must(await sb().from("meal_items").insert({ option_id: optionId, food_id: foodId, grams }));
}
export async function updateItemGrams(id: string, grams: number) {
  must(await sb().from("meal_items").update({ grams }).eq("id", id));
}
export async function deleteItem(id: string) {
  must(await sb().from("meal_items").delete().eq("id", id));
}
