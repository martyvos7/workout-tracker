"use client";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtDateLong } from "@/lib/dates";
import { fmtNumber } from "@/lib/units";

/** One lift over time. In its own file so the chart library only loads when a chart is shown. */
export function LiftChart({ points, unit, name }: { points: { date: string; label: string; value: number }[]; unit: string; name: string }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
        <XAxis dataKey="label" tick={{ fill: "var(--dim)", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "var(--border)" }} minTickGap={28} />
        <YAxis tick={{ fill: "var(--dim)", fontSize: 11 }} tickLine={false} axisLine={false} width={44} domain={["auto", "auto"]} tickFormatter={(v: number) => fmtNumber(v)} />
        <Tooltip
          contentStyle={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, color: "var(--text)" }}
          labelStyle={{ color: "var(--muted)" }}
          itemStyle={{ color: "var(--text)" }}
          formatter={(v) => [fmtNumber(Number(v)) + unit, name]}
          labelFormatter={(_l, p) => {
            const d = p?.[0]?.payload as { date: string } | undefined;
            return d ? fmtDateLong(d.date) : "";
          }}
        />
        <Line type="monotone" dataKey="value" stroke="var(--accent)" strokeWidth={2.5} dot={{ r: 3, fill: "var(--accent)", strokeWidth: 0 }} activeDot={{ r: 5 }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}
