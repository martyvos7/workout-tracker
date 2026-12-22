/**
 * App language. English source text is the key, so code stays readable: tr`Repeat ${x}` looks up
 * "Repeat {0}" in the translations. The language is read once, when the app loads, from this
 * device; changing it saves it and reloads. The server always renders English, so AppShell only
 * shows text once it runs in the browser.
 *
 * i18n-messages.ts holds all languages and is big, so it is only downloaded by people who don't use
 * English, and only when needed: the one language in use is kept in localStorage as a "dictionary",
 * which can be read straight away while the app starts (also offline).
 */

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

/** One language's texts, by English source text. */
export interface Dictionary {
  language: Language;
  /** Changes whenever i18n-messages.ts does. */
  version: string;
  messages: Record<string, string>;
  exercises: Record<string, string>;
}
const DICT_KEY = "wt-lang-texts";
const VERSION = process.env.I18N_VERSION ?? "";

type Table = Record<string, string[]>;
export function buildDictionary(l: Language, texts: { MESSAGES: Table; EXERCISE_NAMES: Table }, version = VERSION): Dictionary {
  const i = (TRANSLATED as readonly string[]).indexOf(l);
  const column = (t: Table) => Object.fromEntries(Object.entries(t).map(([k, all]) => [k, all[i]]));
  return { language: l, version, messages: column(texts.MESSAGES), exercises: column(texts.EXERCISE_NAMES) };
}

function storedDictionary(l: Language): Dictionary | null {
  try {
    const d = JSON.parse(window.localStorage.getItem(DICT_KEY) ?? "null") as Dictionary | null;
    return d?.language === l && d.messages && d.exercises ? d : null;
  } catch {
    return null;
  }
}

/** Downloads a language and keeps it on this device. */
async function saveDictionary(l: Language) {
  localStorage.setItem(DICT_KEY, JSON.stringify(buildDictionary(l, await import("./i18n-messages.ts"))));
}

let current: Language = stored();
let dictionary: Dictionary | null = current === "en" ? null : storedDictionary(current);

// Texts on screens are looked up while the app's files load, so a language that isn't on this device
// yet needs one download and a reload. Until then nothing is shown, rather than a flash of English.
let preparing = typeof window !== "undefined" && current !== "en" && !dictionary;
const waiting = new Set<() => void>();
if (preparing) {
  const showEnglish = () => {
    preparing = false;
    waiting.forEach((l) => l());
  };
  // Offline or very slow: better in English than not at all. The next start tries again.
  const giveUp = setTimeout(showEnglish, 6000);
  saveDictionary(current).then(
    () => {
      clearTimeout(giveUp);
      // Reload only if it was really saved, or the app would reload forever.
      if (preparing && storedDictionary(current)) location.reload();
      else showEnglish();
    },
    () => {
      clearTimeout(giveUp);
      showEnglish();
    },
  );
} else if (dictionary && dictionary.version !== VERSION) {
  // The app was updated: fetch the new texts quietly, they are used from the next start.
  void saveDictionary(current).catch(() => {});
}
/** True while the chosen language is still being downloaded for the first time. */
export const languagePending = () => preparing;
export function onLanguageReady(cb: () => void): () => void {
  waiting.add(cb);
  return () => waiting.delete(cb);
}

export const language = (): Language => current;
/** For tests: switches without saving or reloading. */
export function useLanguageForTest(l: Language, d: Dictionary | null = null) {
  current = l;
  dictionary = d;
}

/** Date locale for the app language; English keeps `fallback` (the device's own format by default). */
export const locale = (fallback?: string): string | undefined => LOCALES[current] ?? fallback;

/**
 * Saves the language on this device and reloads so every screen uses it. No-op if it is already in
 * use. Rejects when the language can't be downloaded (offline).
 */
export async function switchLanguage(l: Language) {
  if (l === current) return;
  if (l !== "en") await saveDictionary(l);
  localStorage.setItem(KEY, l);
  // Never reload unless it was really saved, or the app would reload forever.
  if (localStorage.getItem(KEY) === l) location.reload();
}

/**
 * Looks up a finished English text. Text without a translation comes back unchanged.
 * A "|note" at the end tells apart English words with several meanings ("Back|muscle") and is never shown.
 */
export function trText(text: string): string {
  const shown = text.replace(/\|[a-z]+$/, "");
  if (!dictionary) return shown;
  const key = text.trim();
  const hit = Object.hasOwn(dictionary.messages, key) ? dictionary.messages[key] : undefined;
  return hit === undefined ? shown : text.replace(key, () => hit);
}

/** Built-in exercise names. Names people typed themselves are not in the table, so they stay as written. */
export function trExercise<T extends string | null | undefined>(name: T): T {
  if (!dictionary || !name) return name;
  const hit = Object.hasOwn(dictionary.exercises, name) ? dictionary.exercises[name] : undefined;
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
