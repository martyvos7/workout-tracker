"use client";
import type { Session, User } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const configured = supabaseConfigured();
  const [loading, setLoading] = useState(configured);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);

  // Who is signed in and their newest profile, readable outside React's render cycle.
  const signedIn = useRef<string | null>(null);
  const latest = useRef<Profile | null>(null);
  /** Profile saves so far, and how many are still on their way. */
  const saves = useRef({ started: 0, open: 0 });
  const showProfile = useCallback((p: Profile | null) => {
    latest.current = p;
    setProfile(p);
  }, []);

  /** Gets the profile from the server. Throws when that fails. */
  const refreshProfile = useCallback(
    async (u: User) => {
      const before = saves.current.started;
      const { data, error } = await sb().from("profiles").select("*").eq("id", u.id).maybeSingle();
      if (error) throw error;
      let p = data as Profile | null;
      if (!p) {
        const ins = await sb().from("profiles").insert({ id: u.id }).select("*").single();
        if (ins.error) throw ins.error;
        p = ins.data as Profile;
      }
      // Signed out meanwhile, or a setting was changed while this was loading: what we got is old.
      if (signedIn.current !== u.id || saves.current.open || saves.current.started !== before) return;
      p = { ...p, default_increment_kg: Number(p.default_increment_kg) };
      showProfile(p);
      applyTheme(p.theme);
      await cacheSet(`${u.id}:profile`, p).catch(() => {});
      // Picked on another device, or another account signed in here: reloads once in the right language.
      if (isLanguage(p.language)) void switchLanguage(p.language).catch(() => {});
    },
    [showProfile],
  );

  /** Resolves as soon as a usable profile exists (cached copy first); refreshes from the server in the background. */
  const loadProfile = useCallback(
    async (u: User) => {
      const local = await cacheGet<Profile>(`${u.id}:profile`).catch(() => undefined);
      if (signedIn.current !== u.id) return;
      if (local) {
        showProfile(local);
        applyTheme(local.theme);
        void refreshProfile(u).catch(() => {});
        return;
      }
      if (navigator.onLine) await refreshProfile(u).catch(() => {});
      if (signedIn.current === u.id && !latest.current) showProfile({ id: u.id, ...DEFAULT_PROFILE });
    },
    [refreshProfile, showProfile],
  );

  useEffect(() => {
    if (!configured) return;
    const client = sb();
    const handle = async (session: Session | null) => {
      const u = session?.user ?? null;
      // Supabase says "signed in" again every time the app comes back to the foreground. Same
      // person: only refresh the profile, so open screens don't start over.
      if (u && u.id === signedIn.current) {
        void refreshProfile(u).catch(() => {});
        return;
      }
      signedIn.current = u?.id ?? null;
      showProfile(null);
      setUser(u);
      setDataUser(u?.id ?? null);
      await initSync(u?.id ?? null);
      if (u) await loadProfile(u);
      if (signedIn.current === (u?.id ?? null)) setLoading(false);
    };
    client.auth.getSession().then(({ data }) => handle(data.session));
    const { data: sub } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") void handle(session);
    });
    return () => sub.subscription.unsubscribe();
  }, [configured, loadProfile, refreshProfile, showProfile]);

  const updateProfile = useCallback(
    async (patch: Partial<Profile>) => {
      const before = latest.current;
      if (!user || !before) return;
      const show = (p: Profile) => {
        showProfile(p);
        if (patch.theme) applyTheme(p.theme);
        void cacheSet(`${user.id}:profile`, p).catch(() => {});
      };
      show({ ...before, ...patch });
      saves.current.started++;
      saves.current.open++;
      try {
        const { error } = await sb().from("profiles").update(patch).eq("id", user.id);
        if (error) throw error;
      } catch (e) {
        // Not saved: put these settings back, unless they were changed again since.
        const now = latest.current;
        if (now?.id === user.id) {
          const undo = Object.keys(patch).filter((k) => now[k as keyof Profile] === patch[k as keyof Profile]);
          show({ ...now, ...Object.fromEntries(undo.map((k) => [k, before[k as keyof Profile]])) });
        }
        throw e;
      } finally {
        saves.current.open--;
      }
    },
    [user, showProfile],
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
