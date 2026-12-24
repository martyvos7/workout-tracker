/**
 * Program templates (pure logic, no I/O).
 * A template is a snapshot of one split: its days and planned exercises with targets and cues.
 * The server copies it into a client's account (assign_template), so these shapes must match
 * the SQL in supabase/migrations/20261222000210_program_templates.sql.
 */
import { tr } from "./i18n.ts";
import type { Focus, ProgressionMode } from "./types";

export const TEMPLATE_VERSION = 1;
const MAX_DAYS = 14;
const MAX_EXERCISES = 40;

export interface TemplateExercise {
  exercise_id: string;
  exercise_name: string;
  target_sets: number;
  min_reps: number;
  max_reps: number;
  progression_mode: ProgressionMode;
  increment_kg: number;
  rest_seconds: number;
  coach_cue: string | null;
  /** Missing = hypertrophy. */
  focus?: Focus;
}

export interface TemplateDay {
  name: string;
  exercises: TemplateExercise[];
}

export interface TemplateData {
  version: number;
  split_name: string;
  days: TemplateDay[];
}

export interface ProgramTemplate {
  id: string;
  trainer_id: string;
  name: string;
  data: TemplateData;
  created_at: string;
  updated_at: string;
}

/** What snapshotSplit needs from the plan tree (a subset of PlanTree's split). */
export interface SplitInput {
  name: string;
  days: {
    name: string;
    sort_order: number;
    archived_at: string | null;
    planned: {
      exercise_id: string;
      sort_order: number;
      target_sets: number;
      min_reps: number;
      max_reps: number;
      progression_mode: ProgressionMode;
      increment_kg: number | string;
      rest_seconds: number;
      coach_cue?: string | null;
      focus?: Focus;
    }[];
  }[];
}

const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const MODES: ProgressionMode[] = ["double", "fixed", "manual"];

function normExercise(x: Partial<Record<keyof TemplateExercise, unknown>>): TemplateExercise | null {
  if (typeof x.exercise_id !== "string" || !x.exercise_id) return null;
  const min = clampInt(x.min_reps, 1, 100, 8);
  const max = clampInt(x.max_reps, min, 100, Math.max(min, 12));
  const inc = Number(x.increment_kg);
  const cue = typeof x.coach_cue === "string" ? x.coach_cue.trim().slice(0, 280) : "";
  return {
    exercise_id: x.exercise_id,
    exercise_name: typeof x.exercise_name === "string" && x.exercise_name.trim() ? x.exercise_name.trim().slice(0, 120) : tr`Exercise`,
    target_sets: clampInt(x.target_sets, 1, 20, 3),
    min_reps: min,
    max_reps: max,
    progression_mode: MODES.includes(x.progression_mode as ProgressionMode) ? (x.progression_mode as ProgressionMode) : "double",
    increment_kg: Number.isFinite(inc) && inc > 0 && inc <= 50 ? inc : 2.5,
    rest_seconds: clampInt(x.rest_seconds, 0, 1800, 120),
    coach_cue: cue || null,
    ...(x.focus === "strength" ? { focus: "strength" as const } : {}),
  };
}

/**
 * Snapshot a split for a template: active days in order, exercises in order, with targets and cues.
 * Exercise names are stored so the template still reads well if an exercise is later removed.
 */
export function snapshotSplit(split: SplitInput, exerciseName: (id: string) => string | undefined): TemplateData {
  const days = split.days
    .filter((d) => !d.archived_at)
    .sort((a, b) => a.sort_order - b.sort_order)
    .slice(0, MAX_DAYS)
    .map((d) => ({
      name: d.name.trim().slice(0, 80) || tr`Day`,
      exercises: [...d.planned]
        .sort((a, b) => a.sort_order - b.sort_order)
        .slice(0, MAX_EXERCISES)
        .map((p) => normExercise({ ...p, exercise_name: exerciseName(p.exercise_id) }))
        .filter((x): x is TemplateExercise => x != null),
    }));
  return { version: TEMPLATE_VERSION, split_name: split.name.trim().slice(0, 80), days };
}

/** Read a stored snapshot defensively (old or hand-edited data never breaks the screen). */
export function parseTemplateData(raw: unknown): TemplateData {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const days = Array.isArray(o.days) ? o.days : [];
  return {
    version: typeof o.version === "number" ? o.version : TEMPLATE_VERSION,
    split_name: typeof o.split_name === "string" ? o.split_name : "",
    days: days.slice(0, MAX_DAYS).map((d, i) => {
      const dd = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
      const ex = Array.isArray(dd.exercises) ? dd.exercises : [];
      return {
        name: typeof dd.name === "string" && dd.name.trim() ? dd.name.trim() : tr`Day ${i + 1}`,
        exercises: ex
          .slice(0, MAX_EXERCISES)
          .map((x) => normExercise((x && typeof x === "object" ? x : {}) as Record<string, unknown>))
          .filter((x): x is TemplateExercise => x != null),
      };
    }),
  };
}

/** "3 days · 14 exercises". */
export function templateSummary(data: TemplateData): string {
  const ex = data.days.reduce((a, d) => a + d.exercises.length, 0);
  return data.days.length === 1 ? ex === 1 ? tr`${data.days.length} day · ${ex} exercise` : tr`${data.days.length} day · ${ex} exercises` : ex === 1 ? tr`${data.days.length} days · ${ex} exercise` : tr`${data.days.length} days · ${ex} exercises`;
}

/** "3 × 8–12" or "5 × 5". */
export function schemeText(x: Pick<TemplateExercise, "target_sets" | "min_reps" | "max_reps">): string {
  return `${x.target_sets} × ${x.min_reps === x.max_reps ? x.min_reps : `${x.min_reps}–${x.max_reps}`}`;
}
