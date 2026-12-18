"use client";
import { useMemo, useRef, useState } from "react";
import Body, { type ExtendedBodyPart, type Slug } from "react-muscle-highlighter";
import { cx } from "@/components/ui";
import { fmtNumber } from "@/lib/units";

/** SVG lighting that gives each muscle a rounded, lit-from-above look. */
function Shading() {
  return (
    <svg aria-hidden width="0" height="0" className="absolute">
      <defs>
        <filter id="mm3d" x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceAlpha" stdDeviation="5" result="b" />
          <feDiffuseLighting in="b" surfaceScale="6" diffuseConstant="1.15" lightingColor="#ffffff" result="d">
            <feDistantLight azimuth="240" elevation="50" />
          </feDiffuseLighting>
          <feComposite in="d" in2="SourceAlpha" operator="in" result="d2" />
          <feBlend in="SourceGraphic" in2="d2" mode="multiply" result="lit" />
          <feSpecularLighting in="b" surfaceScale="6" specularConstant="0.8" specularExponent="22" lightingColor="#ffffff" result="s">
            <feDistantLight azimuth="240" elevation="50" />
          </feSpecularLighting>
          <feComposite in="s" in2="SourceAlpha" operator="in" result="s2" />
          <feComposite in="lit" in2="s2" operator="arithmetic" k1="0" k2="1" k3="0.45" k4="0" />
        </filter>
      </defs>
    </svg>
  );
}

/** Exercise muscle-group tags -> body-model regions. */
const REGIONS: Record<string, Slug[]> = {
  chest: ["chest"],
  shoulders: ["deltoids"],
  triceps: ["triceps"],
  biceps: ["biceps"],
  forearms: ["forearm"],
  back: ["upper-back"],
  "upper back": ["upper-back", "trapezius"],
  "lower back": ["lower-back"],
  traps: ["trapezius"],
  core: ["abs", "obliques"],
  abs: ["abs"],
  glutes: ["gluteal"],
  quads: ["quadriceps"],
  hamstrings: ["hamstring"],
  calves: ["calves"],
  adductors: ["adductors"],
};

const LABEL: Partial<Record<Slug, string>> = {
  chest: "Chest", deltoids: "Shoulders", triceps: "Triceps", biceps: "Biceps", forearm: "Forearms",
  "upper-back": "Back", trapezius: "Traps", "lower-back": "Lower back", abs: "Abs", obliques: "Obliques",
  gluteal: "Glutes", quadriceps: "Quads", hamstring: "Hamstrings", calves: "Calves", adductors: "Adductors",
};

/** Dim ember to bright SCARSPLIT red. Weekly working-set bands: 1–3, 4–7, 8–11, 12–15, 16+. */
const HEAT = ["#4a1219", "#7a1622", "#b01b2e", "#e2263d", "#ff5a6b"];
const NEUTRAL: Slug[] = ["head", "hair", "neck", "hands", "feet", "knees", "ankles"];
const UNTRAINED = "#2a2a31";
const BANDS = [1, 4, 8, 12, 16];
const level = (perWeek: number) => BANDS.reduce((l, b, i) => (perWeek >= b ? i + 1 : l), perWeek > 0 ? 1 : 0);

/** Front + back body model; each muscle gets redder the more weekly working sets it got. */
export function MuscleMap({ totals, weeks, gender }: { totals: Map<string, number>; weeks: number; gender: "male" | "female" }) {
  const [picked, setPicked] = useState<Slug | null>(null);

  const perSlug = useMemo(() => {
    const m = new Map<Slug, number>();
    for (const [tag, sets] of totals) for (const slug of REGIONS[tag.toLowerCase()] ?? []) m.set(slug, (m.get(slug) ?? 0) + sets);
    return m;
  }, [totals]);

  const data: ExtendedBodyPart[] = useMemo(
    () => [
      ...[...perSlug].map(([slug, sets]) => ({ slug, intensity: level(sets / weeks) })).filter((p) => p.intensity > 0),
      // Non-muscle parts stay a quiet neutral so the red reads as the only signal.
      ...NEUTRAL.map((slug) => ({ slug, styles: { fill: "#3a3a42" } })),
    ],
    [perSlug, weeks],
  );

  // 3D spin: drag sideways to rotate, release snaps to front or back.
  const [angle, setAngle] = useState(0);
  const [drag, setDrag] = useState(false);
  const start = useRef<{ x: number; a: number } | null>(null);
  const dragged = useRef(false);
  const norm = ((angle % 360) + 360) % 360;
  const facing: "front" | "back" = norm < 90 || norm > 270 ? "front" : "back";
  const turnTo = (sd: "front" | "back") => {
    if (sd !== facing) setAngle((a) => a + 180);
  };
  const onDown = (e: React.PointerEvent) => {
    start.current = { x: e.clientX, a: angle };
    dragged.current = false;
  };
  const onMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const dx = e.clientX - start.current.x;
    if (!dragged.current && Math.abs(dx) < 6) return;
    if (!dragged.current) {
      dragged.current = true;
      setDrag(true);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    setAngle(start.current.a + dx * 0.8);
  };
  const onUp = () => {
    if (!start.current) return;
    start.current = null;
    if (dragged.current) {
      setDrag(false);
      setAngle((a) => Math.round(a / 180) * 180);
      // let the click that ends a drag be swallowed, then re-enable taps
      setTimeout(() => (dragged.current = false), 0);
    }
  };

  // Overall rank from how evenly hard the main muscles are trained (E lowest, S highest).
  const rank = useMemo(() => {
    const main: Slug[] = ["chest", "deltoids", "upper-back", "biceps", "triceps", "quadriceps", "hamstring", "gluteal", "calves", "abs"];
    const avg = main.reduce((t, m) => t + level((perSlug.get(m) ?? 0) / weeks), 0) / main.length;
    return avg >= 4.5 ? "S" : avg >= 3.6 ? "A" : avg >= 2.7 ? "B" : avg >= 1.8 ? "C" : avg >= 0.9 ? "D" : "E";
  }, [perSlug, weeks]);
  const trainedCount = data.filter((d) => d.intensity).length;

  const sel = picked ? { name: LABEL[picked] ?? picked, sets: perSlug.get(picked) ?? 0 } : null;
  const common = {
    data,
    gender,
    colors: HEAT,
    border: "none" as const,
    defaultFill: UNTRAINED,
    defaultStroke: "#09090b",
    defaultStrokeWidth: 1.5,
    onBodyPartPress: (b: ExtendedBodyPart) => setPicked(b.slug && LABEL[b.slug] ? b.slug : null),
  };

  return (
    <section aria-label="Muscle heat map">
      <Shading />
      <div className="hud relative overflow-hidden rounded-2xl border border-accent/30 px-3 pb-5 pt-3">
        <span aria-hidden className="hud-corner left-1.5 top-1.5 border-l-2 border-t-2" />
        <span aria-hidden className="hud-corner right-1.5 top-1.5 border-r-2 border-t-2" />
        <span aria-hidden className="hud-corner bottom-1.5 left-1.5 border-b-2 border-l-2" />
        <span aria-hidden className="hud-corner bottom-1.5 right-1.5 border-b-2 border-r-2" />
        <div className="relative mb-2 flex items-start justify-between px-1">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-accent">◆ Body status</p>
            <p className="num mt-0.5 text-[11px] uppercase tracking-[0.18em] text-muted">{trainedCount} muscle groups active</p>
          </div>
          <div className="text-right">
            <p className="text-[9px] font-bold uppercase tracking-[0.3em] text-dim">Rank</p>
            <p className="hud-rank text-[34px] font-black italic leading-none">{rank}</p>
          </div>
        </div>
      <div className="relative mb-3 flex justify-center">
        <div role="radiogroup" aria-label="Body side" className="flex gap-1 rounded-full bg-surface-2 p-1 text-[13px] font-semibold">
          {(["front", "back"] as const).map((sd) => (
            <button
              key={sd}
              type="button"
              role="radio"
              aria-checked={facing === sd}
              onClick={() => turnTo(sd)}
              className={cx("min-h-9 rounded-full px-5 capitalize transition", facing === sd ? "bg-surface text-ink shadow" : "text-muted")}
            >
              {sd}
            </button>
          ))}
        </div>
      </div>
      <div
        className="relative mx-auto w-[64%] max-w-[260px] touch-pan-y select-none [perspective:1100px]"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onClickCapture={(e) => {
          if (dragged.current) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        {/* glowing floor ring + rising sparks */}
        <div aria-hidden className="hud-floor absolute bottom-0 left-1/2 h-7 w-[85%] -translate-x-1/2 rounded-[50%]" />
        {[12, 28, 46, 63, 80, 90].map((l, i) => (
          <span key={l} aria-hidden className="hud-spark" style={{ left: `${l}%`, animationDelay: `${i * 0.7}s` }} />
        ))}
        <div
          className={cx("hud-body relative grid [transform-style:preserve-3d] [&_svg]:h-auto [&_svg]:w-full", !drag && "transition-transform duration-500 ease-out")}
          style={{ transform: `rotateY(${angle}deg) rotateX(4deg)` }}
        >
          <div className="mm3d col-start-1 row-start-1 [backface-visibility:hidden]" aria-hidden={facing !== "front"}>
            <Body {...common} side="front" />
          </div>
          <div className="mm3d col-start-1 row-start-1 [backface-visibility:hidden] [transform:rotateY(180deg)]" aria-hidden={facing !== "back"}>
            <Body {...common} side="back" />
          </div>
        </div>
      </div>
      <p className="relative mt-4 text-center text-[10px] uppercase tracking-[0.25em] text-dim">Drag to spin</p>
      </div>
      <p aria-live="polite" className="mt-3 min-h-5 text-center text-sm">
        {sel ? (
          <>
            <span className="font-semibold">{sel.name}</span>{" "}
            <span className="num text-muted">
              · {sel.sets} sets · {fmtNumber(Math.round((sel.sets / weeks) * 10) / 10)}/week
            </span>
          </>
        ) : (
          <span className="text-dim">Tap a muscle for its sets</span>
        )}
      </p>
      <div className="mt-3 flex items-center justify-center gap-2 text-[11px] text-dim">
        <span>Less</span>
        {[UNTRAINED, ...HEAT].map((c) => (
          <span key={c} className="h-2.5 w-6 rounded-sm" style={{ background: c }} />
        ))}
        <span>More</span>
      </div>
    </section>
  );
}
