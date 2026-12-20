import { test } from "node:test";
import assert from "node:assert/strict";
import { platesFor, plateColor, plateHeight } from "./plates.ts";

test("empty bar", () => {
  assert.deepEqual(platesFor(20), { bar: 20, perSide: [], leftover: 0, loaded: 20 });
});

test("greedy largest-first per side", () => {
  assert.deepEqual(platesFor(60)?.perSide, [20]);
  assert.deepEqual(platesFor(100)?.perSide, [20, 20]);
  assert.deepEqual(platesFor(142.5)?.perSide, [20, 20, 20, 1.25]);
  assert.ok(!platesFor(300)?.perSide.some((p) => p > 20), "no plate above 20 kg");
  assert.equal(platesFor(142.5)?.leftover, 0);
  assert.equal(platesFor(142.5)?.loaded, 142.5);
});

test("weights plates can't make leave a leftover", () => {
  const r = platesFor(101);
  assert.deepEqual(r?.perSide, [20, 20]);
  assert.equal(r?.leftover, 0.5);
  assert.equal(r?.loaded, 100);
});

test("lighter than the bar or invalid is null", () => {
  assert.equal(platesFor(15), null);
  assert.equal(platesFor(NaN), null);
  assert.equal(platesFor(Infinity), null);
});

test("custom bar", () => {
  assert.deepEqual(platesFor(15, { bar: 15 })?.perSide, []);
  assert.deepEqual(platesFor(45, { bar: 15 })?.perSide, [15]);
  assert.equal(platesFor(12, { bar: 15 }), null);
});

test("colours and heights", () => {
  assert.equal(plateColor(25), "#d62828");
  assert.equal(plateColor(3), "#777");
  assert.equal(plateHeight(20), 1);
  assert.equal(plateHeight(1.25), 0.4);
});
