"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { Exercise } from "@/lib/types";
import { inputCls } from "./ui";

export function ExercisePicker({ exercises, onPick, excludeIds = [] }: { exercises: Exercise[]; onPick: (e: Exercise) => void; excludeIds?: string[] }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return exercises
      .filter((e) => !e.archived_at)
      .filter((e) => !needle || e.name.toLowerCase().includes(needle) || e.muscle_groups.some((m) => m.includes(needle)) || e.equipment.includes(needle))
      .sort((a, b) => Number(b.is_custom) - Number(a.is_custom) || a.name.localeCompare(b.name));
  }, [q, exercises]);
  return (
    <div className="flex flex-col gap-3">
      <input className={inputCls} placeholder="Search exercises or muscles" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exercises" autoFocus />
      <ul className="flex flex-col gap-1.5">
        {list.map((e) => (
          <li key={e.id}>
            <button onClick={() => onPick(e)} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl bg-surface-2 px-4 py-2 text-left">
              <span className="min-w-0">
                <span className="block truncate font-semibold">
                  {e.name}
                  {excludeIds.includes(e.id) && <span className="ml-2 text-xs font-normal text-muted">(already added)</span>}
                </span>
                <span className="block truncate text-xs text-muted">
                  {e.muscle_groups.join(", ")} · {e.equipment}
                  {e.is_custom ? " · custom" : ""}
                </span>
              </span>
              <span className="text-xl text-accent">+</span>
            </button>
          </li>
        ))}
        {list.length === 0 && <li className="py-6 text-center text-sm text-muted">No matches.</li>}
      </ul>
      <Link href="/exercises/edit" className="py-2 text-center text-sm font-semibold text-accent">
        Create a custom exercise
      </Link>
    </div>
  );
}
