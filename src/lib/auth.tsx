"use client";
import type { Session, User } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useState, useMemo } from "react";
import { isLanguage, switchLanguage } from "./i18n";
import { cacheGet, cacheSet, wipeLocal } from "./localdb";
import { setDataUser } from "./data";
import { sb, supabaseConfigured } from "./supabase";
import { hasPending, initSync } from "./sync";
import type { Profile } from "./types";

interface AuthCtx {
  loading: boolean;
  user: User | null;
  profile: Profile | null;
  updateProfile: (patch: Partial<Profile>) => Promise<void>;
  signOut: (force?: boolean) => Promise<{ blocked: boolean }>;
  configured: boolean;
}

const Ctx = createContext<AuthCtx | null>(null);

const DEFAULT_PROFILE: Omit<Profile, "id"> = {
  display_name: null,
  preferred_units: "kg",
  default_rest_seconds: 120,
  default_increment_kg: 2.5,
  default_target_sets: 3,
  default_min_reps: 8,
  default_max_reps: 12,
  regressions_before_reduce: 2,
  progression_style: "push",
  theme: "dark",
};

function applyTheme(theme: Profile["theme"] | undefined) {
  const root = document.documentElement;
  const t = theme ?? "dark";
  const light = t === "light" || (t === "system" && window.matchMedia("(prefers-color-scheme: light)").matches);
  root.classList.toggle("light", light);
  root.style.colorScheme = light ? "light" : "dark";
  try {
    localStorage.setItem("wt-theme", t);
  } catch {}
}

async function fetchProfile(u: User, key: string, local: Profile | null, setProfile: (p: Profile) => void) {
    try {
      const { data, error } = await sb().from("profiles").select("*").eq("id", u.id).maybeSingle();
      if (error) throw error;
      let p = data as Profile | null;
      if (!p) {
        const ins = await sb().from("profiles").insert({ id: u.id }).select("*").single();
        if (ins.error) throw ins.error;
        p = ins.data as Profile;
      }
      p = { ...p, default_increment_kg: Number(p.default_increment_kg) };
      setProfile(p);
      applyTheme(p.theme);
      await cacheSet(key, p);
      // Picked on another device, or another account signed in here: reloads once in the right language.
      if (isLanguage(p.language)) switchLanguage(p.language);
    } catch {
      if (!local) setProfile({ id: u.id, ...DEFAULT_PROFILE });
    }
  }

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const configured = supabaseConfigured();
  const [loading, setLoading] = useState(configured);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);

  /** Resolves as soon as a usable profile exists (cached copy first); refreshes from the server in the background. */
  const loadProfile = useCallback(async (u: User) => {
    const key = `${u.id}:profile`;
    const local = await cacheGet<Profile>(key);
    if (local) {
      setProfile(local);
      applyTheme(local.theme);
      void fetchProfile(u, key, local, setProfile);
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setProfile({ id: u.id, ...DEFAULT_PROFILE });
      return;
    }
    await fetchProfile(u, key, null, setProfile);
  }, []);


  useEffect(() => {
    if (!configured) return;
    const client = sb();
    const handle = async (session: Session | null) => {
      const u = session?.user ?? null;
      setUser(u);
      setDataUser(u?.id ?? null);
      await initSync(u?.id ?? null);
      if (u) await loadProfile(u);
      else setProfile(null);
      setLoading(false);
    };
    client.auth.getSession().then(({ data }) => handle(data.session));
    const { data: sub } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") void handle(session);
    });
    return () => sub.subscription.unsubscribe();
  }, [configured, loadProfile]);

  const updateProfile = useCallback(
    async (patch: Partial<Profile>) => {
      if (!user || !profile) return;
      const next = { ...profile, ...patch };
      setProfile(next);
      if (patch.theme) applyTheme(patch.theme);
      void cacheSet(`${user.id}:profile`, next);
      const { error } = await sb().from("profiles").update(patch).eq("id", user.id);
      if (error) throw error;
    },
    [user, profile],
  );

  const signOut = useCallback(async (force = false) => {
    if (!force && (await hasPending())) return { blocked: true };
    await sb().auth.signOut();
    await wipeLocal();
    return { blocked: false };
  }, []);

  // The app is kg-only (martyn's choice), whatever an older profile row says.
  const kgProfile = useMemo(() => (profile ? { ...profile, preferred_units: "kg" as const } : null), [profile]);
  return <Ctx.Provider value={{ loading, user, profile: kgProfile, updateProfile, signOut, configured }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}
