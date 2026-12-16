"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ExercisePicker } from "@/components/ExercisePicker";
import { RestTimer } from "@/components/RestTimer";
import { Stepper } from "@/components/Stepper";
import { SyncBadge } from "@/components/SyncBadge";
import { Button, Card, ConfirmButton, cx, EmptyState, ErrorState, LinkButton, Sheet, Spinner, inputCls } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { fetchExerciseSets, getExercises } from "@/lib/data";
import { durationMin, fmtDate, relativeDays } from "@/lib/dates";
import { detectPRs, type PR } from "@/lib/records";
import { workingSets } from "@/lib/recommend";
import type { Exercise, SetRow, SetType, Units } from "@/lib/types";
import { displayStep, fmtNumber, fmtSet, fmtWeight, fromDisplay, toDisplay, fmtVolume } from "@/lib/units";
import { uid } from "@/lib/uid";
import {
  buildItem,
  deleteSetRemote,
  discardSession,
  finishSession,
  historyFor,
  openSession,
  persistItem,
  persistSet,
  saveLocal,
  type LocalItem,
  type LocalSession,
} from "@/lib/workout";

export default function WorkoutPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Workout />
    </Suspense>
  );
}

const SET_TYPES: { value: SetType; short: string; label: string }[] = [
  { value: "working", short: "", label: "Working" },
  { value: "warmup", short: "W", label: "Warm-up" },
  { value: "drop", short: "D", label: "Drop set" },
  { value: "partial", short: "P", label: "Partial" },
  { value: "failure", short: "F", label: "To failure" },
];

function Workout() {
  const params = useSearchParams();
  const id = params.get("id");
  const { user, profile } = useAuth();
  const router = useRouter();
  const [s, setS] = useState<LocalSession | null>(null);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [rest, setRest] = useState<{ endsAt: number; total: number } | null>(null);
  const [sheet, setSheet] = useState<null | "add" | "finish" | "menu" | "notes">(null);
  const [summary, setSummary] = useState<null | { prs: Record<string, PR[]> }>(null);
  const lastTap = useRef<Record<string, number>>({});
  const units: Units = profile?.preferred_units ?? "kg";

  // Latest state, updated synchronously so persistence never races React's render cycle.
  const sRef = useRef<LocalSession | null>(null);
  useEffect(() => {
    sRef.current = s;
  }, [s]);


  useEffect(() => {
    if (!user || !id) return;
    let alive = true;
    (async () => {
      try {
        const ex = await getExercises();
        if (!alive) return;
        setExercises(ex.data);
        const local = await openSession(user.id, id, ex.data);
        if (!alive) return;
        sRef.current = local;
        setS(local);
      } catch (e) {
        if (alive) setError(e);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [user, id]);

  /** Apply a mutation to a fresh copy of the latest state, re-render, and return it for persistence. */
  const mutate = useCallback((fn: (draft: LocalSession) => void): LocalSession | null => {
    const prev = sRef.current;
    if (!prev) return null;
    const draft: LocalSession = structuredClone(prev);
    fn(draft);
    sRef.current = draft;
    setS(draft);
    return draft;
  }, []);

  if (!id) return <EmptyState title="No workout selected" action={<LinkButton href="/">Back to Today</LinkButton>} />;
  if (loading) return <Spinner label="Opening workout" />;
  if (error) return <ErrorState error={error} onRetry={() => location.reload()} />;
  if (!s || !user || !profile) return <EmptyState title="Workout not found" body="It may have been deleted, or it hasn't synced from another device yet." action={<LinkButton href="/">Back to Today</LinkButton>} />;

  const readOnly = s.session.status !== "in_progress";
  const idx = Math.min(s.currentIndex, Math.max(0, s.items.length - 1));
  const item = s.items[idx];

  const commitSet = (itemId: string, setId: string, patch: Partial<SetRow>, opts?: { startRest?: boolean }) => {
    const next = mutate((d) => {
      const it = d.items.find((i) => i.se.id === itemId);
      const st = it?.sets.find((x) => x.id === setId);
      if (!it || !st) return;
      // Typing a weight into a set carries it forward to later, untouched sets that had the same weight.
      if (patch.weight_kg !== undefined && !st.is_completed) {
        const before = st.weight_kg;
        const i = it.sets.indexOf(st);
        for (const later of it.sets.slice(i + 1)) if (!later.is_completed && !later.completed_at && later.weight_kg === before) later.weight_kg = patch.weight_kg;
      }
      Object.assign(st, patch);
      if (patch.is_completed && it.se.status === "pending") it.se.status = "pending";
    });
    // Persist after state settles.
    queueMicrotask(async () => {
      const cur = next ?? sRef.current;
      if (!cur) return;
      const it = cur.items.find((i) => i.se.id === itemId);
      const st = it?.sets.find((x) => x.id === setId);
      if (!st) return;
      // Only rows that have ever been completed are written to the server.
      if (st.is_completed || st.completed_at) await persistSet(user.id, cur, st);
      else await saveLocal(user.id, cur);
    });
    if (opts?.startRest) {
      const it = s.items.find((i) => i.se.id === itemId);
      const secs = it?.se.rest_seconds ?? profile.default_rest_seconds;
      if (secs > 0) setRest({ endsAt: Date.now() + secs * 1000, total: secs });
    }
  };

  const toggleComplete = (it: LocalItem, st: SetRow) => {
    const now = Date.now();
    if (now - (lastTap.current[st.id] ?? 0) < 700) return; // guard against accidental double taps
    lastTap.current[st.id] = now;
    if (st.is_completed) {
      commitSet(it.se.id, st.id, { is_completed: false });
      return;
    }
    if (st.reps <= 0) return;
    commitSet(it.se.id, st.id, { is_completed: true, completed_at: new Date().toISOString() }, { startRest: true });
  };

  const updateItem = (itemId: string, patch: Partial<LocalItem["se"]>) => {
    const next = mutate((d) => {
      const it = d.items.find((i) => i.se.id === itemId);
      if (it) Object.assign(it.se, patch);
    });
    queueMicrotask(() => {
      const cur = next ?? sRef.current;
      const it = cur?.items.find((i) => i.se.id === itemId);
      if (cur && it) void persistItem(user.id, cur, it.se);
    });
  };

  const addSet = (it: LocalItem) => {
    const lastSet = it.sets[it.sets.length - 1];
    const ns: SetRow = {
      id: uid(),
      session_exercise_id: it.se.id,
      user_id: user.id,
      set_number: (lastSet?.set_number ?? 0) + 1,
      weight_kg: lastSet?.weight_kg ?? 0,
      reps: lastSet?.reps ?? it.se.min_reps,
      set_type: "working",
      is_completed: false,
      completed_at: null,
      notes: null,
    };
    const next = mutate((d) => {
      d.items.find((i) => i.se.id === it.se.id)?.sets.push(ns);
    });
    queueMicrotask(() => next && void saveLocal(user.id, next));
  };

  const removeSet = (it: LocalItem, st: SetRow) => {
    const wasSaved = Boolean(st.completed_at);
    const next = mutate((d) => {
      const di = d.items.find((i) => i.se.id === it.se.id);
      if (!di) return;
      di.sets = di.sets.filter((x) => x.id !== st.id);
    });
    queueMicrotask(() => next && void deleteSetRemote(user.id, next, st, wasSaved));
  };

  const goTo = (i: number) => {
    const next = mutate((d) => {
      d.currentIndex = Math.max(0, Math.min(d.items.length - 1, i));
    });
    queueMicrotask(() => next && void saveLocal(user.id, next));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const move = (dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= s.items.length) return;
    const next = mutate((d) => {
      [d.items[idx], d.items[j]] = [d.items[j], d.items[idx]];
      d.items.forEach((x, k) => (x.se.sort_order = k));
      d.currentIndex = j;
    });
    queueMicrotask(async () => {
      if (!next) return;
      await saveLocal(user.id, next);
      for (const x of [next.items[idx], next.items[j]]) await persistItem(user.id, next, x.se);
    });
  };

  const addExercise = async (ex: Exercise) => {
    setSheet(null);
    const hist = await historyFor(user.id, [ex.id], s.session.id);
    const it = buildItem({ sessionId: s.session.id, userId: user.id, exercise: ex, planned: null, profile, history: hist[ex.id] ?? [], sortOrder: s.items.length });
    const next = mutate((d) => {
      d.items.push(it);
      d.currentIndex = d.items.length - 1;
    });
    if (next) await persistItem(user.id, next, it.se);
  };

  const removeExercise = () => {
    if (!item || item.sets.some((x) => x.completed_at)) return;
    const removed = item;
    const next = mutate((d) => {
      d.items = d.items.filter((x) => x.se.id !== removed.se.id);
      d.items.forEach((x, k) => (x.se.sort_order = k));
      d.currentIndex = Math.max(0, Math.min(d.currentIndex, d.items.length - 1));
    });
    setSheet(null);
    queueMicrotask(async () => {
      if (!next) return;
      await saveLocal(user.id, next);
      // Mark as skipped server-side rather than deleting: keeps the recommendation snapshot auditable.
      await persistItem(user.id, next, { ...removed.se, status: "skipped" });
    });
  };

  const doFinish = async () => {
    const cur = sRef.current;
    if (!cur) return;
    // Records vs all prior history (online), or the cached recent history (offline).
    const prs: Record<string, PR[]> = {};
    for (const it of cur.items) {
      const today = workingSets(it.sets);
      if (!today.length) continue;
      let prior = it.history.flatMap((h) => workingSets(h.sets));
      try {
        const all = await fetchExerciseSets(it.exercise.id);
        prior = all.filter((r) => r.session_id !== cur.session.id).flatMap((r) => workingSets(r.sets));
      } catch {}
      const found = detectPRs(today, prior);
      if (found.length) prs[it.se.id] = found;
    }
    const next = structuredClone(cur);
    await finishSession(user.id, next);
    sRef.current = next;
    setS(next);
    setSheet(null);
    setRest(null);
    setSummary({ prs });
  };

  // ---------------------------------------------------------------------------
  // Summary view (after finishing, or opening a completed session)
  // ---------------------------------------------------------------------------
  if (summary || readOnly) {
    return <Summary s={s} units={units} prs={summary?.prs ?? {}} onDone={() => router.push("/")} />;
  }

  const doneSets = s.items.reduce((a, it) => a + it.sets.filter((x) => x.is_completed).length, 0);

  return (
    <div className={rest ? "pb-28" : ""}>
      {/* Header */}
      <header className="pt-safe sticky top-0 z-30 -mx-4 border-b border-line/60 bg-bg/95 px-4 backdrop-blur">
        <div className="flex min-h-16 items-center gap-2">
          <Link href="/" aria-label="Back to Today (workout stays open)" className="-ml-2 grid size-11 place-items-center rounded-full text-2xl text-muted">
            ‹
          </Link>
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-bold">{s.session.name}</p>
            <p className="flex items-center gap-2 text-xs text-muted">
              <span>
                {durationMin(s.session.started_at, null)} min · {doneSets} sets
              </span>
              <SyncBadge inline />
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setSheet("finish")}>
            Finish
          </Button>
        </div>
        {/* Exercise jump strip */}
        {s.items.length > 0 && (
          <nav aria-label="Exercises" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-3">
            {s.items.map((it, i) => {
              const done = it.sets.filter((x) => x.is_completed).length;
              return (
                <button
                  key={it.se.id}
                  onClick={() => goTo(i)}
                  aria-current={i === idx ? "step" : undefined}
                  className={cx(
                    "min-h-11 shrink-0 rounded-full border px-3 text-sm font-semibold",
                    i === idx ? "border-accent bg-accent/15 text-ink" : "border-line text-muted",
                    it.se.status === "skipped" && "line-through opacity-60",
                  )}
                >
                  {i + 1}. {it.exercise.name.length > 18 ? it.exercise.name.slice(0, 17) + "…" : it.exercise.name}
                  {done > 0 && <span className="ml-1.5 text-accent">{done}✓</span>}
                </button>
              );
            })}
          </nav>
        )}
      </header>

      {!item ? (
        <div className="mt-6">
          <EmptyState title="No exercises yet" body="Add exercises as you go." action={<Button variant="primary" onClick={() => setSheet("add")}>Add exercise</Button>} />
        </div>
      ) : (
        <ExerciseCard
          key={item.se.id}
          it={item}
          units={units}
          onSet={(st, patch) => commitSet(item.se.id, st.id, patch)}
          onToggle={(st) => toggleComplete(item, st)}
          onAddSet={() => addSet(item)}
          onRemoveSet={(st) => removeSet(item, st)}
          onItem={(patch) => updateItem(item.se.id, patch)}
          onMenu={() => setSheet("menu")}
        />
      )}

      {/* Bottom actions */}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button onClick={() => goTo(idx - 1)} disabled={idx === 0}>
          ‹ Previous
        </Button>
        {idx < s.items.length - 1 ? (
          <Button variant="primary" onClick={() => goTo(idx + 1)}>
            Next exercise ›
          </Button>
        ) : (
          <Button variant="primary" onClick={() => setSheet("finish")}>
            Finish workout
          </Button>
        )}
      </div>
      <Button variant="ghost" className="mt-2 w-full" onClick={() => setSheet("add")}>
        + Add exercise
      </Button>

      {rest && (
        <RestTimer
          endsAt={rest.endsAt}
          total={rest.total}
          onAdjust={(d) => setRest((r) => (r ? { endsAt: Math.max(Date.now(), r.endsAt + d * 1000), total: Math.max(0, r.total + d) } : r))}
          onSkip={() => setRest(null)}
        />
      )}

      <Sheet open={sheet === "add"} onClose={() => setSheet(null)} title="Add exercise">
        <ExercisePicker exercises={exercises} onPick={addExercise} excludeIds={s.items.map((i) => i.exercise.id)} />
      </Sheet>

      <Sheet open={sheet === "menu"} onClose={() => setSheet(null)} title={item?.exercise.name ?? "Exercise"}>
        {item && (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={() => (move(-1), setSheet(null))} disabled={idx === 0}>
                Move earlier
              </Button>
              <Button onClick={() => (move(1), setSheet(null))} disabled={idx >= s.items.length - 1}>
                Move later
              </Button>
            </div>
            <Button
              onClick={() => {
                updateItem(item.se.id, { status: item.se.status === "skipped" ? "pending" : "skipped" });
                setSheet(null);
                if (item.se.status !== "skipped" && idx < s.items.length - 1) goTo(idx + 1);
              }}
            >
              {item.se.status === "skipped" ? "Unskip exercise" : "Skip exercise"}
            </Button>
            <RestSetting value={item.se.rest_seconds} onChange={(v) => updateItem(item.se.id, { rest_seconds: v })} />
            {!item.sets.some((x) => x.completed_at) && <ConfirmButton label="Remove from this workout" onConfirm={removeExercise} />}
          </div>
        )}
      </Sheet>

      <Sheet open={sheet === "finish"} onClose={() => setSheet(null)} title="Finish workout?">
        <FinishPreview s={s} units={units} />
        <div className="mt-4 flex flex-col gap-2">
          <Button variant="primary" size="lg" onClick={doFinish}>
            Finish & save
          </Button>
          <Button onClick={() => setSheet(null)}>Keep training</Button>
          <ConfirmButton
            label="Discard workout"
            confirmLabel="Tap again to discard"
            onConfirm={async () => {
              await discardSession(user.id, structuredClone(s));
              router.push("/");
            }}
          />
        </div>
      </Sheet>
    </div>
  );
}

function RestSetting({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="rounded-2xl bg-surface-2 p-3">
      <p className="mb-2 text-sm font-medium text-muted">Rest timer for this exercise</p>
      <Stepper label="Rest seconds" value={value} step={15} min={0} max={900} decimals={0} suffix="seconds" onChange={onChange} />
    </div>
  );
}

function ExerciseCard({
  it,
  units,
  onSet,
  onToggle,
  onAddSet,
  onRemoveSet,
  onItem,
  onMenu,
}: {
  it: LocalItem;
  units: Units;
  onSet: (st: SetRow, patch: Partial<SetRow>) => void;
  onToggle: (st: SetRow) => void;
  onAddSet: () => void;
  onRemoveSet: (st: SetRow) => void;
  onItem: (patch: Partial<LocalItem["se"]>) => void;
  onMenu: () => void;
}) {
  const [why, setWhy] = useState(false);
  const [showNotes, setShowNotes] = useState(Boolean(it.se.notes));
  const rec = it.se.recommendation_snapshot;
  const prev = it.history[0];
  const prevSets = prev ? prev.sets.filter((x) => x.is_completed) : [];
  const step = displayStep(it.se.increment_kg, units);
  const recTone =
    rec?.state === "increase" ? "border-accent/40 bg-accent/10" : rec?.state === "reduce" ? "border-warn/40 bg-warn/10" : "border-line bg-surface-2";

  return (
    <section aria-label={it.exercise.name} className="mt-4 flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className={cx("text-2xl font-bold leading-tight tracking-tight", it.se.status === "skipped" && "line-through opacity-60")}>{it.exercise.name}</h2>
          <p className="text-sm text-muted">
            {it.se.progression_mode === "manual" ? `${it.se.target_sets} sets` : `${it.se.target_sets} × ${it.se.min_reps === it.se.max_reps ? it.se.min_reps : `${it.se.min_reps}–${it.se.max_reps}`}`}
            {" · +"}
            {fmtWeight(it.se.increment_kg, units)} steps
            {it.exercise.is_bodyweight && " · weight = added load (negative = assistance)"}
          </p>
        </div>
        <button onClick={onMenu} aria-label="Exercise options" className="grid size-11 place-items-center rounded-full border border-line text-xl text-muted">
          ⋯
        </button>
      </div>

      {/* Previous performance */}
      <Card className="p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Last time{prev ? ` · ${fmtDate(prev.date)} (${relativeDays(prev.date)})` : ""}</p>
        {prev ? (
          <p className="num mt-1 text-base font-semibold">
            {prevSets.map((x, i) => (
              <span key={i} className={cx("mr-2 inline-block", x.set_type !== "working" && "text-muted")}>
                {fmtSet(x.weight_kg, x.reps, units)}
                {x.set_type !== "working" && <sup className="ml-0.5 text-[10px]">{SET_TYPES.find((t) => t.value === x.set_type)?.short}</sup>}
                {i < prevSets.length - 1 ? "," : ""}
              </span>
            ))}
          </p>
        ) : (
          <p className="mt-1 text-sm text-muted">No history yet.</p>
        )}
      </Card>

      {/* Recommendation */}
      {rec && (
        <div className={cx("rounded-3xl border p-3", recTone)}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Today&apos;s target · {rec.title}</p>
              <p className="mt-1 font-semibold">{rec.message}</p>
            </div>
            <button onClick={() => setWhy((w) => !w)} className="min-h-11 shrink-0 px-2 text-sm font-semibold text-accent" aria-expanded={why}>
              Why?
            </button>
          </div>
          {why && (
            <p className="mt-2 text-sm text-muted">
              {rec.reason} Suggestions are pre-filled below; change any number to override.
            </p>
          )}
        </div>
      )}

      {/* Sets */}
      <ol className="flex flex-col gap-2">
        {it.sets.map((st, i) => {
          const type = SET_TYPES.find((t) => t.value === st.set_type)!;
          const target = rec?.targets[i];
          return (
            <li key={st.id} className={cx("rounded-3xl border p-2", st.is_completed ? "border-accent/40 bg-accent/5" : "border-line bg-surface")}>
              <div className="mb-1.5 flex items-center justify-between px-1">
                <button
                  className="min-h-9 rounded-full px-2 text-xs font-bold uppercase tracking-wide text-muted"
                  onClick={() => {
                    const n = SET_TYPES[(SET_TYPES.findIndex((t) => t.value === st.set_type) + 1) % SET_TYPES.length];
                    onSet(st, { set_type: n.value });
                  }}
                  aria-label={`Set ${i + 1} type: ${type.label}. Tap to change.`}
                >
                  Set {i + 1}
                  {st.set_type !== "working" && <span className="ml-1.5 rounded bg-warn/20 px-1.5 py-0.5 text-warn">{type.label}</span>}
                </button>
                <div className="flex items-center gap-1">
                  {target && st.set_type === "working" && (
                    <span className="num text-xs text-muted">
                      target {fmtNumber(toDisplay(target.weight_kg, units))} × {target.reps}
                    </span>
                  )}
                  {!st.is_completed && (
                    <button onClick={() => onRemoveSet(st)} aria-label={`Remove set ${i + 1}`} className="grid size-9 place-items-center rounded-full text-muted">
                      ✕
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-[1fr_1fr_auto] items-stretch gap-2">
                <Stepper
                  label={`Set ${i + 1} weight (${units})`}
                  value={toDisplay(st.weight_kg, units)}
                  step={step}
                  min={-500}
                  max={units === "kg" ? 1000 : 2200}
                  suffix={units}
                  done={st.is_completed}
                  onChange={(v) => onSet(st, { weight_kg: fromDisplay(v, units) })}
                />
                <Stepper label={`Set ${i + 1} reps`} value={st.reps} step={1} min={0} max={200} decimals={0} suffix="reps" done={st.is_completed} onChange={(v) => onSet(st, { reps: v })} />
                <button
                  onClick={() => onToggle(st)}
                  aria-pressed={st.is_completed}
                  aria-label={st.is_completed ? `Set ${i + 1} done. Tap to undo.` : `Complete set ${i + 1}`}
                  disabled={!st.is_completed && st.reps <= 0}
                  className={cx(
                    "grid w-14 place-items-center rounded-2xl text-2xl font-black transition active:scale-95 disabled:opacity-30",
                    st.is_completed ? "bg-accent text-accent-ink" : "border-2 border-line bg-surface-2 text-muted",
                  )}
                >
                  ✓
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      <Button onClick={onAddSet}>+ Add set</Button>

      {/* Optional flags & notes, kept unobtrusive */}
      <div className="flex flex-wrap gap-2">
        <Toggle on={it.se.felt_hard} onClick={() => onItem({ felt_hard: !it.se.felt_hard })} label="Felt unusually hard" />
        <Toggle on={it.se.hold_load} onClick={() => onItem({ hold_load: !it.se.hold_load })} label="Hold weight next time" />
        <Toggle on={showNotes} onClick={() => setShowNotes((v) => !v)} label={it.se.notes ? "Note ✎" : "Add note"} />
      </div>
      {showNotes && <NoteField value={it.se.notes ?? ""} onSave={(v) => onItem({ notes: v || null })} />}
    </section>
  );
}

function Toggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button onClick={onClick} aria-pressed={on} className={cx("min-h-11 rounded-full border px-3 text-sm font-medium", on ? "border-accent/50 bg-accent/15 text-ink" : "border-line text-muted")}>
      {label}
    </button>
  );
}

function NoteField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <textarea
      className={cx(inputCls, "min-h-20 py-3")}
      placeholder="Form, pain, machine setting…"
      value={v}
      maxLength={1000}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onSave(v.trim())}
      aria-label="Exercise note"
    />
  );
}

function totals(s: LocalSession) {
  let sets = 0;
  let volume = 0;
  let exercises = 0;
  for (const it of s.items) {
    const done = it.sets.filter((x) => x.is_completed);
    if (done.length) exercises++;
    sets += done.filter((x) => x.set_type !== "warmup").length;
    volume += done.filter((x) => x.set_type === "working").reduce((a, x) => a + Math.max(0, x.weight_kg) * x.reps, 0);
  }
  return { sets, volume, exercises };
}

function FinishPreview({ s, units }: { s: LocalSession; units: Units }) {
  const t = totals(s);
  const unfinished = s.items.filter((it) => it.se.status !== "skipped" && it.sets.every((x) => !x.is_completed)).length;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2 text-center">
        <Mini label="Exercises" value={String(t.exercises)} />
        <Mini label="Sets" value={String(t.sets)} />
        <Mini label="Volume" value={fmtVolume(t.volume, units)} />
      </div>
      {unfinished > 0 && <p className="text-sm text-warn">{unfinished} exercise{unfinished > 1 ? "s have" : " has"} no completed sets and will be marked skipped.</p>}
      {t.sets === 0 && <p className="text-sm text-muted">You haven&apos;t completed any sets yet.</p>}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-surface-2 px-2 py-3">
      <p className="num truncate text-lg font-bold">{value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );
}

function Summary({ s, units, prs, onDone }: { s: LocalSession; units: Units; prs: Record<string, PR[]>; onDone: () => void }) {
  const t = totals(s);
  const prCount = Object.values(prs).reduce((a, l) => a + l.length, 0);
  return (
    <div className="pt-safe flex flex-col gap-4 py-6">
      <div>
        <p className="text-sm font-semibold text-accent">{s.session.status === "completed" ? "Workout complete" : "Workout"}</p>
        <h1 className="text-3xl font-bold tracking-tight">{s.session.name}</h1>
        <p className="text-sm text-muted">{durationMin(s.session.started_at, s.session.completed_at)} min</p>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <Mini label="Exercises" value={String(t.exercises)} />
        <Mini label="Sets" value={String(t.sets)} />
        <Mini label="Volume" value={fmtVolume(t.volume, units)} />
      </div>
      {prCount > 0 && (
        <Card className="border-accent/40 bg-accent/10">
          <p className="font-bold text-accent">
            {prCount} personal record{prCount > 1 ? "s" : ""}
          </p>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {s.items.flatMap((it) =>
              (prs[it.se.id] ?? []).map((p, i) => (
                <li key={it.se.id + i}>
                  <span className="font-semibold">{it.exercise.name}</span>: {p.label}, {fmtSet(p.weight_kg, p.reps, units)}
                  {p.kind === "e1rm" && <span className="text-muted"> (est. {fmtWeight(p.value, units)})</span>}
                </li>
              )),
            )}
          </ul>
        </Card>
      )}
      <ul className="flex flex-col gap-2">
        {s.items.map((it) => {
          const done = it.sets.filter((x) => x.is_completed);
          return (
            <li key={it.se.id}>
              <Card className="p-3">
                <p className="font-semibold">{it.exercise.name}</p>
                {done.length ? (
                  <p className="num text-sm text-muted">{done.map((x) => fmtSet(x.weight_kg, x.reps, units)).join(", ")}</p>
                ) : (
                  <p className="text-sm text-muted">Skipped</p>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
      <Button variant="primary" size="lg" onClick={onDone}>
        Done
      </Button>
      <LinkButton href={`/history/session?id=${s.session.id}`}>View in history</LinkButton>
    </div>
  );
}
