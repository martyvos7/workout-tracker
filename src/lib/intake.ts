/** Client intake form (ONB-3): answers shape, options, validation and consent history helpers. */
import { tr } from "./i18n.ts";

export const GOALS = [
  { value: "lose_fat", label: tr`Lose fat` },
  { value: "build_muscle", label: tr`Build muscle` },
  { value: "strength", label: tr`Get stronger` },
  { value: "fitness", label: tr`General fitness` },
  { value: "other", label: tr`Something else` },
] as const;
export type Goal = (typeof GOALS)[number]["value"];

export const EXPERIENCE = [
  { value: "beginner", label: tr`Beginner` },
  { value: "intermediate", label: tr`Intermediate` },
  { value: "advanced", label: tr`Advanced` },
] as const;
export type Experience = (typeof EXPERIENCE)[number]["value"];

export const EQUIPMENT = [
  { value: "full_gym", label: tr`Full gym` },
  { value: "home", label: tr`Home gym` },
  { value: "minimal", label: tr`Minimal` },
] as const;
export type Equipment = (typeof EQUIPMENT)[number]["value"];

export interface IntakeAnswers {
  goals: Goal[];
  goal_note: string;
  experience: Experience | null;
  injuries: string;
  equipment: Equipment | null;
  food: string;
}

export const TEXT_MAX = 1000;

export const EMPTY_ANSWERS: IntakeAnswers = { goals: [], goal_note: "", experience: null, injuries: "", equipment: null, food: "" };

export type ConsentKind = "coaching" | "marketing_photos";
export const CONSENT_KINDS: ConsentKind[] = ["coaching", "marketing_photos"];
export type ConsentState = Record<ConsentKind, boolean>;
export const DEFAULT_CONSENTS: ConsentState = { coaching: false, marketing_photos: false };

export interface ConsentRow {
  id: number | string;
  kind: string;
  granted: boolean;
  recorded_at: string;
}

const pick = <T extends string>(allowed: readonly { value: T }[], v: unknown): T | null =>
  typeof v === "string" && allowed.some((a) => a.value === v) ? (v as T) : null;
const text = (v: unknown) => (typeof v === "string" ? v.slice(0, TEXT_MAX) : "");

/** Turns whatever is stored in intake_responses.answers into a safe, complete answers object. */
export function normalizeAnswers(raw: unknown): IntakeAnswers {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const goals = Array.isArray(o.goals) ? o.goals.map((g) => pick(GOALS, g)).filter((g): g is Goal => !!g) : [];
  return {
    goals: [...new Set(goals)],
    goal_note: text(o.goal_note),
    experience: pick(EXPERIENCE, o.experience),
    injuries: text(o.injuries),
    equipment: pick(EQUIPMENT, o.equipment),
    food: text(o.food),
  };
}

/** Trims text before saving. */
export function cleanAnswers(a: IntakeAnswers): IntakeAnswers {
  return { ...normalizeAnswers(a), goal_note: a.goal_note.trim().slice(0, TEXT_MAX), injuries: a.injuries.trim().slice(0, TEXT_MAX), food: a.food.trim().slice(0, TEXT_MAX) };
}

/** First problem that blocks saving, or null when the form can be sent. */
export function intakeError(a: IntakeAnswers, c: ConsentState): string | null {
  if (a.goals.length === 0) return tr`Pick at least one goal.`;
  if (a.goals.includes("other") && !a.goal_note.trim()) return tr`Tell your trainer what your goal is.`;
  if (!a.experience) return tr`Pick your training experience.`;
  if (!a.equipment) return tr`Pick the equipment you have.`;
  if (!c.coaching) return tr`Tick the box to let your trainer see your info. It's needed for coaching.`;
  return null;
}

/** Current choice per kind: newest row wins (ties broken by the larger id). Missing kinds use the default. */
export function latestConsents(rows: ConsentRow[]): ConsentState {
  const out: ConsentState = { ...DEFAULT_CONSENTS };
  const seen: Partial<Record<ConsentKind, ConsentRow>> = {};
  for (const r of rows) {
    if (!CONSENT_KINDS.includes(r.kind as ConsentKind)) continue;
    const k = r.kind as ConsentKind;
    const prev = seen[k];
    if (!prev || r.recorded_at > prev.recorded_at || (r.recorded_at === prev.recorded_at && Number(r.id) > Number(prev.id))) seen[k] = r;
  }
  for (const k of CONSENT_KINDS) if (seen[k]) out[k] = seen[k]!.granted;
  return out;
}

/** Rows to append so the history matches `next`: only kinds that changed, or were never recorded. */
export function consentChanges(rows: ConsentRow[], next: ConsentState): { kind: ConsentKind; granted: boolean }[] {
  const cur = latestConsents(rows);
  const recorded = new Set(rows.map((r) => r.kind));
  return CONSENT_KINDS.filter((k) => !recorded.has(k) || cur[k] !== next[k]).map((k) => ({ kind: k, granted: next[k] }));
}

export const labelOf = (list: readonly { value: string; label: string }[], v: string | null) => list.find((x) => x.value === v)?.label ?? "—";
