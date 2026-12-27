"use client";
import { tr, trText } from "@/lib/i18n";
import { useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import type { Brand } from "@/lib/brand";

const MAX_LOGO_CHARS = 150_000;

/** Shrinks a logo to fit 480 × 240 and keeps see-through backgrounds. */
async function toLogo(file: File): Promise<string> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  for (const box of [480, 320, 200]) {
    const scale = Math.min(1, box / bmp.width, box / 2 / bmp.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) break;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (png.length <= MAX_LOGO_CHARS) {
      bmp.close();
      return png;
    }
  }
  bmp.close();
  throw new Error(tr`That picture is too detailed for a logo. Try a simpler one.`);
}

/** How a trainer looks to their clients: logo (or photo), name and welcome text. */
export function BrandCard({ brand, username, photo, showWelcome = true }: { brand: Brand; username: string; photo: string | null; showWelcome?: boolean }) {
  return (
    <div>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small data URL */}
      {brand.logo && <img src={brand.logo} alt="" className="mb-3 max-h-20 max-w-[200px] object-contain object-left" />}
      <div className="flex items-center gap-3">
        <Avatar src={photo} name={brand.name || username} size={44} />
        <div className="min-w-0 leading-tight">
          <p className="truncate text-[17px] font-semibold text-ink">{brand.name || username}</p>
          <p className="truncate text-[12.5px] text-muted">{brand.name ? tr`Your trainer · ${username}` : tr`Your trainer`}</p>
        </div>
      </div>
      {showWelcome && brand.welcome && <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-muted">{brand.welcome}</p>}
    </div>
  );
}

export function LogoPicker({ logo, onChange }: { logo: string | null; onChange: (logo: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    try {
      onChange(await toLogo(f));
    } catch (e) {
      setErr(trText((e as Error).message) || tr`Couldn't use that photo.`);
    } finally {
      if (input.current) input.current.value = "";
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-muted">{tr`Logo`}</span>
      <div className="flex min-h-20 items-center gap-4 rounded-xl border border-line bg-surface-2 px-4 py-3">
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small data URL
          <img src={logo} alt={tr`Your logo`} className="max-h-14 max-w-[45%] object-contain" />
        ) : (
          <span className="flex-1 text-sm text-dim">{tr`No logo yet`}</span>
        )}
        <span className="ml-auto flex gap-4 text-sm font-semibold">
          <button type="button" onClick={() => input.current?.click()} className="min-h-11 text-accent active:opacity-70">
            {logo ? tr`Change` : tr`Add logo`}
          </button>
          {logo && (
            <button type="button" onClick={() => onChange(null)} className="min-h-11 text-dim active:text-ink">
              {tr`Remove`}
            </button>
          )}
        </span>
      </div>
      {err && (
        <span role="alert" className="text-xs text-danger">
          {err}
        </span>
      )}
      <input ref={input} type="file" accept="image/*" aria-label={tr`Logo`} className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
    </div>
  );
}
