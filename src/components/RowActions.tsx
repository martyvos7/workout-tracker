"use client";
import { useState } from "react";
import { Button, ConfirmButton, Field, inputCls, Sheet } from "./ui";

/** Name prompt in a bottom sheet (used for create/rename). */
export function NameSheet({ open, title, initial = "", cta, onClose, onSubmit }: { open: boolean; title: string; initial?: string; cta: string; onClose: () => void; onSubmit: (name: string) => Promise<void> }) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {open && <NameForm initial={initial} cta={cta} onSubmit={onSubmit} />}
    </Sheet>
  );
}

function NameForm({ initial, cta, onSubmit }: { initial: string; cta: string; onSubmit: (name: string) => Promise<void> }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        try {
          await onSubmit(v.trim());
        } catch (x) {
          const z = x as { issues?: { message: string }[]; message?: string };
          setErr(z.issues?.[0]?.message ?? z.message ?? "Could not save");
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label="Name">
        <input className={inputCls} value={v} onChange={(e) => setV(e.target.value)} autoFocus maxLength={80} placeholder="e.g. Push A" />
      </Field>
      {err && <p className="text-sm text-danger" role="alert">{err}</p>}
      <Button type="submit" variant="primary" disabled={busy || !v.trim()}>
        {busy ? "Saving…" : cta}
      </Button>
    </form>
  );
}

export function ReorderButtons({ index, count, onMove, label }: { index: number; count: number; onMove: (dir: -1 | 1) => void; label: string }) {
  return (
    <div className="flex flex-col">
      <button className="grid h-6 w-10 place-items-center text-muted disabled:opacity-20" disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Move ${label} up`}>
        ▲
      </button>
      <button className="grid h-6 w-10 place-items-center text-muted disabled:opacity-20" disabled={index === count - 1} onClick={() => onMove(1)} aria-label={`Move ${label} down`}>
        ▼
      </button>
    </div>
  );
}

export function ActionsSheet({
  open,
  title,
  onClose,
  actions,
  destructive,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  actions: { label: string; onClick: () => void }[];
  destructive?: { label: string; onConfirm: () => void };
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="flex flex-col gap-2">
        {actions.map((a) => (
          <Button key={a.label} onClick={a.onClick} className="justify-start">
            {a.label}
          </Button>
        ))}
        {destructive && <ConfirmButton label={destructive.label} onConfirm={destructive.onConfirm} />}
      </div>
    </Sheet>
  );
}
