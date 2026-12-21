"use client";
import { tr, locale } from "@/lib/i18n";
import Link from "next/link";
import { IconChevronRight } from "@/components/LineIcons";
import { useAuth } from "@/lib/auth";
import { EQUIPMENT, EXPERIENCE, GOALS, labelOf, type ConsentState } from "@/lib/intake";
import { getIntake, type Intake } from "@/lib/onboarding-api";
import { useLoad } from "@/lib/useLoad";

export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });

/** Client's Trainer tab: link row to the intake form, flagged until it's filled in. */
export function IntakeLinkRow() {
  const { user } = useAuth();
  const { data, loading, error } = useLoad(() => (user ? getIntake(user.id) : Promise.resolve(null)), [user?.id]);
  const todo = !loading && !error && !data;
  return (
    <li className="border-b border-line">
      <Link href="/trainer/intake" className="flex min-h-[68px] items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-semibold text-ink">{tr`Intake form`}</span>
          <span className={todo ? "mt-0.5 block truncate text-[12.5px] font-semibold text-accent" : "mt-0.5 block truncate text-[12.5px] text-muted"}>
            {loading ? tr`Goals, experience, injuries, equipment` : todo ? tr`To do: tell your trainer about you` : data ? tr`Updated ${fmtDate(data.updated_at)}` : tr`Goals, experience, injuries, equipment`}
          </span>
        </span>
        <IconChevronRight className="size-4 text-dim" />
      </Link>
    </li>
  );
}

/** Read-only answers as a hairline list (trainer's client view). */
export function IntakeSummary({ intake, consents }: { intake: Intake; consents: ConsentState }) {
  const a = intake.answers;
  const rows: { label: string; value: string }[] = [
    { label: tr`Goals`, value: a.goals.length ? a.goals.map((g) => labelOf(GOALS, g)).join(", ") : "—" },
    ...(a.goal_note ? [{ label: tr`In their words`, value: a.goal_note }] : []),
    { label: tr`Experience`, value: labelOf(EXPERIENCE, a.experience) },
    { label: tr`Equipment`, value: labelOf(EQUIPMENT, a.equipment) },
    { label: tr`Injuries or limits`, value: a.injuries || tr`None given` },
    { label: tr`Food preferences and allergies`, value: a.food || tr`None given` },
  ];
  return (
    <div className="flex flex-col gap-7">
      <section>
        <dl className="border-t border-line">
          {rows.map((r) => (
            <div key={r.label} className="border-b border-line py-3">
              <dt className="label">{r.label}</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-[15px] text-ink">{r.value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-dim">
          {tr`First sent ${fmtDate(intake.submitted_at)} · updated ${fmtDate(intake.updated_at)}`}
        </p>
      </section>
      <section>
        <h2 className="label mb-1 border-b border-line pb-2">{tr`Consent`}</h2>
        <ul>
          <ConsentLine label={tr`You may see training, nutrition, photos and health info`} on={consents.coaching} />
          <ConsentLine label={tr`Photos may be used in marketing`} on={consents.marketing_photos} />
        </ul>
      </section>
    </div>
  );
}

function ConsentLine({ label, on }: { label: string; on: boolean }) {
  return (
    <li className="flex min-h-12 items-center gap-3 border-b border-line py-2">
      <span className="min-w-0 flex-1 text-[15px] text-ink">{label}</span>
      <span className={on ? "text-sm font-semibold text-accent" : "text-sm font-semibold text-dim"}>{on ? tr`Yes` : tr`No`}</span>
    </li>
  );
}
