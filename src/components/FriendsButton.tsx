"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { listChallenges, localDay } from "@/lib/challenges";
import { listFriendships, MESSAGES_ENABLED, unreadMessageCounts } from "@/lib/friends";

/** Friends shortcut for the Today header (martyn moved Friends out of the tab bar). Badge = incoming friend requests + today's challenges + unread messages. */
export function FriendsButton() {
  const [incoming, setIncoming] = useState(0);
  useEffect(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    let live = true;
    Promise.all([listFriendships(), (MESSAGES_ENABLED ? unreadMessageCounts() : Promise.resolve({} as Record<string, number>)).catch(() => ({}) as Record<string, number>), listChallenges(1).catch(() => [])])
      .then(([rows, unread, challenges]) => {
        if (!live) return;
        const requests = rows.filter((r) => r.status === "pending" && r.direction === "incoming").length;
        const today = localDay();
        const dares = challenges.filter((c) => c.status === "pending" && c.direction === "incoming" && c.day >= today).length;
        setIncoming(requests + dares + Object.values(unread).reduce((a, n) => a + n, 0));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return (
    <Link
      href="/friends"
      aria-label={incoming ? `Friends, ${incoming} new` : "Friends"}
      className="relative grid size-11 shrink-0 place-items-center rounded-full border border-line bg-surface-2 text-muted transition active:scale-95"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20c.5-3.6 3.2-6 6.5-6s6 2.4 6.5 6" />
        <circle cx="17" cy="9" r="2.5" />
        <path d="M16.5 14.2c2.7.2 4.6 2.3 5 5.3" />
      </svg>
      {incoming > 0 && (
        <span className="num absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border-2 border-bg bg-accent px-1 text-[10px] font-bold leading-none text-accent-ink">{incoming}</span>
      )}
    </Link>
  );
}
