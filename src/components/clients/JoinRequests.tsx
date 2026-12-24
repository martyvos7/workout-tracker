"use client";
import { tr, trText } from "@/lib/i18n";
import { useState } from "react";
import { Button } from "@/components/ui";
import { answerJoinRequest, type JoinRequest } from "@/lib/onboarding-api";

/** People who used the trainer's reusable link, with Accept and Decline. */
export function JoinRequests({ requests, onAnswered }: { requests: JoinRequest[]; onAnswered: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (!requests.length) return null;
  const answer = async (r: JoinRequest, accept: boolean) => {
    setErr(null);
    setBusy(r.client_id);
    try {
      await answerJoinRequest(r.client_id, accept);
    } catch (e) {
      setErr(trText((e as Error).message));
    } finally {
      setBusy(null);
      onAnswered();
    }
  };
  const shown = all ? requests : requests.slice(0, 3);
  return (
    <section className="mb-4 rounded-2xl border border-accent/40 bg-accent/5 px-4 pt-3">
      <h2 className="label !text-accent">{tr`Want to join you · ${requests.length}`}</h2>
      {err && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {err}
        </p>
      )}
      <ul className="mt-1 divide-y divide-line">
        {shown.map((r) => (
          <li key={r.client_id} className="flex min-h-14 items-center gap-2 py-1.5">
            <span className="min-w-0 flex-1 truncate font-semibold text-ink">{r.username}</span>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void answer(r, false)} aria-label={tr`Decline ${r.username}`}>
              {tr`Decline`}
            </Button>
            <Button size="sm" variant="primary" disabled={!!busy} onClick={() => void answer(r, true)} aria-label={tr`Accept ${r.username}`}>
              {tr`Accept`}
            </Button>
          </li>
        ))}
      </ul>
      {!all && requests.length > 3 && (
        <button type="button" onClick={() => setAll(true)} className="min-h-11 text-sm font-semibold text-accent">
          {tr`Show all ${requests.length}`}
        </button>
      )}
    </section>
  );
}
