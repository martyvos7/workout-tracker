"use client";
import { tr } from "@/lib/i18n";
import { useMemo, useState } from "react";
import { inputCls, Segmented } from "@/components/ui";
import { fmtDateLong } from "@/lib/dates";
import { daysBetween, defaultCompare, parseDay, photoFor, POSES, poseLabel, type Pose, type ProgressPhoto } from "@/lib/tracking-math";
import { PhotoImg } from "./PhotoImg";

const longDay = (day: string) => fmtDateLong(parseDay(day).toISOString());

/** Two days side by side for one pose. */
export function PhotoCompare({ photos }: { photos: ProgressPhoto[] }) {
  const firstPose = (POSES.find((p) => defaultCompare(photos, p.value)) ?? POSES[0]).value;
  const [pose, setPose] = useState<Pose>(firstPose);
  const days = useMemo(() => [...new Set(photos.filter((p) => (p.pose ?? "other") === pose).map((p) => p.taken_on))].sort().reverse(), [photos, pose]);
  const def = defaultCompare(photos, pose);
  const [pick, setPick] = useState<{ pose: Pose; before: string; after: string } | null>(null);
  const sel = pick?.pose === pose && days.includes(pick.before) && days.includes(pick.after) ? pick : def ? { pose, ...def } : null;

  return (
    <section>
      <h2 className="label mb-2 border-b border-line pb-2">{tr`Compare`}</h2>
      <Segmented label={tr`Pose`} value={pose} onChange={setPose} options={POSES} />
      {!sel ? (
        <p className="mt-3 border-y border-line py-8 text-center text-sm text-muted">{tr`Take the same photo (${poseLabel(pose)}) on two different days to compare them.`}</p>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(["before", "after"] as const).map((k) => {
              const ph = photoFor(photos, sel[k], pose);
              return (
                <div key={k} className="min-w-0">
                  <select
                    aria-label={k === "before" ? tr`Earlier date` : tr`Later date`}
                    className={`${inputCls} !min-h-11 !px-2 text-[13px]`}
                    value={sel[k]}
                    onChange={(e) => setPick({ ...sel, pose, [k]: e.target.value })}
                  >
                    {days.map((d) => (
                      <option key={d} value={d}>
                        {longDay(d)}
                      </option>
                    ))}
                  </select>
                  {ph ? <PhotoImg path={ph.path} alt={tr`${poseLabel(pose)} photo, ${longDay(sel[k])}`} className="mt-2 aspect-[3/4] w-full" /> : null}
                </div>
              );
            })}
          </div>
          <p className="num mt-2 text-center text-[12.5px] text-dim">{tr`${Math.abs(daysBetween(sel.before, sel.after))} days apart`}</p>
        </>
      )}
    </section>
  );
}
