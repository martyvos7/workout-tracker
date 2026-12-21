import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays, cleanBarcode, dayLabel, mealChoices, rescaleLog, fill, groupByMeal, hasTargets, labelToPer100, lastDays, optionToLogs, optionTotals,
  parseGrams, parseOffLookup, parseOffProduct, parseOffSearch, planDayTotals, scale, sumMacros, totalsByDay, type Food,
} from "./nutrition.ts";

const oats: Food = { id: "f1", owner_id: null, source: "off", barcode: "123456", name: "Oats", brand: null, serving_g: 40, kcal: 380, protein_g: 13, carbs_g: 60, fat_g: 7 };
const whey: Food = { ...oats, id: "f2", name: "Whey", kcal: 400, protein_g: 80, carbs_g: 8, fat_g: 6 };

test("scale per 100 g", () => {
  assert.deepEqual(scale(oats, 50), { kcal: 190, protein_g: 6.5, carbs_g: 30, fat_g: 3.5 });
  assert.deepEqual(scale(oats, 0), { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
  assert.deepEqual(scale(oats, -10).kcal, 0);
});

test("sumMacros tolerates strings and nulls", () => {
  assert.deepEqual(sumMacros([{ kcal: "100.5", protein_g: 10 }, { kcal: 50, protein_g: null, carbs_g: 3, fat_g: 1 }]), { kcal: 150.5, protein_g: 10, carbs_g: 3, fat_g: 1 });
  assert.deepEqual(sumMacros([]), { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
});

test("label per serving converts to per 100 g", () => {
  const r = labelToPer100({ basis: "serving", serving_g: "30", kcal: "120", protein_g: "24", carbs_g: "3", fat_g: "1,5" });
  assert.ok(r.ok);
  if (r.ok) {
    assert.deepEqual(r.per100, { kcal: 400, protein_g: 80, carbs_g: 10, fat_g: 5 });
    assert.equal(r.serving_g, 30);
  }
});

test("label per 100 g passes through, serving optional", () => {
  const r = labelToPer100({ basis: "100g", serving_g: "", kcal: 52, protein_g: 0.3, carbs_g: 14, fat_g: 0.2 });
  assert.ok(r.ok && r.per100.kcal === 52 && r.serving_g === null);
});

test("label errors", () => {
  assert.equal(labelToPer100({ basis: "serving", serving_g: "", kcal: 1, protein_g: 1, carbs_g: 1, fat_g: 1 }).ok, false);
  assert.equal(labelToPer100({ basis: "serving", serving_g: 10, kcal: 100, protein_g: 20, carbs_g: 0, fat_g: 0 }).ok, false); // 200 g protein/100 g
  assert.equal(labelToPer100({ basis: "100g", serving_g: null, kcal: -1, protein_g: 0, carbs_g: 0, fat_g: 0 }).ok, false);
});

test("barcode cleaning", () => {
  assert.equal(cleanBarcode(" 3017 6240-10701 "), "3017624010701");
  assert.equal(cleanBarcode("abc"), null);
  assert.equal(cleanBarcode("123"), null);
});

const offNutella = {
  code: "3017624010701",
  product_name: "Nutella",
  brands: "Ferrero, Nutella",
  serving_quantity: "15",
  serving_size: "15 g",
  nutriments: { "energy-kcal_100g": 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9 },
};

test("parse OFF product", () => {
  assert.deepEqual(parseOffProduct(offNutella), { barcode: "3017624010701", name: "Nutella", brand: "Ferrero", kcal: 539, protein_g: 6.3, carbs_g: 57.5, fat_g: 30.9, serving_g: 15 });
});

test("parse OFF product: kJ fallback, serving from text, missing macros = 0", () => {
  const d = parseOffProduct({ code: "12345678", product_name_en: "Bread", nutriments: { energy_100g: 1046 }, serving_size: "2 slices (60g)" });
  assert.equal(d?.kcal, 250);
  assert.equal(d?.protein_g, 0);
  assert.equal(d?.serving_g, 60);
  assert.equal(d?.brand, null);
});

test("parse OFF product rejects unusable", () => {
  assert.equal(parseOffProduct({ code: "12345678", product_name: "No energy", nutriments: {} }), null);
  assert.equal(parseOffProduct({ code: "12345678", nutriments: { "energy-kcal_100g": 1 } }), null);
  assert.equal(parseOffProduct({ product_name: "x", nutriments: { "energy-kcal_100g": 1 } }), null);
  assert.equal(parseOffProduct(null), null);
});

test("parse OFF search + lookup", () => {
  const list = parseOffSearch({ products: [offNutella, offNutella, { code: "1" }] });
  assert.equal(list.length, 1);
  assert.deepEqual(parseOffSearch({}), []);
  assert.equal(parseOffLookup({ status: 1, product: offNutella })?.name, "Nutella");
  assert.equal(parseOffLookup({ status: 0, status_verbose: "product not found" }), null);
});

const slots = [
  {
    options: [
      { id: "o2", slot_id: "s1", name: "B", position: 1, items: [{ id: "i3", option_id: "o2", food_id: "f2", grams: 100, food: whey }] },
      { id: "o1", slot_id: "s1", name: "A", position: 0, items: [
        { id: "i1", option_id: "o1", food_id: "f1", grams: 100, food: oats },
        { id: "i2", option_id: "o1", food_id: "f2", grams: 30, food: whey },
      ] },
    ],
  },
  { options: [] },
];

test("option and plan day totals use the first option of each meal", () => {
  assert.deepEqual(optionTotals(slots[0].options[1]), { kcal: 500, protein_g: 37, carbs_g: 62.4, fat_g: 8.8 });
  assert.deepEqual(planDayTotals(slots), { kcal: 500, protein_g: 37, carbs_g: 62.4, fat_g: 8.8 });
});

test("option to logs", () => {
  const logs = optionToLogs(slots[0].options[1], "Breakfast", "2026-12-21");
  assert.equal(logs.length, 2);
  assert.deepEqual(logs[1], { day: "2026-12-21", meal: "Breakfast", name: "Whey", grams: 30, kcal: 120, protein_g: 24, carbs_g: 2.4, fat_g: 1.8, food_id: "f2", meal_option_id: "o1" });
});

test("days", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.deepEqual(lastDays("2026-12-21", 3), ["2026-12-21", "2026-12-20", "2026-12-19"]);
});

test("group by meal and totals by day", () => {
  const logs = [
    { meal: "Snacks", day: "d1", kcal: 1, protein_g: 0, carbs_g: 0, fat_g: 0 },
    { meal: null, day: "d1", kcal: 2, protein_g: 0, carbs_g: 0, fat_g: 0 },
    { meal: "breakfast", day: "d2", kcal: 3, protein_g: 1, carbs_g: 0, fat_g: 0 },
    { meal: "Pre-workout", day: "d2", kcal: 4, protein_g: 0, carbs_g: 0, fat_g: 0 },
  ];
  assert.deepEqual(groupByMeal(logs).map((g) => g.meal), ["breakfast", "Snacks", "Pre-workout", "Other"]);
  assert.deepEqual(totalsByDay(logs).d2, { kcal: 7, protein_g: 1, carbs_g: 0, fat_g: 0 });
});

test("fill, targets, grams", () => {
  assert.equal(fill(50, 100), 0.5);
  assert.equal(fill(150, 100), 1);
  assert.equal(fill(10, null), null);
  assert.equal(hasTargets({ kcal: null, protein_g: null, carbs_g: null, fat_g: null }), false);
  assert.equal(hasTargets({ kcal: 2000, protein_g: null, carbs_g: null, fat_g: null }), true);
  assert.equal(parseGrams("12,5"), 12.5);
  assert.equal(parseGrams("0"), null);
  assert.equal(parseGrams("x"), null);
});

test("day labels", () => {
  assert.equal(dayLabel("2026-12-21", "2026-12-21"), "Today");
  assert.equal(dayLabel("2026-12-20", "2026-12-21"), "Yesterday");
  assert.equal(dayLabel("2026-12-22", "2026-12-21"), "Tomorrow");
  assert.equal(dayLabel("2026-12-14", "2026-12-21"), "Mon 14 Dec");
  assert.equal(dayLabel("2026-03-01", "2026-12-21"), "Sun 1 Mar");
});

test("meal choices: plan meals first, no duplicates", () => {
  assert.deepEqual(mealChoices([]), ["Breakfast", "Lunch", "Dinner", "Snacks"]);
  assert.deepEqual(mealChoices(["Meal 1", "lunch", " "]), ["Meal 1", "lunch", "Breakfast", "Dinner", "Snacks"]);
});

test("rescale a logged item", () => {
  assert.deepEqual(rescaleLog({ grams: 200, kcal: 260, protein_g: 5, carbs_g: 56, fat_g: 1 }, 100), { kcal: 130, protein_g: 2.5, carbs_g: 28, fat_g: 0.5 });
  assert.deepEqual(rescaleLog({ grams: null, kcal: 100, protein_g: 1, carbs_g: 2, fat_g: 3 }, 50), { kcal: 100, protein_g: 1, carbs_g: 2, fat_g: 3 });
});
