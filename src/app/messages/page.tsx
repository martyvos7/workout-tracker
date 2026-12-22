"use client";
import { tr, locale } from "@/lib/i18n";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { IconChevronRight } from "@/components/LineIcons";
import { cx, EmptyState, LinkButton, PageHeader, Spinner } from "@/components/ui";
import { chatHref, useChatThreads } from "@/lib/trainer";

function when(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (new Date().toDateString() === d.toDateString()) return d.toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });
  if (days < 7) return d.toLocaleDateString(locale(), { weekday: "short" });
  return d.toLocaleDateString(locale(), { day: "numeric", month: "short" });
}

/** Trainer inbox: one row per client, newest conversation first. */
export default function MessagesPage() {
  const threads = useChatThreads(8000);
  const unread = (threads ?? []).reduce((a, t) => a + t.unread, 0);

  return (
    <>
      <PageHeader title={tr`Messages`} subtitle={threads ? (unread ? tr`${unread} unread` : tr`Chat with your clients`) : undefined} />
      {threads === null ? (
        <Spinner />
      ) : threads.length === 0 ? (
        <EmptyState
          title={tr`No clients to message yet`}
          body={tr`Add a client and you can message them here. Messages are only between you and your clients.`}
          action={
            <LinkButton href="/clients" variant="primary">
              {tr`Go to Clients`}
            </LinkButton>
          }
        />
      ) : (
        <ul className="border-t border-line">
          {threads.map((t) => (
            <li key={t.other_id} className="border-b border-line">
              <Link href={chatHref(t.other_id, t.username)} className="flex min-h-[72px] items-center gap-3">
                <Avatar src={t.avatar_url} name={t.username} size={44} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className={cx("min-w-0 flex-1 truncate text-[16px] text-ink", t.unread ? "font-bold" : "font-semibold")}>{t.username}</span>
                    {t.last_at && <span className="num shrink-0 text-[12px] text-dim">{when(t.last_at)}</span>}
                  </span>
                  <span className={cx("mt-0.5 block truncate text-[13px]", t.unread ? "font-semibold text-ink" : "text-muted")}>
                    {t.last_body ? `${t.last_mine ? tr`You: ` : ""}${t.last_body === "Voice message" ? tr`Voice message` : t.last_body}` : tr`No messages yet`}
                  </span>
                </span>
                {t.unread > 0 ? (
                  <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-accent-ink">{t.unread}</span>
                ) : (
                  <IconChevronRight className="size-4 text-dim" />
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
