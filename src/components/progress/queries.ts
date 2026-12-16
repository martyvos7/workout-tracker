"use client";
import { sb } from "@/lib/supabase";

export interface MuscleRow {
  exercise_id: string;
  started_at: string;
  working_sets: number;
}

/** Completed working-set counts per session exercise since `sinceIso` (null = all time). */
export async function fetchMuscleSets(sinceIso: string | null): Promise<MuscleRow[]> {
  let q = sb()
    .from("session_exercises")
    .select("exercise_id, workout_sessions!inner(started_at, status), sets(is_completed, set_type)")
    .neq("workout_sessions.status", "abandoned")
    .limit(5000);
  if (sinceIso) q = q.gte("workout_sessions.started_at", sinceIso);
  const { data, error } = await q;
  if (error) throw error;
  type Row = {
    exercise_id: string;
    workout_sessions: { started_at: string } | { started_at: string }[];
    sets: { is_completed: boolean; set_type: string }[];
  };
  return ((data ?? []) as Row[])
    .map((r) => {
      const ws = Array.isArray(r.workout_sessions) ? r.workout_sessions[0] : r.workout_sessions;
      return {
        exercise_id: r.exercise_id,
        started_at: ws.started_at,
        working_sets: r.sets.filter((s) => s.is_completed && s.set_type === "working").length,
      };
    })
    .filter((r) => r.working_sets > 0);
}

export type RangeKey = "4w" | "3m" | "6m" | "1y" | "all";
export const RANGES: { value: RangeKey; label: string }[] = [
  { value: "4w", label: "4W" },
  { value: "3m", label: "3M" },
  { value: "6m", label: "6M" },
  { value: "1y", label: "1Y" },
  { value: "all", label: "All" },
];

export function rangeStart(r: RangeKey): Date | null {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (r === "4w") d.setDate(d.getDate() - 28);
  else if (r === "3m") d.setMonth(d.getMonth() - 3);
  else if (r === "6m") d.setMonth(d.getMonth() - 6);
  else if (r === "1y") d.setFullYear(d.getFullYear() - 1);
  else return null;
  return d;
}
