"use client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

// When this phone last changed something, so copies saved before that aren't shown as current.
let changedAt = 0;
export const lastChange = () => changedAt;
export function markChanged() {
  changedAt = Date.now();
}
/** Table writes, plus the server functions that change someone's plan or workouts. */
const isWrite = (url: string, method: string) => /\/rest\/v1\//.test(url) && method !== "GET" && method !== "HEAD" && (!/\/rpc\//.test(url) || /\/rpc\/(assign_template|trainer_discard_live_workout)/.test(url));
const trackedFetch: typeof fetch = async (input, init) => {
  try {
    return await fetch(input, init);
  } finally {
    if (isWrite(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, init?.method ?? "GET")) markChanged();
  }
};

export function supabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY));
}

/** Browser client. Only the public URL and publishable/anon key are used; RLS protects all data. */
export function sb(): SupabaseClient {
  if (!client) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) throw new Error("Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.");
    client = createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "wt-auth" },
      global: { fetch: trackedFetch },
    });
  }
  return client;
}

/** True when an error is a connectivity failure rather than a server rejection. */
export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  const msg = String((err as { message?: string })?.message ?? err ?? "");
  return /fetch|network|Failed to fetch|Load failed|NetworkError|timeout|ECONN/i.test(msg);
}
