"use client";
import { tr, trText } from "@/lib/i18n";
import { useMemo, useState } from "react";
import { encode } from "uqr";
import { Button, ConfirmButton, ErrorState, inputCls, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { inviteUrl } from "@/lib/invites";
import { myJoinLink } from "@/lib/onboarding-api";
import { useLoad } from "@/lib/useLoad";

function QrCode({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(text, { ecc: "M", border: 0 });
    return { size: qr.size, path: qr.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("") };
  }, [text]);
  // White edge on purpose, also in the dark theme: cameras need it to find the code.
  return (
    <svg role="img" aria-label={label} viewBox={`-4 -4 ${size + 8} ${size + 8}`} className="mx-auto w-full max-w-60 rounded-2xl" shapeRendering="crispEdges">
      <rect x="-4" y="-4" width={size + 8} height={size + 8} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** Trainer: one link and QR code for everyone. Each person who uses it waits until the trainer accepts. */
export function JoinLinkPanel() {
  const { user } = useAuth();
  const { data: code, error, loading, reload, setData } = useLoad(() => myJoinLink(), [user?.id]);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (loading && !code) return <Spinner />;
  if (error || !code) return <ErrorState error={error} onRetry={reload} />;
  const url = inviteUrl(window.location.origin, code);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setNote({ ok: true, text: tr`Link copied.` });
    } catch {
      setNote({ ok: false, text: tr`Couldn't copy. Press and hold the link to copy it.` });
    }
  };
  const share = async () => {
    setNote(null);
    if (!navigator.share) return copy();
    try {
      await navigator.share({ title: tr`Training invite`, text: tr`Train with me. Make your account with this link:`, url });
    } catch (e) {
      if ((e as Error).name !== "AbortError") await copy();
    }
  };
  const renew = async () => {
    try {
      setData(await myJoinLink(true));
      setNote({ ok: true, text: tr`New link made. The old link and QR code no longer work.` });
    } catch (e) {
      setNote({ ok: false, text: trText((e as Error).message) });
    }
  };

  return (
    <div className="flex flex-col gap-4 pb-2">
      <p className="text-sm text-muted">{tr`Put this link in your bio or print the QR code. It works for everyone and doesn't expire. You accept each person before they become your client.`}</p>
      <QrCode text={url} label={tr`QR code of your link`} />
      <input readOnly aria-label={tr`Your link`} className={`${inputCls} text-sm`} value={url} onFocus={(e) => e.currentTarget.select()} />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="primary" onClick={() => void share()}>
          {tr`Share`}
        </Button>
        <Button onClick={() => void copy()}>{tr`Copy`}</Button>
      </div>
      {note && (
        <p role={note.ok ? "status" : "alert"} className={note.ok ? "text-sm text-accent" : "text-sm text-danger"}>
          {note.text}
        </p>
      )}
      <ConfirmButton size="sm" label={tr`Make a new link`} confirmLabel={tr`Tap again: the old one stops working`} onConfirm={() => void renew()} />
    </div>
  );
}
