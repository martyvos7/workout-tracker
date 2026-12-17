"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fetchMuscleSets, RANGES, rangeStart, type RangeKey } from "@/components/progress/queries";
import { IconCheck, IconChevronDown } from "@/components/LineIcons";
import { EmptyState, ErrorState, LinkButton, PageHeader, Segmented, Sheet, Spinner, StaleBanner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { cached, fetchExerciseSets, fetchExercisesWithHistory, fetchSessions, getExercises } from "@/lib/data";
import { fmtDate, fmtDateLong, weekStart } from "@/lib/dates";
import { e1rm, summarize, type DatedSet } from "@/lib/records";
import type { Exercise, Units } from "@/lib/types";
import { fmtCardio, fmtNumber, fmtSet, fmtWeight, toDisplay } from "@/lib/units";
import { useLoad } from "@/lib/useLoad";

type View = "exercise" | "consistency" | "muscles";
type Metric = "weight" | "e1rm" | "volume";
type CardioChart = "minutes" | "distance";

const isCardioEx = (e: Exercise | null | undefined) => e?.cardio_metrics != null;
const fmtKm = (km: number) => `${fmtNumber(Math.round(km * 100) / 100)} km`;

const axisTick = { fill: "var(--dim)", fontSize: 11 };
const tooltipStyle = {
  contentStyle: { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, color: "var(--text)" },
  labelStyle: { color: "var(--muted)" },
  itemStyle: { color: "var(--text)" },
};

export default function ProgressPage() {
  const [view, setView] = useState<View>("exercise");
  const [range, setRange] = useState<RangeKey>("3m");
  return (
    <>
      <PageHeader title="Progress" />
      <div className="flex flex-col gap-2">
        <Segmented
          label="Progress view"
          value={view}
          onChange={setView}
          options={[
            { value: "exercise", label: "Exercise" },
            { value: "consistency", label: "Consistency" },
            { value: "muscles", label: "Muscles" },
          ]}
        />
        <Segmented label="Time range" value={range} onChange={setRange} options={RANGES} />
        <div className="h-3" aria-hidden />
        {view === "exercise" && <ExerciseView range={range} />}
        {view === "consistency" && <ConsistencyView range={range} />}
        {view === "muscles" && <MusclesView range={range} />}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Exercise view
// ---------------------------------------------------------------------------
function ExerciseView({ range }: { range: RangeKey }) {
  const { profile } = useAuth();
  const units: Units = profile?.preferred_units ?? "kg";
  const [selected, setSelected] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [metric, setMetric] = useState<Metric>("weight");
  const [cardioMetric, setCardioMetric] = useState<CardioChart>("minutes");

  const list = useLoad(async () => {
    const [ex, ids] = await Promise.all([getExercises(), cached("ex-with-history", fetchExercisesWithHistory)]);
    const set = new Set(ids.data);
    return { data: ex.data.filter((e) => set.has(e.id)).sort((a, b) => a.name.localeCompare(b.name)), stale: ex.stale || ids.stale };
  }, []);

  const options = list.data ?? [];
  const exId = selected ?? options[0]?.id ?? null;
  const exercise = options.find((e) => e.id === exId) ?? null;
  const cardio = isCardioEx(exercise);
  const hasDistance = !!exercise?.cardio_metrics?.includes("distance");
  const cMetric: CardioChart = hasDistance ? cardioMetric : "minutes";

  const hist = useLoad(async () => {
    if (!exId) return { data: [], stale: false };
    return cached(`ex-sets:${exId}`, () => fetchExerciseSets(exId));
  }, [exId]);

  const start = useMemo(() => rangeStart(range), [range]);
  const sessions = useMemo(() => {
    return (hist.data ?? [])
      .filter((r) => !start || new Date(r.date) >= start)
      .map((r) => {
        const working = r.sets.filter((s) => s.set_type === "working" && s.is_completed && s.reps > 0);
        return { ...r, working };
      });
  }, [hist.data, start]);

  const points = useMemo(
    () =>
      sessions
        .filter((s) => s.working.length)
        .map((s) => {
          const top = s.working.reduce((a, b) => (b.weight_kg > a.weight_kg || (b.weight_kg === a.weight_kg && b.reps > a.reps) ? b : a));
          const best = Math.max(0, ...s.working.map((w) => e1rm(w.weight_kg, w.reps) ?? 0));
          const vol = s.working.reduce((a, w) => a + Math.max(0, w.weight_kg) * w.reps, 0);
          const valueKg = metric === "weight" ? top.weight_kg : metric === "e1rm" ? best : vol;
          return {
            date: s.date,
            label: fmtDate(s.date),
            value: Math.round(toDisplay(valueKg, units) * 10) / 10,
            context: `${s.working.length} sets · top ${fmtSet(top.weight_kg, top.reps, units)}`,
          };
        })
        .filter((p) => metric !== "e1rm" || p.value > 0),
    [sessions, metric, units],
  );

  // Cardio: total minutes (or distance) per session.
  const cardioSessions = useMemo(
    () =>
      sessions
        .map((s) => {
          const bouts = s.sets.filter((x) => x.is_completed && x.set_type !== "warmup" && (x.duration_sec ?? 0) > 0);
          const sec = bouts.reduce((a, x) => a + (x.duration_sec ?? 0), 0);
          const km = bouts.reduce((a, x) => a + (x.distance_km ?? 0), 0);
          return { ...s, bouts, minutes: Math.round((sec / 60) * 10) / 10, km: Math.round(km * 100) / 100 };
        })
        .filter((s) => s.bouts.length),
    [sessions],
  );
  const cardioPoints = useMemo(
    () =>
      cardioSessions
        .map((s) => ({
          date: s.date,
          label: fmtDate(s.date),
          value: cMetric === "distance" ? s.km : s.minutes,
          context: `${s.bouts.length} bout${s.bouts.length > 1 ? "s" : ""} · ${fmtNumber(Math.round(s.minutes))} min${hasDistance ? ` · ${fmtKm(s.km)}` : ""}`,
        }))
        .filter((p) => cMetric !== "distance" || p.value > 0),
    [cardioSessions, cMetric, hasDistance],
  );
  const cardioRecords = useMemo(() => {
    let longest: { minutes: number; date: string } | null = null;
    let farthest: { km: number; date: string } | null = null;
    let totalMin = 0;
    for (const r of hist.data ?? []) {
      const bouts = r.sets.filter((x) => x.is_completed && x.set_type !== "warmup" && (x.duration_sec ?? 0) > 0);
      if (!bouts.length) continue;
      const minutes = bouts.reduce((a, x) => a + (x.duration_sec ?? 0), 0) / 60;
      const km = bouts.reduce((a, x) => a + (x.distance_km ?? 0), 0);
      totalMin += minutes;
      if (!longest || minutes > longest.minutes) longest = { minutes, date: r.date };
      if (km > 0 && (!farthest || km > farthest.km)) farthest = { km, date: r.date };
    }
    return { longest, farthest, totalMin };
  }, [hist.data]);

  const records = useMemo(() => {
    const all: DatedSet[] = (hist.data ?? []).flatMap((r) => r.sets.filter((s) => s.set_type === "working" && s.is_completed).map((s) => ({ weight_kg: s.weight_kg, reps: s.reps, date: r.date })));
    const sum = summarize(all);
    const heavyReps = sum.heaviest ? sum.repsAtWeight.get(sum.heaviest.weight_kg.toFixed(3)) : undefined;
    return { ...sum, heavyReps };
  }, [hist.data]);

  if (list.loading && !list.data) return <Spinner />;
  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!options.length)
    return (
      <EmptyState
        title="No progress to show yet"
        body="Complete a few sets in a workout and your exercise trends will appear here."
        action={<LinkButton href="/" variant="primary">Go to Today</LinkButton>}
      />
    );

  const metricLabel = cardio
    ? cMetric === "distance"
      ? "Distance per session (km)"
      : "Cardio time per session (min)"
    : metric === "weight" ? `Top set weight (${units})` : metric === "e1rm" ? `Estimated 1RM (${units}, estimate)` : `Working volume (${units} × reps)`;

  return (
    <div className="flex flex-col gap-3">
      <StaleBanner show={list.stale || hist.stale} />
      <button onClick={() => setPicker(true)} className="flex min-h-16 items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 text-left active:bg-surface-2" aria-haspopup="dialog">
        <span className="min-w-0">
          <span className="label block">Exercise</span>
          <span className="mt-0.5 block truncate text-lg font-bold tracking-[-0.02em]">{exercise?.name}</span>
        </span>
        <IconChevronDown className="text-dim" />
      </button>
      {cardio ? (
        hasDistance && (
          <Segmented
            label="Metric"
            value={cMetric}
            onChange={setCardioMetric}
            options={[
              { value: "minutes", label: "Minutes" },
              { value: "distance", label: "Distance" },
            ]}
          />
        )
      ) : (
        <Segmented
          label="Metric"
          value={metric}
          onChange={setMetric}
          options={[
            { value: "weight", label: "Top weight" },
            { value: "e1rm", label: "Est. 1RM" },
            { value: "volume", label: "Volume" },
          ]}
        />
      )}

      <section className="mt-3">
        <h2 className="label mb-3">{metricLabel}</h2>
        {hist.loading && !hist.data ? (
          <Spinner />
        ) : hist.error ? (
          <ErrorState error={hist.error} onRetry={hist.reload} />
        ) : cardio ? (
          cardioPoints.length < 2 ? (
            <p className="border-y border-line py-10 text-center text-sm text-muted">Log at least two sessions{start ? " in this range" : ""} to see a trend.</p>
          ) : (
            <div className="h-60 w-full" role="img" aria-label={`${metricLabel} over time for ${exercise?.name}`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={cardioPoints} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--border)" }} minTickGap={24} />
                  <YAxis tick={axisTick} tickLine={false} axisLine={false} width={48} domain={["auto", "auto"]} tickFormatter={(v: number) => fmtNumber(v)} />
                  <Tooltip
                    {...tooltipStyle}
                    formatter={(v) => [fmtNumber(Number(v)) + (cMetric === "distance" ? " km" : " min"), cMetric === "distance" ? "Distance" : "Time"]}
                    labelFormatter={(_l, payload) => {
                      const p = payload?.[0]?.payload as { date: string; context: string } | undefined;
                      return p ? `${fmtDateLong(p.date)} · ${p.context}` : "";
                    }}
                  />
                  <Line type="monotone" dataKey="value" stroke="var(--accent)" strokeWidth={2.5} dot={{ r: 3.5, fill: "var(--accent)", strokeWidth: 0 }} activeDot={{ r: 5.5 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )
        ) : points.length < 2 ? (
          <p className="border-y border-line py-10 text-center text-sm text-muted">Log at least two sessions{start ? " in this range" : ""} to see a trend.</p>
        ) : (
          <div className="h-60 w-full" role="img" aria-label={`${metricLabel} over time for ${exercise?.name}`}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--border)" }} minTickGap={24} />
                <YAxis tick={axisTick} tickLine={false} axisLine={false} width={48} domain={["auto", "auto"]} tickFormatter={(v: number) => fmtNumber(v)} />
                <Tooltip
                  {...tooltipStyle}
                  formatter={(v) => [fmtNumber(Number(v)) + (metric === "volume" ? "" : ` ${units}`), metric === "e1rm" ? "Est. 1RM" : metric === "weight" ? "Top weight" : "Volume"]}
                  labelFormatter={(_l, payload) => {
                    const p = payload?.[0]?.payload as { date: string; context: string } | undefined;
                    return p ? `${fmtDateLong(p.date)} · ${p.context}` : "";
                  }}
                />
                <Line type="monotone" dataKey="value" stroke="var(--accent)" strokeWidth={2.5} dot={{ r: 3.5, fill: "var(--accent)", strokeWidth: 0 }} activeDot={{ r: 5.5 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        {!cardio && metric === "e1rm" && <p className="mt-2 text-xs text-dim">Estimated with the Epley formula from sets of 1–12 reps. It&apos;s an estimate, not a tested max.</p>}
      </section>

      {/* Personal records */}
      <h2 className="label mt-4">Records</h2>
      {cardio ? (
        <div className={`grid border-y border-line ${hasDistance ? "grid-cols-3" : "grid-cols-2"}`}>
          <RecordCard
            label="Longest session"
            value={cardioRecords.longest ? `${Math.round(cardioRecords.longest.minutes)} min` : "—"}
            sub={cardioRecords.longest ? fmtDate(cardioRecords.longest.date) : ""}
          />
          {hasDistance && (
            <RecordCard label="Farthest" value={cardioRecords.farthest ? fmtKm(cardioRecords.farthest.km) : "—"} sub={cardioRecords.farthest ? fmtDate(cardioRecords.farthest.date) : ""} />
          )}
          <RecordCard label="Total time" value={`${Math.round(cardioRecords.totalMin)} min`} sub="all time" />
        </div>
      ) : (
      <div className="grid grid-cols-3 border-y border-line">
        <RecordCard label="Heaviest" value={records.heaviest ? fmtWeight(records.heaviest.weight_kg, units) : "—"} sub={records.heaviest ? `× ${records.heaviest.reps} · ${fmtDate(records.heaviest.date)}` : ""} />
        <RecordCard label="Best e1RM (est.)" value={records.bestE1rm ? fmtWeight(records.bestE1rm.value, units) : "—"} sub={records.bestE1rm ? fmtSet(records.bestE1rm.weight_kg, records.bestE1rm.reps, units) : ""} />
        <RecordCard
          label="Most reps at top weight"
          value={records.heavyReps ? `${records.heavyReps.reps}` : "—"}
          sub={records.heaviest ? `@ ${fmtWeight(records.heaviest.weight_kg, units)}` : ""}
        />
      </div>
      )}

      {/* History rows */}
      <h2 className="label mt-4">History</h2>
      {sessions.length === 0 ? (
        <p className="text-sm text-muted">No sessions in this range.</p>
      ) : (
        <ul className="border-t border-line">
          {[...sessions].reverse().map((s) => (
            <li key={s.session_id} className="border-b border-line">
              <Link href={`/history/session?id=${s.session_id}`} className="block py-3 active:bg-surface">
                <p className="text-[13px] font-medium text-dim">{fmtDateLong(s.date)}</p>
                <p className="num mt-1 text-[15px] font-semibold">
                  {cardio
                    ? s.sets.map((x) => fmtCardio(x, exercise?.cardio_metrics)).join(", ")
                    : s.sets.map((x) => fmtSet(x.weight_kg, x.reps, units) + (x.set_type !== "working" ? ` (${x.set_type})` : "")).join(", ")}
                </p>
                {s.notes && <p className="mt-1 text-sm text-muted">“{s.notes}”</p>}
              </Link>
            </li>
          ))}
        </ul>
      )}

      <Sheet open={picker} onClose={() => setPicker(false)} title="Choose exercise">
        <ul className="border-t border-line">
          {options.map((e: Exercise) => (
            <li key={e.id} className="border-b border-line">
              <button
                onClick={() => {
                  setSelected(e.id);
                  setPicker(false);
                }}
                aria-current={e.id === exId ? "true" : undefined}
                className={`flex min-h-13 w-full items-center justify-between gap-3 text-left font-medium ${e.id === exId ? "text-ink" : "text-muted"}`}
              >
                <span className="min-w-0 truncate">{e.name}</span>
                {e.id === exId && <IconCheck className="text-accent" />}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </div>
  );
}

function RecordCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-0 border-line py-3 pr-2 not-first:border-l not-first:pl-3">
      <p className="num truncate text-[22px] font-bold leading-tight tracking-[-0.03em]">{value}</p>
      <p className="mt-1 text-[10.5px] font-semibold uppercase leading-tight tracking-[0.1em] text-dim">{label}</p>
      {sub && <p className="num mt-1 truncate text-xs text-muted">{sub}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Consistency view
// ---------------------------------------------------------------------------
function ConsistencyView({ range }: { range: RangeKey }) {
  const { data, error, loading, stale, reload } = useLoad(() => cached("sessions:500", () => fetchSessions(500)), []);
  const start = useMemo(() => rangeStart(range), [range]);
  const weeks = useMemo(() => {
    const completed = (data ?? []).filter((s) => s.status === "completed" && (!start || new Date(s.started_at) >= start));
    const counts = new Map<string, number>();
    completed.forEach((s) => counts.set(weekStart(s.started_at), (counts.get(weekStart(s.started_at)) ?? 0) + 1));
    // Fill empty weeks so gaps are visible.
    const first = start ? weekStart(start.toISOString()) : completed.length ? weekStart(completed[completed.length - 1].started_at) : weekStart(new Date().toISOString());
    const out: { week: string; label: string; count: number }[] = [];
    const d = new Date(first + "T00:00:00");
    const end = new Date();
    while (d <= end && out.length < 520) {
      const k = d.toISOString().slice(0, 10);
      const key = weekStart(d.toISOString());
      out.push({ week: k, label: fmtDate(d.toISOString()), count: counts.get(key) ?? 0 });
      d.setDate(d.getDate() + 7);
    }
    return { out, total: completed.length };
  }, [data, start]);

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!weeks.total) return <EmptyState title="No completed workouts in this range" body="Finish a workout and it will show up here." />;
  const avg = weeks.out.length ? weeks.total / weeks.out.length : 0;

  return (
    <div className="flex flex-col gap-3">
      <StaleBanner show={stale} />
      <div className="grid grid-cols-2 border-y border-line">
        <RecordCard label="Workouts" value={String(weeks.total)} sub="in range" />
        <RecordCard label="Per week" value={fmtNumber(Math.round(avg * 10) / 10)} sub="average" />
      </div>
      <section className="mt-3">
        <h2 className="label mb-3">Completed workouts per week</h2>
        <div className="h-60 w-full" role="img" aria-label="Completed workouts per week">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={weeks.out} margin={{ top: 8, right: 8, bottom: 0, left: -24 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--border)" }} minTickGap={24} />
              <YAxis tick={axisTick} tickLine={false} axisLine={false} allowDecimals={false} width={40} />
              <Tooltip {...tooltipStyle} cursor={{ fill: "var(--surface-2)" }} formatter={(v) => [String(v), "Workouts"]} labelFormatter={(l) => `Week of ${l}`} />
              <Bar dataKey="count" fill="var(--accent)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Muscles view
// ---------------------------------------------------------------------------
function MusclesView({ range }: { range: RangeKey }) {
  const start = useMemo(() => rangeStart(range), [range]);
  const startIso = start?.toISOString() ?? null;
  const { data, error, loading, stale, reload } = useLoad(async () => {
    const [ex, rows] = await Promise.all([getExercises(), cached(`muscles2:${range}`, () => fetchMuscleSets(startIso))]);
    return { data: { exercises: ex.data, rows: rows.data }, stale: ex.stale || rows.stale };
  }, [range]);

  const groups = useMemo(() => {
    if (!data) return { list: [], weeks: 1, cardioMin: 0, cardioPerWeek: 0 };
    const byId = new Map(data.exercises.map((e) => [e.id, e]));
    const totals = new Map<string, number>();
    let cardioSec = 0;
    for (const r of data.rows) {
      const ex = byId.get(r.exercise_id);
      // Cardio isn't muscle volume: tally its minutes separately.
      if (isCardioEx(ex) || ((r.cardio_sec ?? 0) > 0 && !ex)) {
        cardioSec += r.cardio_sec ?? 0;
        continue;
      }
      if (!r.working_sets) continue;
      const groupsFor = byId.get(r.exercise_id)?.muscle_groups ?? [];
      for (const g of groupsFor.length ? groupsFor : ["untagged"]) totals.set(g, (totals.get(g) ?? 0) + r.working_sets);
    }
    const firstDate = start ?? (data.rows.length ? new Date(Math.min(...data.rows.map((r) => new Date(r.started_at).getTime()))) : new Date());
    const weeks = Math.max(1, Math.ceil((Date.now() - firstDate.getTime()) / (7 * 86400000)));
    const list = [...totals.entries()]
      .map(([group, sets]) => ({ group: group.charAt(0).toUpperCase() + group.slice(1), sets, perWeek: Math.round((sets / weeks) * 10) / 10 }))
      .sort((a, b) => b.sets - a.sets);
    const cardioMin = Math.round(cardioSec / 60);
    return { list, weeks, cardioMin, cardioPerWeek: Math.round(cardioMin / weeks) };
  }, [data, start]);

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!groups.list.length && !groups.cardioMin) return <EmptyState title="No working sets in this range" body="Sets are counted toward every muscle group tagged on the exercise." />;

  return (
    <div className="flex flex-col gap-3">
      <StaleBanner show={stale} />
      {groups.list.length > 0 && (
      <section>
        <h2 className="label mb-1">Working sets by muscle group</h2>
        <p className="mb-3 text-xs text-dim">Each set counts toward every muscle group tagged on its exercise. Average over {groups.weeks} week{groups.weeks > 1 ? "s" : ""}.</p>
        <div className="w-full" style={{ height: Math.max(200, groups.list.length * 40) }} role="img" aria-label="Working sets by muscle group">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={groups.list} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 8 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" tick={axisTick} tickLine={false} axisLine={false} allowDecimals={false} />
              <YAxis type="category" dataKey="group" tick={axisTick} tickLine={false} axisLine={false} width={96} />
              <Tooltip {...tooltipStyle} cursor={{ fill: "var(--surface-2)" }} formatter={(v, _n, item) => [`${v} sets (${(item?.payload as { perWeek: number })?.perWeek}/week)`, "Working sets"]} />
              <Bar dataKey="sets" fill="var(--accent)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      )}
      <ul className="mt-2 border-t border-line">
        {groups.list.map((g) => (
          <li key={g.group} className="flex min-h-12 items-center justify-between border-b border-line">
            <span className="font-medium">{g.group}</span>
            <span className="num text-[13px] text-dim">
              <span className="text-[15px] font-semibold text-ink">{g.sets}</span> sets · <span className="text-muted">{fmtNumber(g.perWeek)}</span>/week
            </span>
          </li>
        ))}
        {groups.cardioMin > 0 && (
          <li className="flex min-h-12 items-center justify-between border-b border-line">
            <span className="font-medium">Cardio</span>
            <span className="num text-[13px] text-dim">
              <span className="text-[15px] font-semibold text-ink">{groups.cardioMin}</span> min · <span className="text-muted">{groups.cardioPerWeek}</span> min/week
            </span>
          </li>
        )}
      </ul>
    </div>
  );
}
