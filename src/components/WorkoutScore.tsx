import { cx } from "@/components/ui";
import { tr } from "@/lib/i18n";
import { type Grade, gradeFor, RATING_TEXT } from "@/lib/rating";

const BAR: Record<Grade, string> = { S: "bg-accent", A: "bg-accent", B: "bg-muted", C: "bg-muted", D: "bg-dim", F: "bg-dim" };

/** A workout's 0-100 score with its label and bar, for the right side of a row. */
export function WorkoutScore({ score }: { score: number }) {
  const { grade, label } = gradeFor(score);
  return (
    <div className="num min-w-[66px] shrink-0 text-right leading-none" role="img" aria-label={tr`Rated ${score} out of 100, ${label}`}>
      <span className={cx("text-2xl font-extrabold tracking-[-0.04em]", RATING_TEXT[grade])}>{score}</span>
      <span className="mt-1 block whitespace-nowrap text-[10.5px] font-bold uppercase tracking-[0.08em] text-muted">{label}</span>
      <span className="mt-1.5 block h-[3px] overflow-hidden rounded-full bg-line" aria-hidden>
        <span className={cx("block h-full rounded-full", BAR[grade])} style={{ width: `${Math.max(0, Math.min(100, score))}%` }} />
      </span>
    </div>
  );
}
