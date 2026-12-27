"use client";
import { getSchedule, listCheckins } from "./checkins-data";
import { clientNews, type News } from "./client-news";
import { sb } from "./supabase";
import { addDays, dayKey, fetchMetrics } from "./tracking";

export async function loadClientNews(clientId: string): Promise<News> {
  const today = dayKey();
  const one = async <T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T | null> => {
    const r = await q;
    if (r.error) throw r.error;
    return (r.data as T[] | null)?.[0] ?? null;
  };
  const splits = sb().from("training_splits").select("name, days:workout_days(id, archived_at)").eq("user_id", clientId).is("archived_at", null).order("is_main", { ascending: false }).order("sort_order").order("created_at");
  const [schedule, checkins, metrics, food, targets, intake, plan] = await Promise.all([
    getSchedule(clientId),
    listCheckins(clientId, 12),
    fetchMetrics(clientId, addDays(today, -27), today),
    one<{ day: string }>(sb().from("food_logs").select("day").eq("user_id", clientId).order("day", { ascending: false }).limit(1)),
    one<{ user_id: string }>(sb().from("nutrition_targets").select("user_id").eq("user_id", clientId)),
    one<{ submitted_at: string }>(sb().from("intake_responses").select("submitted_at").eq("user_id", clientId)),
    one<{ name: string; days: { archived_at: string | null }[] }>(splits.limit(1)),
  ]);
  return clientNews({
    now: new Date(),
    schedule,
    checkins,
    metrics,
    lastFoodDay: food?.day ?? null,
    hasTargets: !!targets,
    intakeAt: intake?.submitted_at ?? null,
    splits: plan ? [{ name: plan.name, days: plan.days.filter((d) => !d.archived_at).length }] : [],
  });
}
