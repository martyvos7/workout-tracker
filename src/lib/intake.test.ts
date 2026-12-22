import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanAnswers, consentChanges, EMPTY_ANSWERS, intakeError, latestConsents, normalizeAnswers, TEXT_MAX } from "./intake.ts";

test("normalizeAnswers keeps known values and drops junk", () => {
  const a = normalizeAnswers({ goals: ["strength", "nope", "strength", 3], experience: "pro", equipment: "home", injuries: 5, food: "no nuts" });
  assert.deepEqual(a, { goals: ["strength"], goal_note: "", experience: null, injuries: "", equipment: "home", food: "no nuts" });
  assert.deepEqual(normalizeAnswers(null), EMPTY_ANSWERS);
  assert.deepEqual(normalizeAnswers([1, 2]), EMPTY_ANSWERS);
  assert.equal(normalizeAnswers({ food: "x".repeat(TEXT_MAX + 50) }).food.length, TEXT_MAX);
});

test("cleanAnswers trims text", () => {
  assert.equal(cleanAnswers({ ...EMPTY_ANSWERS, injuries: "  bad knee  " }).injuries, "bad knee");
});

test("intakeError checks required parts", () => {
  const ok = { ...EMPTY_ANSWERS, goals: ["strength" as const], experience: "beginner" as const, equipment: "full_gym" as const };
  const yes = { coaching: true, marketing_photos: false };
  assert.equal(intakeError(ok, yes), null);
  assert.match(intakeError({ ...ok, goals: [] }, yes)!, /goal/);
  assert.match(intakeError({ ...ok, goals: ["other"] }, yes)!, /what your goal/);
  assert.equal(intakeError({ ...ok, goals: ["other"], goal_note: "run a 10k" }, yes), null);
  assert.match(intakeError({ ...ok, experience: null }, yes)!, /experience/);
  assert.match(intakeError({ ...ok, equipment: null }, yes)!, /equipment/);
  assert.match(intakeError(ok, { coaching: false, marketing_photos: true })!, /Tick/);
});

test("latestConsents: newest per kind wins, defaults off", () => {
  assert.deepEqual(latestConsents([]), { coaching: false, marketing_photos: false });
  const rows = [
    { id: 1, kind: "coaching", granted: true, recorded_at: "2026-12-01T00:00:00Z" },
    { id: 3, kind: "marketing_photos", granted: true, recorded_at: "2026-12-02T00:00:00Z" },
    { id: 2, kind: "marketing_photos", granted: false, recorded_at: "2026-12-03T00:00:00Z" },
    { id: 9, kind: "unknown", granted: true, recorded_at: "2026-12-04T00:00:00Z" },
  ];
  assert.deepEqual(latestConsents(rows), { coaching: true, marketing_photos: false });
  // Same instant: larger id wins.
  const tie = [
    { id: 5, kind: "coaching", granted: false, recorded_at: "2026-12-01T00:00:00Z" },
    { id: 4, kind: "coaching", granted: true, recorded_at: "2026-12-01T00:00:00Z" },
  ];
  assert.equal(latestConsents(tie).coaching, false);
});

test("consentChanges appends only what changed or was never recorded", () => {
  assert.deepEqual(consentChanges([], { coaching: true, marketing_photos: false }), [
    { kind: "coaching", granted: true },
    { kind: "marketing_photos", granted: false },
  ]);
  const rows = [
    { id: 1, kind: "coaching", granted: true, recorded_at: "2026-12-01T00:00:00Z" },
    { id: 2, kind: "marketing_photos", granted: false, recorded_at: "2026-12-01T00:00:00Z" },
  ];
  assert.deepEqual(consentChanges(rows, { coaching: true, marketing_photos: false }), []);
  assert.deepEqual(consentChanges(rows, { coaching: true, marketing_photos: true }), [{ kind: "marketing_photos", granted: true }]);
});
