"use client";
/** Plan editing writes go straight to Supabase (online); errors are surfaced in the UI. */
import { tr } from "./i18n.ts";
import { z } from "zod";
import { ownerId } from "./data";
import { sb } from "./supabase";
import type { PlannedExercise, Profile, Exercise, WorkoutDay } from "./types";

export const nameSchema = z.string().trim().min(1, tr`Name is required`).max(80, tr`Keep it under 80 characters`);

export const prescriptionSchema = z
  .object({
    target_sets: z.number().int().min(1).max(20),
    min_reps: z.number().int().min(1).max(100),
    max_reps: z.number().int().min(1).max(100),
    progression_mode: z.enum(["double", "fixed", "manual"]),
    increment_kg: z.number().positive().max(50),
    rest_seconds: z.number().int().min(0).max(1800),
    focus: z.enum(["hypertrophy", "strength"]),
  })
  .refine((p) => p.min_reps <= p.max_reps, { message: tr`Min reps must be ≤ max reps`, path: ["min_reps"] });

export const exerciseSchema = z.object({
  name: z.string().trim().min(1, tr`Name is required`).max(120),
  muscle_groups: z.array(z.string().trim().min(1).max(40)).max(10),
  equipment: z.string().trim().min(1).max(40),
  movement_type: z.enum(["compound", "isolation", "other"]),
  is_bodyweight: z.boolean(),
  reps_only: z.boolean(),
  instructions: z.string().max(2000).nullable(),
  default_rest_seconds: z.number().int().min(0).max(1800).nullable(),
  default_increment_kg: z.number().positive().max(50).nullable(),
});

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

export async function createSplit(userId: string, name: string, sortOrder: number) {
  return must(await sb().from("training_splits").insert({ user_id: userId, name: nameSchema.parse(name), sort_order: sortOrder }).select().single());
}
export async function updateSplit(id: string, patch: Record<string, unknown>) {
  if (typeof patch.name === "string") patch.name = nameSchema.parse(patch.name);
  must(await sb().from("training_splits").update(patch).eq("id", id).select());
}
export async function deleteSplit(id: string) {
  must(await sb().from("training_splits").delete().eq("id", id).select());
}

export async function createDay(userId: string, splitId: string, name: string, sortOrder: number) {
  return must(await sb().from("workout_days").insert({ user_id: userId, split_id: splitId, name: nameSchema.parse(name), sort_order: sortOrder }).select().single()) as WorkoutDay;
}
export async function updateDay(id: string, patch: Record<string, unknown>) {
  if (typeof patch.name === "string") patch.name = nameSchema.parse(patch.name);
  must(await sb().from("workout_days").update(patch).eq("id", id).select());
}
export async function deleteDay(id: string) {
  must(await sb().from("workout_days").delete().eq("id", id).select());
}

export async function duplicateDay(userId: string, day: WorkoutDay, planned: PlannedExercise[], sortOrder: number) {
  const copy = await createDay(userId, day.split_id, tr`${day.name} (copy)`.slice(0, 80), sortOrder);
  if (planned.length) {
    must(
      await sb()
        .from("planned_exercises")
        .insert(planned.map(({ id: _id, workout_day_id: _w, ...p }) => ({ ...p, workout_day_id: copy.id, user_id: userId })))
        .select(),
    );
  }
  return copy;
}

/** Sort order for a new last row. Not the number of rows: after a delete that number can be taken. */
export const nextOrder = (rows: { sort_order: number }[]) => rows.reduce((m, r) => Math.max(m, r.sort_order + 1), 0);

/** Persist a new order for rows of a table, only touching those that changed. */
export async function reorder(table: "training_splits" | "workout_days" | "planned_exercises", rows: { id: string; sort_order: number }[]) {
  await Promise.all(rows.map((r, i) => (r.sort_order === i ? null : sb().from(table).update({ sort_order: i }).eq("id", r.id).select().then(must))));
}

export async function addPlanned(userId: string, dayId: string, ex: Exercise, profile: Profile, sortOrder: number) {
  return must(
    await sb()
      .from("planned_exercises")
      .insert({
        user_id: userId,
        workout_day_id: dayId,
        exercise_id: ex.id,
        sort_order: sortOrder,
        // Cardio: one bout by default (the rep range is unused).
        target_sets: ex.cardio_metrics != null ? 1 : profile.default_target_sets,
        min_reps: profile.default_min_reps,
        max_reps: profile.default_max_reps,
        progression_mode: "double",
        increment_kg: ex.default_increment_kg ?? profile.default_increment_kg,
        rest_seconds: ex.default_rest_seconds ?? profile.default_rest_seconds,
      })
      .select()
      .single(),
  ) as PlannedExercise;
}
/**
 * Swap the exercise in a plan slot for another, in one step: same position, sets and rep range.
 * The weight step follows the new exercise; cardio slots are a single entry.
 */
export async function replacePlanned(p: PlannedExercise, ex: Exercise, profile: Profile, wasCardio = false) {
  must(
    await sb()
      .from("planned_exercises")
      .update({
        exercise_id: ex.id,
        increment_kg: ex.default_increment_kg ?? profile.default_increment_kg,
        // These have no focus to choose, so don't leave a hidden one behind.
        ...(ex.cardio_metrics != null || ex.reps_only ? { focus: "hypertrophy" } : {}),
        target_sets: ex.cardio_metrics != null ? 1 : wasCardio ? profile.default_target_sets : p.target_sets,
      })
      .eq("id", p.id)
      .select(),
  );
}
export async function updatePlanned(id: string, patch: Partial<PlannedExercise>) {
  must(await sb().from("planned_exercises").update(patch).eq("id", id).select());
}
export async function deletePlanned(id: string) {
  must(await sb().from("planned_exercises").delete().eq("id", id).select());
}

export async function saveExercise(userId: string, id: string | null, values: z.infer<typeof exerciseSchema>) {
  const v = exerciseSchema.parse(values);
  if (id) return must(await sb().from("exercises").update(v).eq("id", id).select().single()) as Exercise;
  return must(await sb().from("exercises").insert({ ...v, user_id: userId, is_custom: true }).select().single()) as Exercise;
}

/**
 * Delete a custom exercise only if no plan or history uses it; otherwise archive it
 * so past sessions keep their records.
 */
export async function removeExercise(id: string): Promise<"deleted" | "archived"> {
  const [{ count: a }, { count: b }] = await Promise.all([
    sb().from("planned_exercises").select("id", { count: "exact", head: true }).eq("exercise_id", id).eq("user_id", ownerId()),
    sb().from("session_exercises").select("id", { count: "exact", head: true }).eq("exercise_id", id).eq("user_id", ownerId()),
  ]);
  if ((a ?? 0) + (b ?? 0) > 0) {
    must(await sb().from("exercises").update({ archived_at: new Date().toISOString() }).eq("id", id).select());
    return "archived";
  }
  must(await sb().from("exercises").delete().eq("id", id).select());
  return "deleted";
}
