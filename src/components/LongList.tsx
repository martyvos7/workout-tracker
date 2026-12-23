"use client";
import { useEffect, useRef } from "react";
import { cx, inputCls } from "@/components/ui";

/** Goes after the last row while there are more to draw: draws them as the end comes near. */
export function MoreRows({ shown, total, more }: { shown: number; total: number; more: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!end.current || shown >= total) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && more(), { rootMargin: "800px" });
    io.observe(end.current);
    return () => io.disconnect();
  }, [shown, total, more]);
  return shown < total ? <div ref={end} className="h-px" /> : null;
}

export function SearchInput({ value, onChange, label, className }: { value: string; onChange: (v: string) => void; label: string; className?: string }) {
  return (
    <input
      type="search"
      className={cx(inputCls, className)}
      placeholder={label}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
    />
  );
}
