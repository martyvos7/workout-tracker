import assert from "node:assert/strict";
import { test } from "node:test";
import { tr } from "./i18n.ts";
import { fmtScheme } from "./units.ts";

const target = (rows: { weight_kg: number; reps: number }[], repsOnly = false) => {
  const s = fmtScheme(rows, "kg", repsOnly)!;
  return tr`Target ${s.w}${s.rest}`;
};

test("target text for one weight, bodyweight, mixed weights and reps only", () => {
  assert.equal(target([{ weight_kg: 62.5, reps: 6 }, { weight_kg: 62.5, reps: 5 }]), "Target 62.5 kg × 6, 5");
  assert.equal(target([{ weight_kg: 0, reps: 8 }]), "Target BW × 8");
  assert.equal(target([{ weight_kg: 60, reps: 6 }, { weight_kg: 62.5, reps: 5 }]), "Target 60 × 6, 62.5 × 5");
  assert.equal(target([{ weight_kg: 0, reps: 12 }, { weight_kg: 0, reps: 10 }], true), "Target 12, 10 reps");
  assert.equal(fmtScheme([], "kg", false), null);
});
