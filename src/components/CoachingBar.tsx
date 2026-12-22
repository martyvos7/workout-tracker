"use client";
/**
 * Client's Trainer tab: the coaching shortcuts as one compact row pinned under the header,
 * so they stay in reach while the chat below scrolls (martyn: clients had to scroll up past
 * all the messages to find the check-in form).
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { cx } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { checkinStatus, type CheckinStatus } from "@/lib/checkins";
import { getSchedule, listCheckins } from "@/lib/checkins-data";
import { tr } from "@/lib/i18n";
import { getIntake } from "@/lib/onboarding-api";
import { useLoad } from "@/lib/useLoad";

export function CoachingBar() {
  const { user } = useAuth();
  const [st, setSt] = useState<CheckinStatus | null>(null);
  useEffect(() => {
    if (!user) return;
    let alive = true;
    Promise.all([getSchedule(user.id), listCheckins(user.id, 8)])
      .then(([s, list]) => alive && setSt(checkinStatus(s, new Date(), Object.fromEntries(list.map((c) => [c.due_on, c.status])))))
      .catch(() => alive && setSt(null));
    return () => {
      alive = false;
    };
  }, [user]);
  const intake = useLoad(() => (user ? getIntake(user.id) : Promise.resolve(null)), [user?.id]);
  const intakeTodo = !intake.loading && !intake.error && !intake.data;
  const checkinFlag = st?.state === "overdue" ? tr`Overdue` : st?.state === "open" ? tr`Due` : null;

  const tiles: { href: string; label: string; flag: string | null }[] = [
    { href: "/trainer/checkin", label: tr`Check-in`, flag: checkinFlag },
    { href: "/nutrition", label: tr`Nutrition`, flag: null },
    { href: "/track", label: tr`Body`, flag: null },
    { href: "/trainer/intake", label: tr`Intake`, flag: intakeTodo ? tr`To do` : null },
  ];

  return (
    <nav aria-label={tr`Coaching`} className="sticky top-[env(safe-area-inset-top)] z-20 -mx-4 border-b border-line bg-bg px-4">
      <ul className="grid grid-cols-4 gap-1.5 py-2.5">
        {tiles.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              className={cx(
                "flex min-h-14 flex-col items-center justify-center rounded-xl border px-1 text-center active:scale-[0.97]",
                t.flag ? "border-accent/60 bg-accent/10" : "border-line bg-surface",
              )}
            >
              <span className="text-[13px] leading-tight font-semibold text-ink">{t.label}</span>
              {t.flag && <span className="mt-0.5 text-[10px] font-bold tracking-[0.08em] text-accent uppercase">{t.flag}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
