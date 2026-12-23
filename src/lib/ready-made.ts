/** Ready-made programs a trainer can add to their templates. Built-in exercises only, by their English name. */
import { tr } from "./i18n.ts";
import { TEMPLATE_VERSION, type TemplateData } from "./templates.ts";

type Line = [exercise: string, sets: number, min: number, max: number];
export interface ReadyMadeProgram {
  name: string;
  days: { name: string; lines: Line[] }[];
}

export const READY_MADE: ReadyMadeProgram[] = [
  {
    name: tr`Full body, 3 days`,
    days: [
      { name: tr`Full body A`, lines: [["Back Squat", 3, 6, 10], ["Barbell Bench Press", 3, 6, 10], ["Seated Cable Row", 3, 8, 12], ["Lateral Raise", 3, 12, 15], ["Cable Crunch", 3, 10, 15]] },
      { name: tr`Full body B`, lines: [["Romanian Deadlift", 3, 8, 10], ["Overhead Press", 3, 6, 10], ["Lat Pulldown", 3, 8, 12], ["Leg Extension", 3, 10, 15], ["Dumbbell Curl", 3, 10, 12]] },
      { name: tr`Full body C`, lines: [["Leg Press", 3, 8, 12], ["Incline Dumbbell Press", 3, 8, 12], ["Dumbbell Row", 3, 8, 12], ["Seated Leg Curl", 3, 10, 15], ["Triceps Pushdown", 3, 10, 12]] },
    ],
  },
  {
    name: tr`Upper / Lower, 4 days`,
    days: [
      { name: tr`Upper A`, lines: [["Barbell Bench Press", 4, 5, 8], ["Barbell Row", 4, 6, 10], ["Seated Dumbbell Shoulder Press", 3, 8, 12], ["Lat Pulldown", 3, 8, 12], ["Triceps Pushdown", 3, 10, 15], ["Dumbbell Curl", 3, 10, 15]] },
      { name: tr`Lower A`, lines: [["Back Squat", 4, 5, 8], ["Romanian Deadlift", 3, 8, 10], ["Leg Extension", 3, 10, 15], ["Seated Leg Curl", 3, 10, 15], ["Standing Calf Raise", 4, 10, 15]] },
      { name: tr`Upper B`, lines: [["Incline Dumbbell Press", 4, 8, 12], ["Seated Cable Row", 4, 8, 12], ["Lateral Raise", 4, 12, 15], ["Cable Fly", 3, 12, 15], ["Hammer Curl", 3, 10, 12], ["Overhead Triceps Extension", 3, 10, 12]] },
      { name: tr`Lower B`, lines: [["Leg Press", 4, 8, 12], ["Hip Thrust", 4, 8, 12], ["Bulgarian Split Squat", 3, 8, 12], ["Lying Leg Curl", 3, 10, 15], ["Seated Calf Raise", 4, 12, 15]] },
    ],
  },
  {
    name: tr`Push / Pull / Legs, 3 days`,
    days: [
      { name: tr`Push`, lines: [["Barbell Bench Press", 4, 6, 10], ["Seated Dumbbell Shoulder Press", 3, 8, 12], ["Incline Dumbbell Press", 3, 8, 12], ["Lateral Raise", 3, 12, 15], ["Triceps Pushdown", 3, 10, 15]] },
      { name: tr`Pull`, lines: [["Lat Pulldown", 4, 8, 12], ["Barbell Row", 3, 6, 10], ["Face Pull", 3, 12, 15], ["Barbell Curl", 3, 8, 12], ["Hammer Curl", 3, 10, 12]] },
      { name: tr`Legs`, lines: [["Back Squat", 4, 6, 10], ["Romanian Deadlift", 3, 8, 10], ["Leg Press", 3, 10, 12], ["Lying Leg Curl", 3, 10, 15], ["Standing Calf Raise", 4, 10, 15]] },
    ],
  },
];

export interface LibraryExercise {
  id: string;
  name: string;
  default_increment_kg: number | string | null;
  default_rest_seconds: number | null;
}

/** The program as template data, with the ids of the built-in exercises. Throws when one is missing. */
export function toTemplate(p: ReadyMadeProgram, library: LibraryExercise[]): TemplateData {
  const byName = new Map(library.map((e) => [e.name, e]));
  return {
    version: TEMPLATE_VERSION,
    split_name: p.name,
    days: p.days.map((d) => ({
      name: d.name,
      exercises: d.lines.map(([name, target_sets, min_reps, max_reps]) => {
        const e = byName.get(name);
        if (!e) throw new Error(tr`Couldn't add this program. Try again.`);
        return {
          exercise_id: e.id,
          exercise_name: e.name,
          target_sets,
          min_reps,
          max_reps,
          progression_mode: "double" as const,
          increment_kg: Number(e.default_increment_kg ?? 2.5),
          rest_seconds: e.default_rest_seconds ?? 120,
          coach_cue: null,
        };
      }),
    })),
  };
}
