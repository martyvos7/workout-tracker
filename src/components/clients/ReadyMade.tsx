"use client";
import { tr, trText } from "@/lib/i18n";
import { useState } from "react";
import { Button } from "@/components/ui";
import { READY_MADE, type ReadyMadeProgram } from "@/lib/ready-made";
import { addReadyMade } from "@/lib/templates-api";

/** Programs a trainer can add to their own templates with one tap. */
export function ReadyMade({ userId, have, onAdded }: { userId: string; have: string[]; onAdded: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const list = READY_MADE.filter((p) => !have.includes(p.name));
  if (!list.length) return null;
  const add = async (p: ReadyMadeProgram) => {
    setErr(null);
    setBusy(p.name);
    try {
      await addReadyMade(userId, p);
      onAdded();
    } catch (e) {
      setErr(trText((e as Error).message));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="mt-8">
      <h2 className="label border-b border-line pb-2">{tr`Ready-made programs`}</h2>
      <ul>
        {list.map((p) => (
          <li key={p.name} className="flex min-h-[68px] items-center gap-3 border-b border-line">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px] font-semibold text-ink">{p.name}</span>
              <span className="mt-0.5 block truncate text-[12.5px] text-muted">{p.days.map((d) => d.name).join(" · ")}</span>
            </span>
            <Button size="sm" disabled={!!busy} onClick={() => void add(p)} aria-label={tr`Add ${p.name}`}>
              {busy === p.name ? tr`Adding…` : tr`Add`}
            </Button>
          </li>
        ))}
      </ul>
      {err && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {err}
        </p>
      )}
    </section>
  );
}
