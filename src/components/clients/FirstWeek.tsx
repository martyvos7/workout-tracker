"use client";
import { tr } from "@/lib/i18n";
import Link from "next/link";
import { useState } from "react";
import { IconCheck, IconChevronRight, IconClose } from "@/components/LineIcons";
import { cx } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { sb } from "@/lib/supabase";
import { useLoad } from "@/lib/useLoad";

/** Whether this trainer has made at least one of something. */
async function hasAny(table: "program_templates" | "checkin_forms", userId: string): Promise<boolean> {
  const r = await sb().from(table).select("id").eq("trainer_id", userId).limit(1);
  if (r.error) throw r.error;
  return (r.data ?? []).length > 0;
}

/** New trainers: four steps that tick themselves off. Gone once all are done, or when closed (the list hides it from 10 clients on). */
export function FirstWeek({ hasClients, onInvite }: { hasClients: boolean; onInvite: () => void }) {
  const { user, profile } = useAuth();
  const key = `wt-first-week:${user?.id}`;
  const [closed, setClosed] = useState(() => {
    try {
      return !!localStorage.getItem(key);
    } catch {
      return false;
    }
  });
  const { data } = useLoad(async () => {
    if (!user || closed) return null;
    const [template, form] = await Promise.all([hasAny("program_templates", user.id), hasAny("checkin_forms", user.id)]);
    return { template, form };
  }, [user?.id, closed]);
  if (closed || !data) return null;

  const steps: { title: string; body: string; done: boolean; href?: string }[] = [
    { title: tr`Add your photo and name`, body: tr`Clients see them on your invite`, done: !!profile?.avatar_url, href: "/clients/brand" },
    { title: tr`Make a template`, body: tr`Start with a ready-made program`, done: data.template, href: "/clients/templates" },
    { title: tr`Look over your check-in form`, body: tr`The questions clients answer each week`, done: data.form, href: "/clients/forms" },
    { title: tr`Invite your first client`, body: tr`Share your link or QR code`, done: hasClients },
  ];
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const close = () => {
    setClosed(true);
    try {
      localStorage.setItem(key, "1");
    } catch {}
  };

  return (
    <section className="mb-5 rounded-2xl border border-line bg-surface px-4 pb-1 pt-2">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 text-[17px] font-bold">{tr`Get set up`}</h2>
        <span className="num text-[13px] text-muted">{tr`${done} of ${steps.length} done`}</span>
        <button type="button" onClick={close} aria-label={tr`Hide these steps`} className="-mr-2 grid size-11 place-items-center rounded-full text-dim">
          <IconClose className="size-4" />
        </button>
      </div>
      <ol className="divide-y divide-line">
        {steps.map((s) => {
          const row = (
            <>
              <span aria-hidden className={cx("grid size-6 shrink-0 place-items-center rounded-full border", s.done ? "border-accent bg-accent text-accent-ink" : "border-dim")}>
                {s.done && <IconCheck className="!size-4" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cx("block text-[15px] font-semibold", s.done ? "text-dim line-through" : "text-ink")}>{s.title}</span>
                {!s.done && <span className="block text-[12.5px] text-muted">{s.body}</span>}
              </span>
              {s.done ? <span className="sr-only">{tr`Done`}</span> : <IconChevronRight className="size-4 text-dim" />}
            </>
          );
          const cls = "flex min-h-14 w-full items-center gap-3 py-2 text-left";
          return (
            <li key={s.title}>
              {s.href ? (
                <Link href={s.href} className={cls}>
                  {row}
                </Link>
              ) : (
                <button type="button" onClick={onInvite} className={cls}>
                  {row}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
