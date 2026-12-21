"use client";
import { capitalize, tr, trText, trExercise } from "@/lib/i18n";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fetchProgressRows, type ProgressRow, type ProgressSet } from "@/components/progress/queries";
import { IconChevronRight } from "@/components/LineIcons";
import { MuscleMap } from "@/components/MuscleMap";
import { EmptyState, ErrorState, LinkButton, PageHeader, Sheet, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { useActiveClient } from "@/lib/trainer";
import { cached, getExercises } from "@/lib/data";
import { fmtDate, fmtDateLong, relativeDays, weekStart } from "@/lib/dates";
import { e1rm } from "@/lib/records";
import type { Exercise, Units } from "@/lib/types";
import { fmtNumber, fmtSet, fmtWeight, toDisplay } from "@/lib/units";
import { useLoad } from "@/lib/useLoad";

const DAY = 86400000;
const LIFTS_SHOWN = 8;

type Kind = "weight" | "reps" | "cardio";

interface LiftSession {
  session_id: string;
  date: string;
  deload: boolean;
  sets: ProgressSet[];
  /** Top set by weight (then reps); for reps-only lifts the set with most reps. */
  top: ProgressSet | null;
  /** Chart value: top weight (kg), top reps, or cardio minutes. */
  value: number;
}

interface Lift {
  exercise: Exercise;
  kind: Kind;
  sessions: LiftSession[];
  last: LiftSession;
  /** Change in the chart value over the last ~6 weeks (null when there's nothing to compare). */
  change: number | null;
}

export default function ProgressPage() {
  const { profile } = useAuth();
  const client = useActiveClient();
  const units: Units = profile?.preferred_units ?? "kg";
  const { data, error, loading, stale, reload } = useLoad(async () => {
    const [ex, rows] = await Promise.all([getExercises(), cached("progress-rows1", fetchProgressRows)]);
    return { data: { exercises: ex.data, rows: rows.data }, stale: ex.stale || rows.stale };
  }, []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const lifts = useMemo(() => (data ? buildLifts(data.exercises, data.rows) : []), [data]);
  const weeks = useMemo(() => (data ? buildWeeks(data.rows) : null), [data]);
  const muscles = useMemo(() => (data ? buildMuscles(data.exercises, data.rows) : null), [data]);

  const open = lifts.find((l) => l.exercise.id === openId) ?? null;
  const shown = showAll ? lifts : lifts.slice(0, LIFTS_SHOWN);

  return (
    <>
      <PageHeader title={tr`Progress`} />
      {loading && !data ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !lifts.length || !weeks ? (
        <EmptyState
          title={tr`No progress to show yet`}
          body={tr`Finish a workout and your progress will show up here.`}
          action={<LinkButton href="/" variant="primary">{tr`Go to Today`}</LinkButton>}
        />
      ) : (
        <div className="flex flex-col gap-8 pb-4">
          <StaleBanner show={stale} />

          {/* Consistency */}
          <section>
            <div className="grid grid-cols-3 border-y border-line">
              <Stat value={String(weeks.thisWeek)} label={tr`This week`} />
              <Stat value={fmtNumber(weeks.avg)} label={tr`Avg / week`} />
              <Stat value={String(weeks.streak)} label={tr`Week streak`} />
            </div>
            <WeekBars counts={weeks.bars} />
          </section>

          {/* Lifts */}
          <section>
            <h2 className="label mb-2">{tr`Lifts`}</h2>
            <ul className="border-t border-line">
              {shown.map((l) => (
                <li key={l.exercise.id} className="border-b border-line">
                  <button onClick={() => setOpenId(l.exercise.id)} className="flex min-h-15 w-full items-center gap-3 py-3 text-left active:bg-surface">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{trExercise(l.exercise.name)}</span>
                      <span className="num mt-0.5 block truncate text-[13px] text-dim">
                        {lastLabel(l, units)} · {relativeDays(l.last.date)}
                      </span>
                    </span>
                    <Change lift={l} units={units} />
                    <IconChevronRight className="size-4 shrink-0 text-dim" />
                  </button>
                </li>
              ))}
            </ul>
            {lifts.length > LIFTS_SHOWN && (
              <button onClick={() => setShowAll((v) => !v)} className="mt-1 min-h-11 text-sm font-semibold text-muted">
                {showAll ? tr`Show less` : tr`Show all ${lifts.length}`}
              </button>
            )}
          </section>

          {/* Muscles */}
          {muscles && (muscles.list.length > 0 || muscles.cardioPerWeek > 0) && (
            <section>
              <h2 className="label mb-1">{tr`Sets per week`}</h2>
              <p className="mb-3 text-xs text-dim">{tr`Working sets per muscle, last 4 weeks. Redder means more.`}</p>
              {muscles.list.length > 0 && <MuscleMap totals={muscles.totals} weeks={4} gender={(client ? client.gender : profile?.gender) ?? "male"} />}
              <ul className="mt-3 border-t border-line">
                {muscles.list.map((m) => (
                  <li key={m.group} className="flex min-h-11 items-center gap-3 border-b border-line">
                    <span className="w-28 shrink-0 truncate text-[15px] font-medium">{m.group}</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                      <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(4, (m.perWeek / muscles.max) * 100)}%` }} />
                    </span>
                    <span className="num w-10 shrink-0 text-right text-[15px] font-semibold">{fmtNumber(m.perWeek)}</span>
                  </li>
                ))}
                {muscles.cardioPerWeek > 0 && (
                  <li className="flex min-h-11 items-center justify-between border-b border-line">
                    <span className="text-[15px] font-medium">{tr`Cardio`}</span>
                    <span className="num text-[15px] font-semibold">
                      {muscles.cardioPerWeek} <span className="text-[13px] font-normal text-dim">min</span>
                    </span>
                  </li>
                )}
              </ul>
            </section>
          )}
        </div>
      )}

      <Sheet open={!!open} onClose={() => setOpenId(null)} title={trExercise(open?.exercise.name) ?? ""}>
        {open && <LiftDetail lift={open} units={units} />}
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------
function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0 border-line py-3 pr-2 not-first:border-l not-first:pl-3">
      <p className="num truncate text-[28px] font-bold leading-tight tracking-[-0.03em]">{value}</p>
      <p className="mt-1 text-[10.5px] font-semibold uppercase leading-tight tracking-[0.1em] text-dim">{label}</p>
    </div>
  );
}

function WeekBars({ counts }: { counts: number[] }) {
  const max = Math.max(1, ...counts);
  return (
    <div className="mt-3" role="img" aria-label={tr`Workouts per week, last ${counts.length} weeks: ${counts.join(", ")}`}>
      <div className="flex h-10 items-end gap-1">
        {counts.map((c, i) => (
          <span
            key={i}
            className={`flex-1 rounded-sm ${i === counts.length - 1 ? "bg-accent" : c ? "bg-muted/50" : "bg-surface-2"}`}
            style={{ height: c ? `${Math.max(12, (c / max) * 100)}%` : "3px" }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10.5px] text-dim">
        <span>{tr`${counts.length} weeks ago`}</span>
        <span>{tr`This week`}</span>
      </div>
    </div>
  );
}

function Change({ lift, units }: { lift: Lift; units: Units }) {
  if (lift.change === null) return null;
  const c = lift.change;
  const text =
    lift.kind === "weight"
      ? `${fmtNumber(Math.abs(Math.round(toDisplay(c, units) * 10) / 10))} ${units}`
      : lift.kind === "reps"
        ? (Math.abs(c) === 1 ? tr`${Math.abs(c)} rep` : tr`${Math.abs(c)} reps`)
        : `${fmtNumber(Math.abs(Math.round(c)))} min`;
  if (Math.abs(c) < 0.05) return <span className="num shrink-0 text-[13px] font-semibold text-dim">=</span>;
  return (
    <span className={`num shrink-0 text-[13px] font-semibold ${c > 0 ? "text-accent" : "text-dim"}`} aria-label={tr`${c > 0 ? tr`Up` : tr`Down`} ${text} in 6 weeks`}>
      {c > 0 ? "+" : "−"}
      {text}
    </span>
  );
}

function lastLabel(l: Lift, units: Units): string {
  const t = l.last.top;
  if (l.kind === "cardio") return `${fmtNumber(Math.round(l.last.value))} min`;
  if (!t) return "—";
  if (l.kind === "reps") return tr`${t.reps} reps`;
  return fmtSet(t.weight_kg, t.reps, units);
}

function setText(s: ProgressSet, kind: Kind, units: Units): string {
  if (kind === "cardio") return `${fmtNumber(Math.round(s.duration_sec / 60))} min${s.distance_km ? ` · ${fmtNumber(Math.round(s.distance_km * 100) / 100)} km` : ""}`;
  if (kind === "reps" || s.weight_kg <= 0) return `${s.reps}`;
  return fmtSet(s.weight_kg, s.reps, units);
}

function LiftDetail({ lift, units }: { lift: Lift; units: Units }) {
  const normal = lift.sessions.filter((s) => !s.deload);
  const points = normal.map((s) => ({
    date: s.date,
    label: fmtDate(s.date),
    value: lift.kind === "weight" ? Math.round(toDisplay(s.value, units) * 10) / 10 : Math.round(s.value * 10) / 10,
  }));
  const unit = lift.kind === "weight" ? ` ${units}` : lift.kind === "reps" ? tr` reps` : " min";
  const chartLabel = lift.kind === "weight" ? tr`Top set` : lift.kind === "reps" ? tr`Best set (reps)` : tr`Minutes`;

  // Bests (all time, deloads included: a best is a best).
  const all = lift.sessions.flatMap((s) => s.sets.map((x) => ({ ...x, date: s.date })));
  let best1: { v: number; s: (typeof all)[number] } | null = null;
  let heaviest: (typeof all)[number] | null = null;
  let mostReps: (typeof all)[number] | null = null;
  let longest = 0;
  for (const s of all) {
    if (!heaviest || s.weight_kg > heaviest.weight_kg || (s.weight_kg === heaviest.weight_kg && s.reps > heaviest.reps)) heaviest = s;
    if (!mostReps || s.reps > mostReps.reps) mostReps = s;
    const e = e1rm(s.weight_kg, s.reps);
    if (e !== null && (!best1 || e > best1.v)) best1 = { v: e, s };
  }
  for (const s of lift.sessions) longest = Math.max(longest, s.value);
  const recent = [...lift.sessions].reverse().slice(0, 6);

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 border-y border-line">
        {lift.kind === "weight" ? (
          <>
            <Stat value={heaviest ? fmtWeight(heaviest.weight_kg, units) : "—"} label={heaviest ? tr`Heaviest · × ${heaviest.reps}` : tr`Heaviest`} />
            <Stat value={best1 ? fmtWeight(Math.round(best1.v * 2) / 2, units) : "—"} label={tr`Est. 1 rep max`} />
          </>
        ) : lift.kind === "reps" ? (
          <>
            <Stat value={mostReps ? String(mostReps.reps) : "—"} label={tr`Most reps`} />
            <Stat value={String(lift.sessions.length)} label={tr`Sessions`} />
          </>
        ) : (
          <>
            <Stat value={`${fmtNumber(Math.round(longest))} min`} label={tr`Longest`} />
            <Stat value={String(lift.sessions.length)} label={tr`Sessions`} />
          </>
        )}
      </div>

      <section>
        <h3 className="label mb-2">{chartLabel}</h3>
        {points.length < 2 ? (
          <p className="border-y border-line py-8 text-center text-sm text-muted">{tr`Log it twice to see a trend.`}</p>
        ) : (
          <div className="h-48 w-full" role="img" aria-label={tr`${chartLabel} over time`}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                <XAxis dataKey="label" tick={{ fill: "var(--dim)", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "var(--border)" }} minTickGap={28} />
                <YAxis tick={{ fill: "var(--dim)", fontSize: 11 }} tickLine={false} axisLine={false} width={44} domain={["auto", "auto"]} tickFormatter={(v: number) => fmtNumber(v)} />
                <Tooltip
                  contentStyle={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, color: "var(--text)" }}
                  labelStyle={{ color: "var(--muted)" }}
                  itemStyle={{ color: "var(--text)" }}
                  formatter={(v) => [fmtNumber(Number(v)) + unit, chartLabel]}
                  labelFormatter={(_l, p) => {
                    const d = p?.[0]?.payload as { date: string } | undefined;
                    return d ? fmtDateLong(d.date) : "";
                  }}
                />
                <Line type="monotone" dataKey="value" stroke="var(--accent)" strokeWidth={2.5} dot={{ r: 3, fill: "var(--accent)", strokeWidth: 0 }} activeDot={{ r: 5 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      <section>
        <h3 className="label mb-2">{tr`Recent`}</h3>
        <ul className="border-t border-line">
          {recent.map((s) => (
            <li key={s.session_id} className="border-b border-line">
              <Link href={`/history/session?id=${s.session_id}`} className="flex items-center gap-3 py-3 active:bg-surface-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-dim">
                    {fmtDateLong(s.date)}
                    {s.deload && tr` · Deload`}
                  </span>
                  <span className="num mt-0.5 block text-[15px] font-semibold">{s.sets.map((x) => setText(x, lift.kind, units)).join(", ")}</span>
                </span>
                <IconChevronRight className="size-4 shrink-0 text-dim" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Data shaping
// ---------------------------------------------------------------------------
function buildLifts(exercises: Exercise[], rows: ProgressRow[]): Lift[] {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const grouped = new Map<string, ProgressRow[]>();
  for (const r of rows) {
    if (!byId.has(r.exercise_id)) continue;
    const list = grouped.get(r.exercise_id) ?? [];
    list.push(r);
    grouped.set(r.exercise_id, list);
  }
  const out: Lift[] = [];
  for (const [id, list] of grouped) {
    const exercise = byId.get(id)!;
    const cardio = exercise.cardio_metrics != null;
    const sessions: LiftSession[] = [];
    for (const r of list) {
      if (cardio) {
        const sets = r.sets.filter((s) => s.set_type !== "warmup" && s.duration_sec > 0);
        if (!sets.length) continue;
        sessions.push({ session_id: r.session_id, date: r.started_at, deload: r.is_deload, sets, top: null, value: sets.reduce((a, s) => a + s.duration_sec, 0) / 60 });
      } else {
        const sets = r.sets.filter((s) => s.set_type !== "warmup" && s.reps > 0);
        if (!sets.length) continue;
        sessions.push({ session_id: r.session_id, date: r.started_at, deload: r.is_deload, sets, top: null, value: 0 });
      }
    }
    if (!sessions.length) continue;
    const kind: Kind = cardio ? "cardio" : exercise.reps_only || sessions.every((s) => s.sets.every((x) => x.weight_kg <= 0)) ? "reps" : "weight";
    if (kind !== "cardio") {
      for (const s of sessions) {
        s.top =
          kind === "reps"
            ? s.sets.reduce((a, b) => (b.reps > a.reps ? b : a))
            : s.sets.reduce((a, b) => (b.weight_kg > a.weight_kg || (b.weight_kg === a.weight_kg && b.reps > a.reps) ? b : a));
        s.value = kind === "reps" ? s.top.reps : s.top.weight_kg;
      }
    }
    const last = sessions[sessions.length - 1];
    // Change: latest normal session vs the first normal session in the 6 weeks before it.
    const normal = sessions.filter((s) => !s.deload);
    const latest = normal[normal.length - 1];
    let change: number | null = null;
    if (latest) {
      const from = new Date(latest.date).getTime() - 42 * DAY;
      const base = normal.find((s) => new Date(s.date).getTime() >= from);
      if (base && base !== latest) change = latest.value - base.value;
    }
    out.push({ exercise, kind, sessions, last, change });
  }
  return out.sort((a, b) => b.last.date.localeCompare(a.last.date));
}

function buildWeeks(rows: ProgressRow[]) {
  const done = new Map<string, string>(); // session id -> started_at
  for (const r of rows) if (r.status === "completed") done.set(r.session_id, r.started_at);
  const counts = new Map<string, number>();
  for (const d of done.values()) counts.set(weekStart(d), (counts.get(weekStart(d)) ?? 0) + 1);

  const keys: string[] = []; // oldest -> this week, 12 weeks
  const d = new Date();
  for (let i = 0; i < 12; i++) {
    keys.unshift(weekStart(d.toISOString()));
    d.setDate(d.getDate() - 7);
  }
  const bars = keys.map((k) => counts.get(k) ?? 0);
  const thisWeek = bars[bars.length - 1];
  const prev8 = bars.slice(-9, -1);
  const avg = Math.round((prev8.reduce((a, b) => a + b, 0) / prev8.length) * 10) / 10;

  // Streak: weeks in a row with a workout, counting this week only once it has one.
  let streak = 0;
  const w = new Date();
  if (!thisWeek) w.setDate(w.getDate() - 7);
  for (let i = 0; i < 520; i++) {
    if (!counts.get(weekStart(w.toISOString()))) break;
    streak++;
    w.setDate(w.getDate() - 7);
  }
  return { bars, thisWeek, avg, streak };
}

function buildMuscles(exercises: Exercise[], rows: ProgressRow[]) {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const since = Date.now() - 28 * DAY;
  const totals = new Map<string, number>();
  let cardioSec = 0;
  for (const r of rows) {
    if (new Date(r.started_at).getTime() < since) continue;
    const ex = byId.get(r.exercise_id);
    if (ex?.cardio_metrics != null) {
      cardioSec += r.sets.reduce((a, s) => a + s.duration_sec, 0);
      continue;
    }
    const n = r.sets.filter((s) => s.set_type !== "warmup" && s.reps > 0).length;
    if (!n) continue;
    for (const g of ex?.muscle_groups?.length ? ex.muscle_groups : ["other"]) totals.set(g, (totals.get(g) ?? 0) + n);
  }
  const list = [...totals.entries()]
    .map(([g, sets]) => ({ group: capitalize(trText(g)), perWeek: Math.round((sets / 4) * 10) / 10 }))
    .sort((a, b) => b.perWeek - a.perWeek);
  return { list, totals, max: Math.max(1, ...list.map((m) => m.perWeek)), cardioPerWeek: Math.round(cardioSec / 60 / 4) };
}
