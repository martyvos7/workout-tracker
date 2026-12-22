import { test } from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { buildDictionary, messageKey, tr, TRANSLATED, trExercise, trText, useLanguageForTest } from "./i18n.ts";
import { EXERCISE_NAMES, MESSAGES } from "./i18n-messages.ts";

const ts = createRequire(import.meta.url)("typescript") as typeof import("typescript");
const root = fileURLToPath(new URL("..", import.meta.url));

/** Every tr`…` and trx`…` in the app, as the key it looks up. */
function usedKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  for (const f of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(f) || /\.test\.ts$|i18n/.test(f)) continue;
    const sf = ts.createSourceFile(f, readFileSync(root + f, "utf8"), ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n: import("typescript").Node) => {
      if (ts.isTaggedTemplateExpression(n) && /^trx?$/.test(n.tag.getText())) {
        const t = n.template;
        const parts = ts.isNoSubstitutionTemplateLiteral(t) ? [t.text] : [t.head.text, ...t.templateSpans.map((s) => s.literal.text)];
        keys.set(messageKey(parts).trim(), f);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return keys;
}
const placeholders = (s: string) => [...new Set(s.match(/\{\d+\}/g) ?? [])].sort().join();

test("every text in the app is translated", () => {
  const missing = [...usedKeys()].filter(([k]) => !Object.hasOwn(MESSAGES, k)).map(([k, f]) => `${f}: ${k}`);
  assert.deepEqual(missing, []);
});

test("every translation covers all languages and keeps its placeholders", () => {
  for (const [key, all] of [...Object.entries(MESSAGES), ...Object.entries(EXERCISE_NAMES)]) {
    assert.equal(all.length, TRANSLATED.length, key);
    for (const s of all) {
      assert.ok(s.trim(), key);
      assert.equal(placeholders(s), placeholders(key), `${key} -> ${s}`);
    }
  }
});

test("texts are looked up, filled in and fall back to English", () => {
  assert.equal(tr`Back|muscle`, "Back");
  useLanguageForTest("es", buildDictionary("es", { MESSAGES, EXERCISE_NAMES }));
  try {
    assert.equal(tr`Set ${2} reps`, MESSAGES["Set {0} reps"][0].replace("{0}", "2"));
    assert.notEqual(trText("Back|muscle"), trText("Back"));
    assert.equal(trText(" reps").startsWith(" "), true);
    assert.equal(trText("My own workout"), "My own workout");
    assert.equal(trExercise("Barbell Bench Press"), EXERCISE_NAMES["Barbell Bench Press"][0]);
    assert.equal(trExercise("constructor"), "constructor");
  } finally {
    useLanguageForTest("en");
  }
});
