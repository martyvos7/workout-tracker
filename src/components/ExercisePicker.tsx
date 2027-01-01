"use client";
import { tr, trText, trExercise } from "@/lib/i18n";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { searchExercises, similarExercises } from "@/lib/search";
import type { Exercise } from "@/lib/types";
import { IconSwap } from "./LineIcons";
import { inputCls } from "./ui";

export function ExercisePicker({ exercises, onPick, excludeIds = [], like }: { exercises: Exercise[]; onPick: (e: Exercise) => void; excludeIds?: string[]; /** Picking a replacement for this one: exercises for the same muscles come first. */ like?: Exercise }) {
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const list = useMemo(() => {
    const base = exercises.filter((e) => !e.archived_at).sort((a, b) => Number(b.is_custom) - Number(a.is_custom) || a.name.localeCompare(b.name));
    return searchExercises(base, q);
  }, [q, exercises]);
  const similar = useMemo(() => (like && !q.trim() ? similarExercises(list, like) : []), [list, like, q]);
  const rest = similar.length ? list.filter((e) => !similar.includes(e)) : list;
  const row = (e: Exercise) => (
    <li key={e.id}>
      <button onClick={() => onPick(e)} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl bg-surface-2 px-4 py-2 text-left">
        <span className="min-w-0">
          <span className="block truncate font-semibold">
            {trExercise(e.name)}
            {excludeIds.includes(e.id) && <span className="ml-2 text-xs font-normal text-muted">{tr`(already added)`}</span>}
          </span>
          <span className="block truncate text-xs text-muted">
            {e.muscle_groups.map(trText).join(", ")} · {trText(e.equipment)}
            {e.is_custom ? tr` · custom` : ""}
          </span>
        </span>
        {like ? <IconSwap className="size-[18px] shrink-0 text-accent" /> : <span className="text-xl text-accent">+</span>}
      </button>
    </li>
  );
  return (
    <div ref={box} className="flex flex-col gap-3">
      {/* Search stays pinned at the top of the sheet so results show right under it while typing. */}
      <div className="sticky -top-4 z-10 -mx-4 bg-surface px-4 pb-2 pt-1">
        <input
          className={inputCls}
          placeholder={tr`Search exercises or muscles`}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            // Jump back to the top of the results as you type.
            box.current?.closest('[role="dialog"]')?.scrollTo({ top: 0 });
          }}
          aria-label={tr`Search exercises`}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </div>
      {similar.length > 0 && (
        <section>
          <h3 className="label mb-2">{tr`Same muscles`}</h3>
          <ul className="flex flex-col gap-1.5">{similar.map(row)}</ul>
          {rest.length > 0 && <h3 className="label mt-5">{tr`Other exercises`}</h3>}
        </section>
      )}
      <ul className="flex flex-col gap-1.5">
        {rest.map(row)}
        {list.length === 0 && <li className="py-6 text-center text-sm text-muted">{tr`No matches.`}</li>}
      </ul>
      <Link href="/exercises/edit" className="py-2 text-center text-sm font-semibold text-accent">
        {tr`Create a custom exercise`}
      </Link>
    </div>
  );
}
