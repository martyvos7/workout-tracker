"use client";
import { tr } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import { useState } from "react";
import { platesFor, plateColor, plateHeight } from "@/lib/plates";
import { fmtNumber } from "@/lib/units";
import { Segmented, Sheet } from "./ui";
import { Stepper } from "./Stepper";

const BARS = ["20", "15", "10"] as const;
type Bar = (typeof BARS)[number];
const BAR_KEY = "plate-bar-kg";

/** Bar drawn from the collar outwards: plates on the right sleeve, mirrored on the left. */
function BarDrawing({ perSide }: { perSide: number[] }) {
  const W = 320;
  const H = 120;
  const mid = W / 2;
  const plateW = (kg: number) => (kg >= 15 ? 13 : kg >= 5 ? 10 : 7);
  const shaftH = 8;
  const sleeveStart = 62; // distance from centre to the outer face of the inner collar
  const draw = (dir: 1 | -1) => {
    let x = mid + dir * (sleeveStart + 1);
    return perSide.map((kg, i) => {
      const w = plateW(kg);
      const h = Math.round(plateHeight(kg) * (H - 16));
      const left = dir === 1 ? x : x - w;
      x += dir * (w + 2);
      return (
        <rect
          key={`${dir}-${i}`}
          x={left}
          y={(H - h) / 2}
          width={w}
          height={h}
          rx={2.5}
          fill={plateColor(kg)}
          stroke={kg === 2.5 ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.35)"}
          strokeWidth={1}
        />
      );
    });
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-hidden>
      <rect x={14} y={(H - shaftH) / 2} width={W - 28} height={shaftH} rx={3} fill="#9aa0a6" />
      {/* Inner collars: plates stack outwards from these. */}
      <rect x={mid - sleeveStart} y={(H - 24) / 2} width={6} height={24} rx={1.5} fill="#5f6368" />
      <rect x={mid + sleeveStart - 6} y={(H - 24) / 2} width={6} height={24} rx={1.5} fill="#5f6368" />
      {draw(1)}
      {draw(-1)}
    </svg>
  );
}

/** Bottom sheet: which plates go on each side of the bar for a weight. Weight can be adjusted in place. */
/** Mount it only while open (it's opened by a tap, so localStorage is available). */
export function PlateSheet({ kg, onClose }: { kg: number; onClose: () => void }) {
  const [weight, setWeight] = useState(kg);
  const [bar, setBar] = useState<Bar>(() => {
    const saved = typeof window === "undefined" ? null : localStorage.getItem(BAR_KEY);
    return saved && (BARS as readonly string[]).includes(saved) ? (saved as Bar) : "20";
  });
  const pickBar = (b: Bar) => {
    setBar(b);
    localStorage.setItem(BAR_KEY, b);
  };
  const load = platesFor(weight, { bar: Number(bar) });
  const groups: { kg: number; n: number }[] = [];
  for (const p of load?.perSide ?? []) {
    const g = groups[groups.length - 1];
    if (g && g.kg === p) g.n++;
    else groups.push({ kg: p, n: 1 });
  }

  return (
    <Sheet open onClose={onClose} title={tr`Plates`}>
      <Stepper label={tr`Total weight (kg)`} value={weight} step={2.5} min={0} max={1000} suffix={tr`kg total`} onChange={setWeight} />

      <div className="mt-4">
        <BarDrawing perSide={load?.perSide ?? []} />
      </div>

      <div className="mt-2 border-t border-line pt-3">
        <p className="label text-[11px]">{tr`Each side`}</p>
        {!load ? (
          <p className="mt-1 text-[15px] text-muted">{tr`Lighter than the ${bar} kg bar.`}</p>
        ) : groups.length === 0 ? (
          <p className="mt-1 text-[15px] font-semibold text-ink">{tr`Empty bar`}</p>
        ) : (
          <ul className="mt-1.5 flex flex-wrap gap-2">
            {groups.map((g) => (
              <li key={g.kg} className="num flex items-center gap-2 rounded-lg bg-surface-2 py-1.5 pl-2 pr-3 text-[17px] font-bold text-ink">
                <span className="size-3.5 rounded-full border border-white/20" style={{ background: plateColor(g.kg) }} aria-hidden />
                {g.n > 1 && <span className="text-muted">{g.n}×</span>}
                {fmtNumber(g.kg)}
              </li>
            ))}
          </ul>
        )}
        {load && load.leftover > 0 && (
          <p className="mt-2 text-[13px] text-warn">
            {trx`Can't make it exactly. Closest is ${<span className="num font-semibold">{fmtNumber(load.loaded)} kg</span>}.`}
          </p>
        )}
      </div>

      <div className="mt-4">
        <p className="label mb-1.5 text-[11px]">{tr`Bar`}</p>
        <Segmented label={tr`Bar weight`} value={bar} onChange={pickBar} options={BARS.map((b) => ({ value: b, label: `${b} kg` }))} />
      </div>
    </Sheet>
  );
}
