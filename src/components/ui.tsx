"use client";
import { language, tr, trText } from "@/lib/i18n";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useActiveClient } from "@/lib/trainer";
import { displayLogin } from "@/lib/username";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

type BtnVariant = "primary" | "secondary" | "ghost" | "danger";
const btnBase = "inline-flex items-center justify-center gap-2 rounded-xl font-semibold tracking-tight transition active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none select-none";
const btnVariants: Record<BtnVariant, string> = {
  primary: "bg-accent text-accent-ink shadow-[0_8px_24px_-10px_rgba(239,35,60,0.7)]",
  secondary: "bg-transparent text-ink border border-line hover:bg-surface",
  ghost: "text-ink hover:bg-surface-2",
  danger: "bg-transparent text-danger border border-danger/40",
};
const btnSizes = { md: "min-h-12 px-4 text-base", lg: "min-h-14 px-5 text-lg", sm: "min-h-11 px-3 text-sm" };

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: keyof typeof btnSizes }) {
  return <button type="button" className={cx(btnBase, btnVariants[variant], btnSizes[size], className)} {...props} />;
}

export function LinkButton({ href, variant = "secondary", size = "md", className, children }: { href: string; variant?: BtnVariant; size?: keyof typeof btnSizes; className?: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={cx(btnBase, btnVariants[variant], btnSizes[size], className)}>
      {children}
    </Link>
  );
}

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx("rounded-2xl border border-line bg-surface p-4", className)} {...rest}>
      {children}
    </div>
  );
}

export function PageHeader({ title, subtitle, action, back, children }: { title: string; subtitle?: React.ReactNode; action?: React.ReactNode; back?: string; /** Stays in view with the header, e.g. a search field. */ children?: React.ReactNode }) {
  // Other languages run longer than English: give the title the logo's space next to buttons, and long titles two lines.
  const translated = language() !== "en";
  return (
    <header className="pt-safe sticky top-0 z-20 -mx-4 mb-5 bg-bg px-4">
      <ClientStrip />
      <div className="flex min-h-16 items-center gap-2 pb-2 pt-3">
        {back && (
          <Link href={back} aria-label={tr`Back`} className="-ml-2 grid size-11 place-items-center rounded-full text-2xl text-muted hover:bg-surface-2">
            ‹
          </Link>
        )}
        <div className="min-w-0 flex-1">
          <h1 className={cx("font-bold leading-tight tracking-[-0.02em]", translated && title.length > 14 ? "line-clamp-2 text-[20px]" : "truncate text-[28px]")}>{title}</h1>
          {subtitle && <div className="truncate text-[13px] text-muted">{subtitle}</div>}
        </div>
        {action}
        {!back && !(translated && action) && <Logo className="ml-1" />}
      </div>
      {children}
    </header>
  );
}

/** Trainer mode: whose data this screen shows, with a way back to the client list. */
function ClientStrip() {
  const { profile } = useAuth();
  const client = useActiveClient();
  const path = usePathname();
  const scoped = ["/plan", "/exercises", "/progress", "/history"].some((p) => path === p || path.startsWith(`${p}/`));
  if (!profile?.is_trainer || !profile?.trainer_mode || !client || !scoped) return null;
  return (
    <Link href={`/clients/view?id=${client.id}`} className="-mx-4 flex items-center gap-2 border-b border-accent/30 bg-accent/10 px-4 py-2 text-[13px]">
      <span className="label !text-accent">{tr`Client`}</span>
      <span className="min-w-0 flex-1 truncate font-semibold text-ink">{client.username}</span>
      <span className="text-muted">{tr`Switch ›`}</span>
    </Link>
  );
}

export function Logo({ className, size = "sm", align = "end" }: { className?: string; size?: "sm" | "lg"; align?: "start" | "end" }) {
  const lg = size === "lg";
  const { user, profile } = useAuth();
  const login = displayLogin(user?.email).toLowerCase();
  const byline = login === "scar" ? "by martyn & scar" : "by martyn";
  const word = (login === "martyn" || login === "demo") && profile?.logo_load ? "LOAD" : "SCARSPLIT";
  return (
    <div aria-label={`${word} ${byline}`} role="img" className={cx("app-logo flex shrink-0 select-none flex-col leading-none", align === "start" ? "items-start" : "items-end", className)}>
      <span
        aria-hidden
        className={cx(
          "bg-gradient-to-br from-[#ff6b5e] via-[#ef233c] to-[#a4161a] bg-clip-text font-black italic tracking-tighter text-transparent pr-[0.12em] -mr-[0.12em]",
          lg ? "text-5xl" : "text-xl",
        )}
      >
        {word === "LOAD" ? "LOAD" : <BrandWord />}
      </span>
      <span aria-hidden className={cx("font-medium lowercase tracking-[0.08em] text-dim", lg ? "mt-1 text-xs" : "mt-0.5 text-[8px]")}>
        {byline}
      </span>
    </div>
  );
}

/** SCARSPLIT normally; LOAD when the app is opened from the LOAD link (html[data-brand=load], set before paint in layout.tsx). */
export function BrandWord() {
  return (
    <>
      <span className="brand-scar">SCARSPLIT</span>
      <span className="brand-load">LOAD</span>
    </>
  );
}

export function Spinner({ label = tr`Loading` }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-12 text-muted">
      <span className="size-5 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
      <span>{label}…</span>
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-line px-6 py-10 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {body && <div className="max-w-sm text-sm text-muted">{body}</div>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = (error as { message?: string })?.message ?? String(error);
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-danger/30 bg-danger/10 px-6 py-8 text-center">
      <p className="font-semibold text-danger">{tr`Something went wrong`}</p>
      <p className="text-sm text-muted">{trText(msg)}</p>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          {tr`Try again`}
        </Button>
      )}
    </div>
  );
}

export function StaleBanner({ show }: { show: boolean }) {
  if (!show) return null;
  return <div className="mb-3 rounded-2xl bg-warn/15 px-4 py-2 text-sm text-warn">{tr`Offline: showing your last saved copy.`}</div>;
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export const inputCls = "min-h-12 w-full rounded-xl border border-line bg-surface-2 px-4 text-base text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none";

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-xl bg-surface-2 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx("min-h-11 flex-1 rounded-xl px-2 text-sm font-semibold transition", value === o.value ? "bg-surface text-ink shadow" : "text-muted")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Track the *visual* viewport (the part not covered by the on-screen keyboard).
 * iOS Safari doesn't resize fixed elements when the keyboard opens, so sheets size themselves to this.
 */
function useVisualViewport(active: boolean) {
  const [vv, setVv] = useState<{ height: number; top: number; keyboard: boolean } | null>(null);
  useEffect(() => {
    if (!active || typeof window === "undefined" || !window.visualViewport) return;
    const v = window.visualViewport;
    const update = () => setVv({ height: v.height, top: v.offsetTop, keyboard: v.height < window.innerHeight * 0.85 });
    update();
    v.addEventListener("resize", update);
    v.addEventListener("scroll", update);
    return () => {
      v.removeEventListener("resize", update);
      v.removeEventListener("scroll", update);
    };
  }, [active]);
  return vv;
}

/** Bottom sheet dialog: thumb-friendly, closes on backdrop or Escape, stays above the keyboard. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const vv = useVisualViewport(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  // Overlay covers exactly the visible area; with the keyboard up the sheet fills it so results stay visible.
  const overlayStyle: React.CSSProperties = vv ? { top: vv.top, height: vv.height, bottom: "auto" } : {};
  const sheetStyle: React.CSSProperties = vv ? (vv.keyboard ? { height: vv.height - 8, maxHeight: vv.height - 8 } : { maxHeight: vv.height * 0.88 }) : {};
  return (
    <div className="fixed inset-x-0 top-0 bottom-0 z-50 flex items-end justify-center" style={overlayStyle}>
      <button aria-label={tr`Close`} className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={sheetStyle}
        className={cx("relative max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl border border-line bg-surface p-4 focus:outline-none", !vv?.keyboard && "pb-safe")}
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line" aria-hidden />
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-xl font-bold">{title}</h2>
          <button onClick={onClose} className="grid size-11 place-items-center rounded-full text-xl text-muted hover:bg-surface-2" aria-label={tr`Close`}>
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Two-step inline confirm for destructive actions (no browser dialogs). */
export function ConfirmButton({ label, confirmLabel = tr`Tap again to confirm`, onConfirm, className, size = "md" }: { label: string; confirmLabel?: string; onConfirm: () => void; className?: string; size?: "sm" | "md" | "lg" }) {
  const [armed, setArmed] = useStateTimeout();
  return (
    <Button variant="danger" size={size} className={className} onClick={() => (armed ? (setArmed(false), onConfirm()) : setArmed(true))}>
      {armed ? confirmLabel : label}
    </Button>
  );
}

function useStateTimeout(): [boolean, (v: boolean) => void] {
  const [v, setV] = useState(false);
  useEffect(() => {
    if (!v) return;
    const t = setTimeout(() => setV(false), 4000);
    return () => clearTimeout(t);
  }, [v]);
  return [v, setV];
}

/** Small red "New PR" pill (History, workout details, friends' workouts). */
export function PrBadge({ count, className }: { count?: number; className?: string }) {
  return (
    <span className={cx("inline-flex shrink-0 items-center rounded-md bg-accent/15 px-1.5 py-0.5 text-[10.5px] font-bold uppercase leading-none tracking-[0.08em] text-accent", className)}>
      {count && count > 1 ? tr`${count} new PRs` : tr`New PR`}
    </span>
  );
}
