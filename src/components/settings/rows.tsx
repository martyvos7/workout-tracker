"use client";
/** Building blocks of the Settings screen: every setting is one row, with its name on the left and its control on the right. */
import Link from "next/link";
import { useState } from "react";
import { IconCheck, IconChevronRight } from "@/components/LineIcons";
import { Stepper } from "@/components/Stepper";
import { cx, Sheet } from "@/components/ui";

const rowCls = "flex min-h-14 w-full items-center justify-between gap-4 py-2.5 text-left";

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="label border-b border-line pb-2">{title}</h2>
      <div className="divide-y divide-line border-b border-line">{children}</div>
    </section>
  );
}

function RowText({ label, hint }: { label: string; hint?: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-[15px] font-medium text-ink">{label}</span>
      {hint && <span className="mt-0.5 block text-[13px] leading-snug text-muted">{hint}</span>}
    </span>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className={rowCls}>
      <RowText label={label} hint={hint} />
      {children}
    </div>
  );
}

export function LinkRow({ href, label, hint }: { href: string; label: string; hint?: string }) {
  return (
    <Link href={href} className={cx(rowCls, "active:opacity-70")}>
      <RowText label={label} hint={hint} />
      <IconChevronRight className="!size-4 text-dim" />
    </Link>
  );
}

export function SwitchRow({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className={rowCls}>
      <RowText label={label} hint={hint} />
      <span aria-hidden className={cx("h-[30px] w-[50px] shrink-0 rounded-full p-[3px] transition-colors", on ? "bg-accent" : "bg-line")}>
        <span className={cx("block size-6 rounded-full bg-white shadow transition-transform", on && "translate-x-5")} />
      </span>
    </button>
  );
}

export function NumberRow({ label, hint, decimals = 0, ...stepper }: { label: string; hint?: string; value: number; step: number; min: number; max: number; decimals?: number; onChange: (v: number) => void }) {
  return (
    <Row label={label} hint={hint}>
      <div className="w-36 shrink-0 [&_button]:w-10">
        <Stepper variant="cell" label={label} decimals={decimals} {...stepper} />
      </div>
    </Row>
  );
}

/** Shows the current value; tapping opens a sheet to change it. */
export function PickerRow({ label, hint, value, open, onOpenChange, children }: { label: string; hint?: string; value: string; open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) {
  return (
    <div>
      <button type="button" aria-haspopup="dialog" onClick={() => onOpenChange(true)} className={cx(rowCls, "active:opacity-70")}>
        <RowText label={label} hint={hint} />
        <span className="flex shrink-0 items-center gap-1.5 text-[15px] text-muted">
          {value}
          <IconChevronRight className="!size-4 text-dim" />
        </span>
      </button>
      <Sheet open={open} onClose={() => onOpenChange(false)} title={label}>
        {children}
      </Sheet>
    </div>
  );
}

/** A PickerRow with a short list of options; picking one closes the sheet. */
export function ChoiceRow<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
  note,
}: {
  label: string;
  hint?: string;
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
  note?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <PickerRow label={label} hint={hint} value={options.find((o) => o.value === value)?.label ?? ""} open={open} onOpenChange={setOpen}>
      <div role="radiogroup" aria-label={label} className="divide-y divide-line">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            onClick={() => {
              setOpen(false);
              if (o.value !== value) onChange(o.value);
            }}
            className={cx(rowCls, "active:opacity-70")}
          >
            <RowText label={o.label} hint={o.hint} />
            <IconCheck className={o.value === value ? "text-accent" : "invisible"} />
          </button>
        ))}
      </div>
      {note && <p className="pt-3 text-[13px] leading-relaxed text-muted">{note}</p>}
    </PickerRow>
  );
}
