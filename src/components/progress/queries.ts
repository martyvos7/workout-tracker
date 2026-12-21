"use client";
import { ownerId } from "@/lib/data";
import { sb } from "@/lib/supabase";

export interface ProgressSet {
  weight_kg: number;
  reps: number;
  set_type: string;
  duration_sec: number;
  distance_km: number;
}

export interface ProgressRow {
  session_id: string;
  exercise_id: string;
  started_at: string;
  status: string;
  is_deload: boolean;
  /** Completed sets only. */
  sets: ProgressSet[];
}

/** Every logged exercise with its completed sets (abandoned workouts left out), oldest first. One query feeds the whole Progress tab. */
export async function fetchProgressRows(): Promise<ProgressRow[]> {
  const { data, error } = await sb()
    .from("session_exercises")
    .select("session_id, exercise_id, workout_sessions!inner(started_at, status, is_deload), sets(weight_kg, reps, set_type, is_completed, duration_sec, distance_km)")
    .eq("user_id", ownerId())
    .neq("workout_sessions.status", "abandoned")
    .limit(10000);
  if (error) throw error;
  type WS = { started_at: string; status: string; is_deload: boolean | null };
  type Row = {
    session_id: string;
    exercise_id: string;
    workout_sessions: WS | WS[];
    sets: { weight_kg: number | string; reps: number; set_type: string; is_completed: boolean; duration_sec: number | string | null; distance_km: number | string | null }[];
  };
  return ((data ?? []) as Row[])
    .map((r) => {
      const ws = Array.isArray(r.workout_sessions) ? r.workout_sessions[0] : r.workout_sessions;
      return {
        session_id: r.session_id,
        exercise_id: r.exercise_id,
        started_at: ws.started_at,
        status: ws.status,
        is_deload: !!ws.is_deload,
        sets: r.sets
          .filter((s) => s.is_completed)
          .map((s) => ({
            weight_kg: Number(s.weight_kg) || 0,
            reps: Number(s.reps) || 0,
            set_type: s.set_type,
            duration_sec: Number(s.duration_sec ?? 0) || 0,
            distance_km: Number(s.distance_km ?? 0) || 0,
          })),
      };
    })
    .sort((a, b) => a.started_at.localeCompare(b.started_at));
}
