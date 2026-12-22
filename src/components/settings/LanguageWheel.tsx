"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { Button, cx } from "@/components/ui";
import { language, type Language, LANGUAGES, tr } from "@/lib/i18n";

const ITEM = 48;
/** Rows shown above and below the picked one. */
const AROUND = 2;

/** One list you slide through: the language in the middle is the picked one. Changing it reloads the app, so it waits for Done. */
export function LanguageWheel({ busy, error, onPick }: { busy: boolean; error: string | null; onPick: (l: Language) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(() => LANGUAGES.findIndex((l) => l.value === language()));
  const start = useRef(at);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = start.current * ITEM;
  }, []);

  const go = (i: number) => list.current?.scrollTo({ top: Math.min(LANGUAGES.length - 1, Math.max(0, i)) * ITEM, behavior: "smooth" });

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <div aria-hidden className="absolute inset-x-0 rounded-xl border border-line bg-surface-2" style={{ top: AROUND * ITEM, height: ITEM }} />
        <div
          ref={list}
          role="listbox"
          aria-label={tr`Language`}
          aria-activedescendant={`language-${LANGUAGES[at].value}`}
          tabIndex={0}
          onScroll={(e) => setAt(Math.min(LANGUAGES.length - 1, Math.max(0, Math.round(e.currentTarget.scrollTop / ITEM))))}
          onKeyDown={(e) => {
            const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: LANGUAGES.length - 1 }[e.key];
            if (to === undefined) return;
            e.preventDefault();
            go(to);
          }}
          className={cx(
            "relative snap-y snap-mandatory overflow-y-auto overscroll-contain rounded-xl [mask-image:linear-gradient(transparent,black_40%,black_60%,transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            busy && "pointer-events-none opacity-50",
          )}
          style={{ height: (AROUND * 2 + 1) * ITEM, paddingBlock: AROUND * ITEM }}
        >
          {LANGUAGES.map((l, i) => (
            <div
              key={l.value}
              id={`language-${l.value}`}
              role="option"
              aria-selected={i === at}
              lang={l.value}
              onClick={() => go(i)}
              className={cx("flex cursor-pointer snap-center items-center justify-center text-lg transition-colors", i === at ? "font-bold text-ink" : "font-medium text-muted")}
              style={{ height: ITEM }}
            >
              {l.label}
            </div>
          ))}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button variant="primary" disabled={busy} onClick={() => onPick(LANGUAGES[at].value)}>
        {busy ? tr`Saving…` : tr`Done`}
      </Button>
      <p className="text-[13px] leading-relaxed text-muted">{tr`Names you typed yourself, like your workouts and notes, stay as you wrote them.`}</p>
    </div>
  );
}
