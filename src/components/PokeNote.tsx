"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { markPokesSeen, myUnseenPokes, type Poke } from "@/lib/friends";

/** Shows "1 more rep!" pokes from friends when the app opens or comes back to the foreground. */
export function PokeNote() {
  const { user } = useAuth();
  const [pokes, setPokes] = useState<Poke[]>([]);

  useEffect(() => {
    if (!user) return;
    let live = true;
    const check = () => {
      if (!navigator.onLine || document.visibilityState !== "visible") return;
      myUnseenPokes()
        .then((p) => live && p.length > 0 && setPokes(p))
        .catch(() => {});
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", check);
    };
  }, [user]);

  if (!pokes.length) return null;
  const close = () => {
    setPokes([]);
    void markPokesSeen().catch(() => {});
  };
  const names = [...new Set(pokes.map((p) => p.from_username ?? "A friend"))];
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

  return (
    <div role="dialog" aria-modal="true" aria-label="Poke from a friend" className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-6 backdrop-blur-sm" onClick={close}>
      <div className="w-full max-w-xs animate-[pop_.35s_ease-out] rounded-3xl border border-line bg-surface p-8 text-center shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 text-6xl" aria-hidden>
          💪
        </div>
        <p className="text-sm font-semibold text-muted">
          {who} poked you{pokes.length > names.length ? ` ×${pokes.length}` : ""}
        </p>
        <p className="mt-2 bg-gradient-to-br from-[#ff6b5e] via-[#ef233c] to-[#a4161a] bg-clip-text pr-[0.1em] text-4xl font-black italic tracking-tight text-transparent">Do 1 more rep!</p>
        <button onClick={close} className="mt-8 min-h-12 w-full rounded-2xl bg-gradient-to-br from-[#ff6b5e] to-[#c1121f] text-lg font-bold text-white active:scale-95">
          On it
        </button>
      </div>
    </div>
  );
}
