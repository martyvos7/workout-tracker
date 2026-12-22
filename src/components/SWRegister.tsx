"use client";
import { useEffect } from "react";

export function SWRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    // A new address per release makes phones pick up the new files for offline use. It downloads
    // every screen, so let the one that is opening go first.
    const register = () => navigator.serviceWorker.register(`/sw.js?v=${process.env.BUILD_ID}`, { scope: "/" }).catch(() => undefined);
    const t = setTimeout(register, 4000);
    return () => clearTimeout(t);
  }, []);
  return null;
}
