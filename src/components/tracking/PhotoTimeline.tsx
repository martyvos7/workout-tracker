"use client";
import { useState } from "react";
import { ConfirmButton, Sheet } from "@/components/ui";
import { fmtDateLong } from "@/lib/dates";
import { groupByDay, parseDay, type ProgressPhoto } from "@/lib/tracking-math";
import { PhotoImg } from "./PhotoImg";

const longDay = (day: string) => fmtDateLong(parseDay(day).toISOString());
const poseLabel = (p: ProgressPhoto["pose"]) => (p ? p[0].toUpperCase() + p.slice(1) : "Other");

/** Photos by date, newest first. Tap a photo to view it large; owners can delete from there. */
export function PhotoTimeline({ photos, onDelete }: { photos: ProgressPhoto[]; onDelete?: (p: ProgressPhoto) => Promise<void> }) {
  const [open, setOpen] = useState<ProgressPhoto | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const groups = groupByDay(photos);

  const remove = async () => {
    if (!open || !onDelete) return;
    setErr(null);
    setBusy(true);
    try {
      await onDelete(open);
      setOpen(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h2 className="label mb-2 border-b border-line pb-2">Timeline</h2>
      <ul>
        {groups.map((g) => (
          <li key={g.day} className="border-b border-line py-3">
            <p className="mb-2 text-[13px] font-medium text-dim">{longDay(g.day)}</p>
            <div className="grid grid-cols-3 gap-2">
              {g.photos.map((p) => (
                <button key={p.id} onClick={() => setOpen(p)} className="min-w-0 text-left active:opacity-80">
                  <PhotoImg path={p.path} alt={`${poseLabel(p.pose)} photo, ${longDay(g.day)}`} className="aspect-[3/4] w-full" />
                  <span className="label mt-1 block">{poseLabel(p.pose)}</span>
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <Sheet
        open={!!open}
        onClose={() => {
          setOpen(null);
          setErr(null);
        }}
        title={open ? `${poseLabel(open.pose)} · ${longDay(open.taken_on)}` : ""}
      >
        {open && (
          <div className="flex flex-col gap-4">
            <PhotoImg path={open.path} alt={`${poseLabel(open.pose)} photo, ${longDay(open.taken_on)}`} className="aspect-[3/4] w-full" />
            {err && (
              <p role="alert" className="text-sm text-danger">
                {err}
              </p>
            )}
            {onDelete && <ConfirmButton label={busy ? "Deleting…" : "Delete photo"} confirmLabel="Tap again to delete" onConfirm={() => void remove()} />}
          </div>
        )}
      </Sheet>
    </section>
  );
}
