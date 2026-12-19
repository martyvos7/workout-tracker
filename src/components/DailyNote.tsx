"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { displayLogin } from "@/lib/username";

/** martyn's request: the "scar" account gets a "te quiero" popup the first time the app opens each day. */
const RECIPIENT = "scar";

const SEEN_KEY = "wt-tequiero-seen";
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

export function DailyNote() {
  const { user, profile } = useAuth();
  const [open, setOpen] = useState(false);
  const isRecipient = !!user?.email && displayLogin(user.email).toLowerCase() === RECIPIENT;
  // Setting profiles.tequiero_reset_at to now() makes it show again (no deploy needed).
  const resetAt = profile?.tequiero_reset_at ? Date.parse(profile.tequiero_reset_at) : 0;

  useEffect(() => {
    if (!isRecipient) return;
    const check = () => {
      try {
        const seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null") as { day: string; at: number } | null;
        if (!seen || seen.day !== today() || resetAt > seen.at) setOpen(true);
      } catch {
        setOpen(true);
      }
    };
    check();
    // The PWA can stay open across midnight; check again when it comes back to the foreground.
    const onVis = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [isRecipient, resetAt]);

  if (!open) return null;
  const close = () => {
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify({ day: today(), at: Date.now() }));
    } catch {
      /* ignore */
    }
    setOpen(false);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="te quiero mi amor" className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-6 backdrop-blur-sm" onClick={close}>
      <div className="w-full max-w-xs animate-[pop_.35s_ease-out] rounded-2xl border border-line bg-surface p-8 text-center shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 animate-pulse text-6xl" aria-hidden>
          ❤️
        </div>
        <p className="bg-gradient-to-br from-[#ff6b5e] via-[#ef233c] to-[#a4161a] bg-clip-text pr-[0.1em] text-5xl leading-[1.05] font-black italic tracking-tight text-transparent">te quiero mi amor</p>
        <button onClick={close} className="mt-8 min-h-12 w-full rounded-xl bg-gradient-to-br from-[#ff6b5e] to-[#c1121f] text-lg font-bold text-white active:scale-95">
          ❤️
        </button>
      </div>
    </div>
  );
}
