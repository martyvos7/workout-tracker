"use client";
import { tr } from "@/lib/i18n";
import { useEffect, useState } from "react";
import { useSyncStatus } from "@/lib/sync";
import { cx } from "./ui";

/** Small, always-honest save indicator. Only says "Saved" after the server confirmed. */
export function SyncBadge({ inline = false }: { inline?: boolean }) {
  const st = useSyncStatus();
  const [showSaved, setShowSaved] = useState(false);
  useEffect(() => {
    if (st.state !== "saved") return;
    setShowSaved(true);
    const t = setTimeout(() => setShowSaved(false), 2500);
    return () => clearTimeout(t);
  }, [st.state, st.lastSavedAt]);

  let label: string | null = null;
  let tone = "bg-surface-2 text-muted";
  if (st.state === "offline") {
    label = st.pending ? tr`Offline · ${st.pending} waiting to sync` : tr`Offline`;
    tone = "bg-warn/15 text-warn";
  } else if (st.state === "saving") {
    label = tr`Saving…`;
  } else if (st.state === "error") {
    label = tr`Sync problem · ${st.pending} pending, retrying`;
    tone = "bg-danger/15 text-danger";
  } else if (st.state === "saved" && (showSaved || inline)) {
    label = tr`Saved`;
    tone = "bg-accent/15 text-accent";
  }
  if (!label) return inline ? <span className="text-xs text-muted" /> : null;
  const Tag = inline ? "span" : "div";
  return (
    <Tag
      role="status"
      aria-live="polite"
      className={cx(inline ? "" : "pointer-events-none fixed bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] left-1/2 z-40 -translate-x-1/2 shadow-lg", "rounded-full px-3 py-1 text-xs font-semibold", tone)}
      title={st.lastError ?? undefined}
    >
      {label}
    </Tag>
  );
}
