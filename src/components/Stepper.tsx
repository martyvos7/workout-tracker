"use client";
import { tr } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { cx } from "./ui";

/**
 * Big thumb-friendly number control: [-] value [+].
 * The value is a text field with a numeric keyboard; commits on blur/enter.
 */
export function Stepper({
  value,
  onChange,
  step,
  min = 0,
  max = 9999,
  decimals = 2,
  label,
  suffix,
  disabled,
  done,
  variant = "default",
  active,
}: {
  value: number;
  onChange: (v: number) => void;
  step: number;
  min?: number;
  max?: number;
  decimals?: number;
  label: string;
  suffix?: string;
  disabled?: boolean;
  done?: boolean;
  /** "cell": compact table cell for the workout set table (big number, small -/+). */
  variant?: "default" | "cell";
  /** Highlights the control as the current input (red outline). */
  active?: boolean;
}) {
  const fmt = (v: number) => {
    const r = Math.round(v * 10 ** decimals) / 10 ** decimals;
    return String(r);
  };
  const [text, setText] = useState(fmt(value));
  const [focused, setFocused] = useState(false);
  const atFocus = useRef("");
  useEffect(() => {
    if (!focused) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focused]);

  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const commit = (raw: string) => {
    const n = Number(raw.replace(",", "."));
    if (raw.trim() === "" || Number.isNaN(n)) {
      setText(fmt(value));
      return;
    }
    const v = clamp(n);
    setText(fmt(v));
    if (v !== value) onChange(v);
  };
  const bump = (dir: 1 | -1) => {
    const v = clamp(Math.round((value + dir * step) * 1000) / 1000);
    onChange(v);
  };

  const input = (
    <input
      aria-label={label}
      inputMode={decimals > 0 ? "decimal" : "numeric"}
      enterKeyHint="done"
      disabled={disabled}
      value={text}
      onFocus={(e) => {
        setFocused(true);
        atFocus.current = text;
        e.currentTarget.select();
      }}
      onBlur={(e) => {
        setFocused(false);
        // Nothing typed: keep the value, which someone else (trainer or client) may have changed meanwhile.
        if (e.currentTarget.value !== atFocus.current) commit(e.currentTarget.value);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
      onChange={(e) => setText(e.target.value)}
      className={cx(
        "num w-full min-w-0 bg-transparent text-center font-bold leading-tight tracking-[-0.02em] text-ink focus:outline-none",
        variant === "cell" ? (text.length > 4 ? "text-base" : "text-[19px]") : text.length > 4 ? "text-xl" : "text-2xl",
      )}
    />
  );
  const btn = "shrink-0 font-medium text-dim transition active:text-ink active:bg-line disabled:opacity-30";

  if (variant === "cell") {
    return (
      <div
        className={cx(
          "flex h-12 items-stretch overflow-hidden rounded-[10px] border transition-colors focus-within:border-accent focus-within:shadow-[0_0_0_3px_rgba(239,35,60,0.18)]",
          done ? "border-transparent bg-transparent" : active ? "border-accent bg-accent/[0.06] shadow-[0_0_0_3px_rgba(239,35,60,0.18)]" : "border-line bg-surface-2",
        )}
      >
        <button type="button" aria-label={tr`Decrease ${label}`} disabled={disabled} onClick={() => bump(-1)} className={cx(btn, "w-7 text-lg", done && "opacity-40")}>
          −
        </button>
        <label className="flex min-w-0 flex-1 items-center justify-center">
          <span className="sr-only">{label}</span>
          {input}
        </label>
        <button type="button" aria-label={tr`Increase ${label}`} disabled={disabled} onClick={() => bump(1)} className={cx(btn, "w-7 text-lg", done && "opacity-40")}>
          +
        </button>
      </div>
    );
  }

  return (
    <div
      className={cx(
        "flex min-h-14 items-stretch overflow-hidden rounded-xl border transition-colors focus-within:border-accent",
        done ? "border-accent/40 bg-accent/10" : active ? "border-accent" : "border-line bg-surface-2",
      )}
    >
      <button type="button" aria-label={tr`Decrease ${label}`} disabled={disabled} onClick={() => bump(-1)} className={cx(btn, "w-11 text-2xl")}>
        −
      </button>
      <label className="flex min-w-0 flex-1 flex-col items-center justify-center py-1">
        <span className="sr-only">{label}</span>
        {input}
        {suffix && <span className="label text-[10px]">{suffix}</span>}
      </label>
      <button type="button" aria-label={tr`Increase ${label}`} disabled={disabled} onClick={() => bump(1)} className={cx(btn, "w-11 text-2xl")}>
        +
      </button>
    </div>
  );
}
