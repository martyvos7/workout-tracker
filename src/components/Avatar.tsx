"use client";
import { tr, trText } from "@/lib/i18n";
import { useRef, useState } from "react";
import { cx } from "@/components/ui";

/** Round profile picture, or the first letter of the name when there's none. */
export function Avatar({ src, name, size = 72 }: { src?: string | null; name: string; size?: number }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- a local data URL; next/image adds nothing here
    <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover ring-1 ring-line" style={{ width: size, height: size }} />
  ) : (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-full bg-surface-2 font-bold uppercase text-muted ring-1 ring-line" style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {name.charAt(0) || "?"}
    </span>
  );
}

/** Center-crops and shrinks a photo to a small square JPEG data URL. */
async function toSquareJpeg(file: File, px = 320): Promise<string> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(tr`Couldn't read that photo.`);
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, px, px);
  bmp.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** Avatar with "Change photo" / "Remove" actions. */
export function AvatarPicker({ src, name, onChange }: { src?: string | null; name: string; onChange: (dataUrl: string | null) => Promise<void> | void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    setBusy(true);
    try {
      await onChange(await toSquareJpeg(f));
    } catch (e) {
      setErr(trText((e as Error).message) || tr`Couldn't use that photo.`);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <div className="flex items-center gap-4">
      <button type="button" onClick={() => input.current?.click()} aria-label={tr`Change profile picture`} className={cx("rounded-full active:opacity-70", busy && "opacity-50")}>
        <Avatar src={src} name={name} />
      </button>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <span className="truncate text-lg font-semibold">{name}</span>
        <div className="flex gap-4 text-sm font-semibold">
          <button type="button" onClick={() => input.current?.click()} className="min-h-8 text-accent active:opacity-70" disabled={busy}>
            {busy ? tr`Saving…` : src ? tr`Change photo` : tr`Add photo`}
          </button>
          {src && !busy && (
            <button type="button" onClick={() => onChange(null)} className="min-h-8 text-dim active:text-ink">
              {tr`Remove`}
            </button>
          )}
        </div>
        {err && <span role="alert" className="text-xs text-danger">{err}</span>}
      </div>
      <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
    </div>
  );
}
