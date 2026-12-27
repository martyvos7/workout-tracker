"use client";
import Link from "next/link";
import { IconChevronRight } from "@/components/LineIcons";
import { cx } from "@/components/ui";
import { statusText } from "@/lib/checkins";
import { tr } from "@/lib/i18n";
import { useChatThreads } from "@/lib/trainer";
import { useCoachingTodo } from "@/lib/useCoachingTodo";

/** Client's Today screen: the one next thing their trainer is waiting for, most urgent first. */
export function CoachingTodo() {
  const trainer = useChatThreads()?.find((t) => t.role === "trainer");
  const { checkin, intakeTodo } = useCoachingTodo(!!trainer);
  if (!trainer) return null;
  const late = checkin?.state === "overdue";
  const next =
    checkin && (late || checkin.state === "open")
      ? { href: "/trainer/checkin", title: tr`Fill in your check-in`, body: statusText(checkin) }
      : intakeTodo
        ? { href: "/trainer/intake", title: tr`Tell your trainer about yourself`, body: tr`Goals, experience, injuries and food` }
        : null;
  if (!next) return null;
  return (
    <Link href={next.href} className={cx("mb-5 flex min-h-[68px] items-center gap-3 rounded-2xl border px-4 py-3 active:opacity-80", late ? "border-accent bg-accent/10" : "border-accent/40 bg-accent/5")}>
      <span className="min-w-0 flex-1">
        <span className="label !text-accent">{tr`For your trainer`}</span>
        <span className="mt-0.5 block truncate text-[16px] font-semibold text-ink">{next.title}</span>
        <span className="mt-0.5 block truncate text-[12.5px] text-muted">{next.body}</span>
      </span>
      <IconChevronRight className="size-4 text-dim" />
    </Link>
  );
}
