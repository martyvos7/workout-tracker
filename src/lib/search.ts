/**
 * Forgiving exercise search (martyn: "show what's closest").
 * - Case, spaces, hyphens and brackets are ignored: "kick back" finds "Kickback", "pullup" finds "Pull-up".
 * - Small typos are tolerated: "dumbell", "latteral", "benchpres".
 * - Every query word must match somewhere in the name, equipment or muscles, in any order.
 * - Results are ranked: whole-name matches, then name-start matches, then word matches, then fuzzy ones.
 */
import { trText, trExercise, language } from "./i18n.ts";

export interface Searchable {
  name: string;
  equipment: string;
  muscle_groups: string[];
}

const SYNONYMS: Record<string, string> = {
  db: "dumbbell",
  dbs: "dumbbell",
  bb: "barbell",
  kb: "kettlebell",
  bw: "bodyweight",
  ohp: "overhead press",
  rdl: "romanian deadlift",
  tri: "triceps",
  tris: "triceps",
  tricep: "triceps",
  bi: "biceps",
  bis: "biceps",
  bicep: "biceps",
  quad: "quads",
  ham: "hamstrings",
  hammy: "hamstrings",
  glute: "glutes",
  delt: "shoulders",
  delts: "shoulders",
  lat: "lats",
  abs: "core",
  pec: "chest",
  pecs: "chest",
};

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, " ");
const squash = (s: string) => norm(s).replace(/\s+/g, "");
const words = (s: string) => norm(s).split(/\s+/).filter(Boolean);

/** Edit distance where a swap of two neighbouring letters counts as one typo ("rasie" vs "raise"). */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 1);
      d[i][j] = v;
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

const allowance = (len: number) => (len >= 7 ? 2 : len >= 4 ? 1 : 0);

/** How well one query token matches; 0 = no match. */
function tokenScore(tok: string, hayWords: string[], haySquashed: string): number {
  if (hayWords.includes(tok)) return 4;
  if (hayWords.some((w) => w.startsWith(tok))) return 3;
  if (haySquashed.includes(tok)) return 2;
  const max = allowance(tok.length);
  if (!max) return 0;
  // Typos: compare against whole words and against word prefixes of the same length.
  for (const w of hayWords) {
    if (editDistance(tok, w, max) <= max) return 1;
    if (w.length > tok.length && editDistance(tok, w.slice(0, tok.length), max) <= max) return 1;
  }
  // Typo inside a squashed run, e.g. "benchpres" vs "benchpress".
  for (let len = tok.length - 1; len <= tok.length + 1; len++) {
    for (let i = 0; i + len <= haySquashed.length; i++) {
      if (editDistance(tok, haySquashed.slice(i, i + len), max) <= max) return 1;
    }
  }
  return 0;
}

export function searchScore(item: Searchable, query: string): number {
  const qSquashed = squash(query);
  if (!qSquashed) return 1;
  const localName = trExercise(item.name);
  const nameSquashed = squash(item.name);
  const localSquashed = squash(localName);
  // The English name still matches, so a search works in either language.
  const hay = [item.name, item.equipment, ...item.muscle_groups, ...(localName === item.name ? [] : [localName]), ...(language() === "en" ? [] : [item.equipment, ...item.muscle_groups].map(trText))].join(" ");
  const hayWords = words(hay);
  const haySquashed = squash(hay);

  let score = 0;
  if (nameSquashed === qSquashed || localSquashed === qSquashed) score += 100;
  else if (nameSquashed.startsWith(qSquashed) || localSquashed.startsWith(qSquashed)) score += 50;
  else if (nameSquashed.includes(qSquashed) || localSquashed.includes(qSquashed)) score += 30;

  const tokens = words(query).flatMap((t) => words(SYNONYMS[t] ?? t));
  let tokenTotal = 0;
  for (const t of tokens) {
    const s = tokenScore(t, hayWords, haySquashed);
    if (!s) {
      // Words typed apart ("kick back") still count if the whole query matches squashed.
      return score > 0 ? score : haySquashed.includes(qSquashed) ? 20 : 0;
    }
    tokenTotal += s;
  }
  return score + tokenTotal * 5;
}

/** Filter and rank; ties keep the incoming order. */
export function searchExercises<T extends Searchable>(items: T[], query: string): T[] {
  if (!squash(query)) return items;
  return items
    .map((item, i) => ({ item, i, s: searchScore(item, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.item);
}

/** Exercises with the same main muscle as `like`, closest first; ties keep the incoming order. */
export function similarExercises<T extends Searchable & { movement_type: string }>(items: T[], like: Searchable & { movement_type: string }): T[] {
  const main = like.muscle_groups[0];
  const score = (e: T) =>
    e.muscle_groups.filter((g) => like.muscle_groups.includes(g)).length / new Set([...e.muscle_groups, ...like.muscle_groups]).size + (e.movement_type === like.movement_type ? 1 : 0);
  return items
    .filter((e) => main !== undefined && e.muscle_groups[0] === main)
    .map((item, i) => ({ item, i, s: score(item) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.item);
}
