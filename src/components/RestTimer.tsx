"use client";
import { useEffect, useState } from "react";
import { Button } from "./ui";

/** Rest timer bar. Stores an absolute end time so it survives re-renders and backgrounding. */
export function RestTimer({ endsAt, total, onAdjust, onSkip }: { endsAt: number; total: number; onAdjust: (deltaSec: number) => void; onSkip: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const done = left === 0;
  useEffect(() => {
    if (done && "vibrate" in navigator) navigator.vibrate?.([200, 100, 200]);
  }, [done]);
  const pct = total > 0 ? Math.min(100, ((total - left) / total) * 100) : 100;
  const mm = Math.floor(left / 60);
  const ss = String(left % 60).padStart(2, "0");
  return (
    <div className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur" role="timer" aria-live="off">
      <div className="h-1 bg-line">
        <div className="h-1 bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </div>
      <div className="mx-auto flex max-w-2xl items-center gap-2 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{done ? "Rest done" : "Rest"}</p>
          <p className={`num text-3xl font-bold ${done ? "text-accent" : ""}`}>
            {mm}:{ss}
          </p>
        </div>
        <Button size="sm" onClick={() => onAdjust(-15)} aria-label="Subtract 15 seconds">
          −15
        </Button>
        <Button size="sm" onClick={() => onAdjust(15)} aria-label="Add 15 seconds">
          +15
        </Button>
        <Button size="sm" variant={done ? "primary" : "secondary"} onClick={onSkip}>
          {done ? "Close" : "Skip"}
        </Button>
      </div>
    </div>
  );
}
