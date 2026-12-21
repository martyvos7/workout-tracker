"use client";
import { tr } from "@/lib/i18n";
import { cx } from "@/components/ui";
import { useSignedUrl } from "@/lib/tracking";

/** A private progress photo, shown through an expiring signed URL. */
export function PhotoImg({ path, alt, className }: { path: string; alt: string; className?: string }) {
  const url = useSignedUrl(path);
  return (
    <div className={cx("relative overflow-hidden rounded-xl bg-surface-2", className)}>
      {url === null ? (
        <span className="absolute inset-0 animate-pulse bg-surface-2" aria-label={tr`Loading photo`} />
      ) : url === "" ? (
        <span className="absolute inset-0 grid place-items-center px-2 text-center text-[12px] text-dim">{tr`Couldn't load`}</span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- signed, expiring URLs; next/image would cache them
        <img src={url} alt={alt} className="absolute inset-0 size-full object-cover" loading="lazy" />
      )}
    </div>
  );
}
