"use client";
import { tr } from "@/lib/i18n";
import { useMemo, useState } from "react";
import Body, { type ExtendedBodyPart, type Slug } from "react-muscle-highlighter";
import { fmtNumber } from "@/lib/units";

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
  chest: tr`Chest`, deltoids: tr`Shoulders`, triceps: tr`Triceps`, biceps: tr`Biceps`, forearm: tr`Forearms`,
  "upper-back": tr`Back|muscle`, trapezius: tr`Traps`, "lower-back": tr`Lower back`, abs: tr`Abs`, obliques: tr`Obliques`,
  gluteal: tr`Glutes`, quadriceps: tr`Quads`, hamstring: tr`Hamstrings`, calves: tr`Calves`, adductors: tr`Adductors`,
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
    <section aria-label={tr`Muscle heat map`}>
      <div className="grid grid-cols-2 gap-2 [&_svg]:h-auto [&_svg]:w-full">
        <figure className="flex flex-col items-center">
          <Body {...common} side="front" />
          <figcaption className="label mt-1">{tr`Front`}</figcaption>
        </figure>
        <figure className="flex flex-col items-center">
          <Body {...common} side="back" />
          <figcaption className="label mt-1">{tr`Back|view`}</figcaption>
        </figure>
      </div>
      <p aria-live="polite" className="mt-3 min-h-5 text-center text-sm">
        {sel ? (
          <>
            <span className="font-semibold">{sel.name}</span>{" "}
            <span className="num text-muted">
              {tr`· ${sel.sets} sets · ${fmtNumber(Math.round((sel.sets / weeks) * 10) / 10)}/week`}
            </span>
          </>
        ) : (
          <span className="text-dim">{tr`Tap a muscle for its sets`}</span>
        )}
      </p>
      <div className="mt-3 flex items-center justify-center gap-2 text-[11px] text-dim">
        <span>{tr`Less`}</span>
        {[UNTRAINED, ...HEAT].map((c) => (
          <span key={c} className="h-2.5 w-6 rounded-sm" style={{ background: c }} />
        ))}
        <span>{tr`More`}</span>
      </div>
    </section>
  );
}
