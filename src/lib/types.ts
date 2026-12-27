import type { Language } from "./i18n.ts";
export type Units = "kg" | "lb";
export type ProgressionMode = "double" | "fixed" | "manual";
/** What an exercise is trained for on a given day; "last time" is looked up per focus (see focus.ts). */
export type Focus = "hypertrophy" | "strength";
export type SetType = "warmup" | "working" | "drop" | "partial" | "failure";
export type SessionStatus = "in_progress" | "completed" | "abandoned";
export type SessionExerciseStatus = "pending" | "skipped" | "done";

export interface Profile {
  id: string;
  display_name: string | null;
  preferred_units: Units;
  default_rest_seconds: number;
  default_increment_kg: number;
  default_target_sets: number;
  default_min_reps: number;
  default_max_reps: number;
  regressions_before_reduce: number;
  progression_style: "conservative" | "standard" | "push";
  tequiero_reset_at?: string | null;
  show_ratings?: boolean;
  logo_load?: boolean;
  show_warmups?: boolean;
  /** Suggest a deload day on Today when fatigue builds up. */
  show_deload?: boolean;
  /** Deload week in progress until this time (set when a suggestion is accepted). */
  deload_until?: string | null;
  /** Body model for the muscle heat map. */
  gender?: "male" | "female" | null;
  /** Small JPEG data URL, resized on the device. */
  avatar_url?: string | null;
  /** Trainer mode: Clients tab replaces Today; Plan/Progress/History show a picked client. */
  trainer_mode?: boolean;
  /** Trainer account (set by an admin). Only trainer accounts can use Trainer mode or add clients. */
  is_trainer?: boolean;
  theme: "dark" | "light" | "system";
  /** App language; missing until the language migration is applied. */
  language?: Language;
}

export type CardioMetric = "distance" | "speed" | "incline" | "level";

export interface Exercise {
  id: string;
  user_id: string | null;
  name: string;
  muscle_groups: string[];
  equipment: string;
  movement_type: "compound" | "isolation" | "other";
  is_custom: boolean;
  is_bodyweight: boolean;
  /** Bodyweight-only: log reps, no weight; progresses by reps. */
  reps_only: boolean;
  /** Cardio: which machine numbers to log besides time (null = strength exercise). */
  cardio_metrics?: CardioMetric[] | null;
  instructions: string | null;
  default_rest_seconds: number | null;
  default_increment_kg: number | null;
  archived_at: string | null;
}

export interface TrainingSplit {
  id: string;
  user_id: string;
  name: string;
  sort_order: number;
  created_at: string;
  archived_at: string | null;
  /** The split Today follows; at most one per person. Missing on plans saved on the phone before this existed. */
  is_main?: boolean;
}

export interface WorkoutDay {
  id: string;
  split_id: string;
  user_id: string;
  name: string;
  sort_order: number;
  archived_at: string | null;
  /** Weekdays this day is planned on, 1 = Monday … 7 = Sunday. Missing on older saved plans: none. */
  weekdays?: number[];
}

export interface Prescription {
  target_sets: number;
  min_reps: number;
  max_reps: number;
  progression_mode: ProgressionMode;
  increment_kg: number;
  rest_seconds: number;
}

export interface PlannedExercise extends Prescription {
  id: string;
  workout_day_id: string;
  user_id: string;
  exercise_id: string;
  sort_order: number;
  /** Missing on plans saved on the phone before this existed: hypertrophy. */
  focus?: Focus;
}

export interface WorkoutSession {
  id: string;
  user_id: string;
  split_id: string | null;
  workout_day_id: string | null;
  name: string;
  started_at: string;
  completed_at: string | null;
  notes: string | null;
  status: SessionStatus;
  /** A lighter recovery workout: half the sets, ~15% less weight. Ignored as "last time" by the engine and ratings. */
  is_deload?: boolean;
  updated_at?: string;
}

export interface SessionExercise extends Prescription {
  id: string;
  session_id: string;
  user_id: string;
  exercise_id: string;
  sort_order: number;
  recommendation_snapshot: RecommendationSnapshot | null;
  notes: string | null;
  felt_hard: boolean;
  hold_load: boolean;
  status: SessionExerciseStatus;
  /** Copied from the plan when the workout starts. */
  focus?: Focus;
}

export interface SetRow {
  id: string;
  session_exercise_id: string;
  user_id: string;
  set_number: number;
  weight_kg: number;
  reps: number;
  set_type: SetType;
  is_completed: boolean;
  completed_at: string | null;
  notes: string | null;
  /** Cardio bouts: time plus the exercise's metrics. Null on strength sets. */
  duration_sec?: number | null;
  distance_km?: number | null;
  speed_kmh?: number | null;
  incline_pct?: number | null;
  level?: number | null;
}

export type RecommendationState = "build" | "increase" | "repeat" | "reduce" | "new" | "manual" | "deload";

export interface SetTarget {
  weight_kg: number;
  reps: number;
}

export interface RecommendationSnapshot {
  state: RecommendationState;
  title: string;
  message: string;
  reason: string;
  targets: SetTarget[];
  based_on: { date: string; sets: SetTarget[] } | null;
  prescription: Omit<Prescription, "rest_seconds">;
  generated_at: string;
  /** Pre-fatigue from doing exercises out of order (see prefatigue.ts). */
  fatigue?: { pct: number; units: number; baseline: number; after: string[]; off?: boolean } | null;
  /** Plan-order sets-equivalent normally done before this exercise. */
  fatigue_baseline?: number;
  /** Targets before any pre-fatigue adjustment. */
  fresh_targets?: SetTarget[];
}
