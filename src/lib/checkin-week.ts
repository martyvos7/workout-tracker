"use client";
/**
 * What happened in a check-in's week, for the trainer's review screen.
 * daily_metrics, progress_photos, food_logs and nutrition_targets are built by other features;
 * until they exist (or if a read fails) their section is simply empty. Swap these reads out
 * for those features' own helpers once they land.
 */
import { addDays, checkinPeriod, mean } from "./checkins";
import { sb } from "./supabase";

export interface WeekDayMetric {
  day: string;
  weight_kg: number | null;
  steps: number | null;
  water_ml: number | null;
}

export interface WeekPhoto {
  id: string;
  taken_on: string;
  pose: string | null;
  url: string | null;
}

export interface WeekSession {
  id: string;
  name: string;
  started_at: string;
  exercises: number;
}

export interface WeekNutrition {
  daysLogged: number;
  avg: { kcal: number; protein_g: number; carbs_g: number; fat_g: number };
  target: { kcal: number | null; protein_g: number | null; carbs_g: number | null; fat_g: number | null } | null;
}

export interface CheckinWeek {
  from: string;
  to: string;
  metrics: WeekDayMetric[] | null;
  weightAvg: number | null;
  prevWeightAvg: number | null;
  stepsAvg: number | null;
  waterAvg: number | null;
  photos: WeekPhoto[] | null;
  sessions: WeekSession[];
  nutrition: WeekNutrition | null;
}

/** Runs an optional read; a missing table or any error gives null. */
async function optional<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

async function readMetrics(clientId: string, from: string, to: string) {
  const rows = must<{ day: string; weight_kg: unknown; steps: unknown; water_ml: unknown }[]>(
    await sb().from("daily_metrics").select("day, weight_kg, steps, water_ml").eq("user_id", clientId).gte("day", from).lte("day", to).order("day"),
  );
  return (rows ?? []).map((r) => ({ day: r.day, weight_kg: num(r.weight_kg), steps: num(r.steps), water_ml: num(r.water_ml) }));
}

/** Photos taken between two days (inclusive), with 1-hour signed URLs. */
export async function readPhotos(clientId: string, from: string, to: string): Promise<WeekPhoto[] | null> {
  return optional(async () => {
    const rows = must<{ id: string; taken_on: string; pose: string | null; path: string }[]>(
      await sb().from("progress_photos").select("id, taken_on, pose, path").eq("user_id", clientId).gte("taken_on", from).lte("taken_on", to).order("taken_on"),
    );
    return Promise.all(
      (rows ?? []).map(async (r) => {
        const s = await sb().storage.from("progress-photos").createSignedUrl(r.path, 3600);
        return { id: r.id, taken_on: r.taken_on, pose: r.pose, url: s.error ? null : s.data.signedUrl };
      }),
    );
  });
}

async function readSessions(clientId: string, from: string, to: string): Promise<WeekSession[]> {
  // started_at is a timestamp: use local day bounds.
  const start = new Date(`${from}T00:00:00`).toISOString();
  const end = new Date(`${addDays(to, 1)}T00:00:00`).toISOString();
  const rows = must<{ id: string; name: string; started_at: string; session_exercises: { count: number }[] }[]>(
    await sb()
      .from("workout_sessions")
      .select("id, name, started_at, session_exercises(count)")
      .eq("user_id", clientId)
      .eq("status", "completed")
      .gte("started_at", start)
      .lt("started_at", end)
      .order("started_at"),
  );
  return (rows ?? []).map((r) => ({ id: r.id, name: r.name, started_at: r.started_at, exercises: r.session_exercises?.[0]?.count ?? 0 }));
}

async function readNutrition(clientId: string, from: string, to: string): Promise<WeekNutrition | null> {
  const logs = must<{ day: string; kcal: unknown; protein_g: unknown; carbs_g: unknown; fat_g: unknown }[]>(
    await sb().from("food_logs").select("day, kcal, protein_g, carbs_g, fat_g").eq("user_id", clientId).gte("day", from).lte("day", to),
  );
  const byDay = new Map<string, { kcal: number; protein_g: number; carbs_g: number; fat_g: number }>();
  for (const l of logs ?? []) {
    const d = byDay.get(l.day) ?? { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
    d.kcal += num(l.kcal) ?? 0;
    d.protein_g += num(l.protein_g) ?? 0;
    d.carbs_g += num(l.carbs_g) ?? 0;
    d.fat_g += num(l.fat_g) ?? 0;
    byDay.set(l.day, d);
  }
  const days = [...byDay.values()];
  const target = await optional(async () => {
    const t = must<{ kcal: unknown; protein_g: unknown; carbs_g: unknown; fat_g: unknown } | null>(
      await sb().from("nutrition_targets").select("kcal, protein_g, carbs_g, fat_g").eq("user_id", clientId).maybeSingle(),
    );
    return t ? { kcal: num(t.kcal), protein_g: num(t.protein_g), carbs_g: num(t.carbs_g), fat_g: num(t.fat_g) } : null;
  });
  if (!days.length && !target) return null;
  return {
    daysLogged: days.length,
    avg: {
      kcal: mean(days.map((d) => d.kcal)) ?? 0,
      protein_g: mean(days.map((d) => d.protein_g)) ?? 0,
      carbs_g: mean(days.map((d) => d.carbs_g)) ?? 0,
      fat_g: mean(days.map((d) => d.fat_g)) ?? 0,
    },
    target,
  };
}

export async function loadCheckinWeek(clientId: string, dueOn: string): Promise<CheckinWeek> {
  const { from, to, days } = checkinPeriod(dueOn);
  const prev = checkinPeriod(addDays(dueOn, -7));
  const [metricRows, prevRows, photos, sessions, nutrition] = await Promise.all([
    optional(() => readMetrics(clientId, from, to)),
    optional(() => readMetrics(clientId, prev.from, prev.to)),
    readPhotos(clientId, from, to),
    readSessions(clientId, from, to),
    optional(() => readNutrition(clientId, from, to)),
  ]);
  const byDay = new Map((metricRows ?? []).map((m) => [m.day, m]));
  const metrics = metricRows ? days.map((day) => byDay.get(day) ?? { day, weight_kg: null, steps: null, water_ml: null }) : null;
  return {
    from,
    to,
    metrics,
    weightAvg: mean((metricRows ?? []).map((m) => m.weight_kg)),
    prevWeightAvg: mean((prevRows ?? []).map((m) => m.weight_kg)),
    stepsAvg: mean((metricRows ?? []).map((m) => m.steps)),
    waterAvg: mean((metricRows ?? []).map((m) => m.water_ml)),
    photos,
    sessions,
    nutrition,
  };
}
