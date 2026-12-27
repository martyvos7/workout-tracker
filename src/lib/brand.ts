"use client";
/** A trainer's own brand: name, logo and welcome text, shown on their invite page and to their clients. */
import { sb } from "./supabase";

export interface Brand {
  name: string | null;
  welcome: string | null;
  /** Small PNG/JPEG data URL, resized on the device. */
  logo: string | null;
}
export const NO_BRAND: Brand = { name: null, welcome: null, logo: null };

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

/** My own brand (as a trainer) or my trainer's (as their client). */
export async function getBrand(trainerId: string): Promise<Brand> {
  return must<Brand | null>(await sb().from("trainer_brands").select("name, welcome, logo").eq("trainer_id", trainerId).maybeSingle()) ?? NO_BRAND;
}

export async function saveBrand(trainerId: string, b: Brand): Promise<void> {
  const clean = { name: b.name?.trim() || null, welcome: b.welcome?.trim() || null, logo: b.logo };
  must(await sb().from("trainer_brands").upsert({ trainer_id: trainerId, ...clean }, { onConflict: "trainer_id" }).select("trainer_id"));
}
