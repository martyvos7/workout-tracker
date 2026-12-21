"use client";
import { tr } from "@/lib/i18n";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtDate, fmtDateLong } from "@/lib/dates";
import { parseDay, type TrendPoint } from "@/lib/tracking-math";
import { fmtNumber } from "@/lib/units";

/** Body weight over time: logged days as dots, 7-day average as the line. Same styling as Progress. */
export function WeightChart({ points }: { points: TrendPoint[] }) {
  if (points.length < 2) return <p className="border-y border-line py-8 text-center text-sm text-muted">{tr`Log your weight on two days to see a trend.`}</p>;
  const data = points.map((p) => ({ ...p, label: fmtDate(parseDay(p.day).toISOString()) }));
  return (
    <div className="h-52 w-full" role="img" aria-label={tr`Body weight over time`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <XAxis dataKey="label" tick={{ fill: "var(--dim)", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "var(--border)" }} minTickGap={28} />
          <YAxis tick={{ fill: "var(--dim)", fontSize: 11 }} tickLine={false} axisLine={false} width={44} domain={["auto", "auto"]} tickFormatter={(v: number) => fmtNumber(v)} />
          <Tooltip
            contentStyle={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, color: "var(--text)" }}
            labelStyle={{ color: "var(--muted)" }}
            itemStyle={{ color: "var(--text)" }}
            formatter={(v, name) => [`${Number(v).toFixed(1)} kg`, name === "avg7" ? tr`7-day average` : tr`Weighed`]}
            labelFormatter={(_l, p) => {
              const d = p?.[0]?.payload as { day: string } | undefined;
              return d ? fmtDateLong(parseDay(d.day).toISOString()) : "";
            }}
          />
          <Line type="monotone" dataKey="value" stroke="transparent" dot={{ r: 2.5, fill: "var(--dim)", strokeWidth: 0 }} activeDot={{ r: 4, fill: "var(--muted)" }} isAnimationActive={false} />
          <Line type="monotone" dataKey="avg7" stroke="var(--accent)" strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
