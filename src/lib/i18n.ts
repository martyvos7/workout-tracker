/**
 * App language. English source text is the key, so code stays readable: tr`Repeat ${x}` looks up
 * "Repeat {0}" in i18n-messages.ts. The language is read once, when the app loads, from this
 * device; changing it saves it and reloads. The server always renders English, so AppShell only
 * shows text once it runs in the browser.
 */
import { EXERCISE_NAMES, MESSAGES } from "./i18n-messages.ts";

export const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
  { value: "pt", label: "Português" },
  { value: "it", label: "Italiano" },
] as const;
export type Language = (typeof LANGUAGES)[number]["value"];

/** Column order of the translations in i18n-messages.ts. */
export const TRANSLATED = ["es", "fr", "de", "pt", "it"] as const;
const LOCALES: Record<Language, string | undefined> = { en: undefined, es: "es", fr: "fr", de: "de", pt: "pt-BR", it: "it" };
const KEY = "wt-lang";

export const isLanguage = (v: unknown): v is Language => LANGUAGES.some((l) => l.value === v);

function stored(): Language {
  try {
    const v = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
    return isLanguage(v) ? v : "en";
  } catch {
    return "en";
  }
}

let current: Language = stored();

export const language = (): Language => current;
/** For tests: switches without saving or reloading. */
export function useLanguageForTest(l: Language) {
  current = l;
}

/** Date locale for the app language; English keeps `fallback` (the device's own format by default). */
export const locale = (fallback?: string): string | undefined => LOCALES[current] ?? fallback;

/** Saves the language on this device and reloads so every screen uses it. No-op if it is already in use. */
export function switchLanguage(l: Language) {
  if (l === current) return;
  try {
    localStorage.setItem(KEY, l);
    // Never reload unless it was really saved, or the app would reload forever.
    if (localStorage.getItem(KEY) === l) location.reload();
  } catch {}
}

/**
 * Looks up a finished English text. Text without a translation comes back unchanged.
 * A "|note" at the end tells apart English words with several meanings ("Back|muscle") and is never shown.
 */
export function trText(text: string): string {
  const shown = text.replace(/\|[a-z]+$/, "");
  if (current === "en") return shown;
  const key = text.trim();
  const hit = Object.hasOwn(MESSAGES, key) ? MESSAGES[key][TRANSLATED.indexOf(current)] : undefined;
  return hit === undefined ? shown : text.replace(key, () => hit);
}

/** Built-in exercise names. Names people typed themselves are not in the table, so they stay as written. */
export function trExercise<T extends string | null | undefined>(name: T): T {
  if (current === "en" || !name) return name;
  const hit = Object.hasOwn(EXERCISE_NAMES, name) ? EXERCISE_NAMES[name][TRANSLATED.indexOf(current)] : undefined;
  return (hit ?? name) as T;
}

export const messageKey = (strings: readonly string[]): string => strings.reduce((a, s, i) => (i ? `${a}{${i - 1}}${s}` : s), "");

/** Splits a translated text at its {0}, {1}… placeholders: even items are text, odd items are argument numbers. */
export const messageParts = (strings: readonly string[]): (string | number)[] =>
  trText(messageKey(strings))
    .split(/\{(\d+)\}/)
    .map((p, i) => (i % 2 ? Number(p) : p));

export function tr(strings: TemplateStringsArray, ...args: unknown[]): string {
  return messageParts(strings)
    .map((p) => (typeof p === "number" ? String(args[p]) : p))
    .join("");
}

export const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
