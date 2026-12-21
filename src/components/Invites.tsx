"use client";
import { tr, trText } from "@/lib/i18n";
import { useState } from "react";
import { Button, ConfirmButton, ErrorState, Field, inputCls, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { inviteStatus, inviteStatusText, inviteUrl, sortInvites, type ClientInvite } from "@/lib/invites";
import { createInvite, listInvites, revokeInvite } from "@/lib/onboarding-api";
import { useLoad } from "@/lib/useLoad";

type ShareResult = "shared" | "copied" | "cancelled" | "failed";

/** Native share sheet where there is one, else copy to the clipboard. */
async function shareLink(url: string): Promise<ShareResult> {
  const text = tr`Here's your invite to train with me. Make your account with this link:`;
  if (typeof navigator !== "undefined" && navigator.share) {
    try {
      await navigator.share({ title: tr`Training invite`, text, url });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    return "failed";
  }
}

async function copyLink(url: string): Promise<ShareResult> {
  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    return "failed";
  }
}

/** Trainer: make, share and revoke client invite links (shown in a sheet on the Clients page). */
export function InvitesPanel() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => listInvites(), [user?.id]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fresh, setFresh] = useState<ClientInvite | null>(null);
  const [feedback, setFeedback] = useState<{ id: string; result: ShareResult } | null>(null);
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const inv = await createInvite(note);
      setFresh(inv);
      setNote("");
      reload();
    } catch (x) {
      setErr(trText((x as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const act = async (inv: ClientInvite, how: "share" | "copy") => {
    const url = inviteUrl(origin, inv.token);
    const result = how === "share" ? await shareLink(url) : await copyLink(url);
    setFeedback({ id: inv.id, result });
  };

  const revoke = async (inv: ClientInvite) => {
    setErr(null);
    try {
      await revokeInvite(inv.id);
      if (fresh?.id === inv.id) setFresh(null);
      reload();
    } catch (x) {
      setErr(trText((x as Error).message));
    }
  };

  const fb = (id: string) =>
    feedback?.id === id && feedback.result !== "cancelled" ? (
      <p role="status" className={feedback.result === "failed" ? "mt-2 text-sm text-danger" : "mt-2 text-sm text-accent"}>
        {feedback.result === "copied" ? tr`Link copied.` : feedback.result === "shared" ? tr`Link shared.` : tr`Couldn't copy. Press and hold the link to copy it.`}
      </p>
    ) : null;

  const list = sortInvites(data ?? []);

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={make} className="flex flex-col gap-3">
        <p className="text-sm text-muted">{tr`Send a link. Your client makes their own account with it and is added to your clients. Each link works once and expires after 14 days.`}</p>
        <Field label={tr`Who is it for? (optional)`}>
          <input className={inputCls} value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} placeholder={tr`e.g. Sam from the gym`} autoComplete="off" />
        </Field>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? tr`Making link…` : tr`Make invite link`}
        </Button>
        {err && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {err}
          </p>
        )}
      </form>

      {fresh && (
        <section>
          <h3 className="label mb-2 border-b border-line pb-2">{tr`New link`}</h3>
          <input readOnly aria-label={tr`Invite link`} className={`${inputCls} text-sm`} value={inviteUrl(origin, fresh.token)} onFocus={(e) => e.currentTarget.select()} />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button variant="primary" onClick={() => void act(fresh, "share")}>
              {tr`Share`}
            </Button>
            <Button onClick={() => void act(fresh, "copy")}>{tr`Copy`}</Button>
          </div>
          {fb(fresh.id)}
        </section>
      )}

      <section>
        <h3 className="label mb-2 border-b border-line pb-2">{tr`Your links`}</h3>
        {loading && !data ? (
          <Spinner />
        ) : error && !data ? (
          <ErrorState error={error} onRetry={reload} />
        ) : list.length === 0 ? (
          <p className="py-4 text-sm text-muted">{tr`No invite links yet.`}</p>
        ) : (
          <ul>
            {list.map((inv) => {
              const open = inviteStatus(inv) === "open";
              return (
                <li key={inv.id} className="border-b border-line py-3">
                  <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1">
                      <span className={open ? "block truncate font-semibold text-ink" : "block truncate font-semibold text-muted"}>{inv.note || tr`No note`}</span>
                      <span className={open ? "mt-0.5 block text-[12.5px] text-muted" : "mt-0.5 block text-[12.5px] text-dim"}>{inviteStatusText(inv)}</span>
                    </span>
                    {open && (
                      <Button size="sm" onClick={() => void act(inv, "share")}>
                        {tr`Share`}
                      </Button>
                    )}
                    <ConfirmButton size="sm" label={open ? tr`Revoke` : tr`Remove`} confirmLabel={tr`Sure?`} onConfirm={() => void revoke(inv)} />
                  </div>
                  {fb(inv.id)}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
