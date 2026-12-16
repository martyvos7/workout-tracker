"use client";
import { useEffect, useState } from "react";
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
}) {
  const fmt = (v: number) => {
    const r = Math.round(v * 10 ** decimals) / 10 ** decimals;
    return String(r);
  };
  const [text, setText] = useState(fmt(value));
  const [focused, setFocused] = useState(false);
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

  return (
    <div className={cx("flex items-stretch overflow-hidden rounded-2xl border", done ? "border-accent/40 bg-accent/10" : "border-line bg-surface-2")}>
      <button type="button" aria-label={`Decrease ${label}`} disabled={disabled} onClick={() => bump(-1)} className="w-10 shrink-0 text-2xl font-semibold text-muted active:bg-line/50 disabled:opacity-30">
        −
      </button>
      <label className="flex min-w-0 flex-1 flex-col items-center justify-center py-1">
        <span className="sr-only">{label}</span>
        <input
          aria-label={label}
          inputMode={decimals > 0 ? "decimal" : "numeric"}
          enterKeyHint="done"
          disabled={disabled}
          value={text}
          onFocus={(e) => {
            setFocused(true);
            e.currentTarget.select();
          }}
          onBlur={(e) => {
            setFocused(false);
            commit(e.currentTarget.value);
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
          onChange={(e) => setText(e.target.value)}
          className={cx("num w-full min-w-0 bg-transparent text-center font-bold leading-tight text-ink focus:outline-none", text.length > 4 ? "text-xl" : "text-2xl")}
        />
        {suffix && <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">{suffix}</span>}
      </label>
      <button type="button" aria-label={`Increase ${label}`} disabled={disabled} onClick={() => bump(1)} className="w-10 shrink-0 text-2xl font-semibold text-muted active:bg-line/50 disabled:opacity-30">
        +
      </button>
    </div>
  );
}
