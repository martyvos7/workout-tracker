"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { listFriendships, unreadMessageCounts } from "@/lib/friends";

/** Friends shortcut for the Today header (martyn moved Friends out of the tab bar). Badge = incoming friend requests + unread messages. */
export function FriendsButton() {
  const [incoming, setIncoming] = useState(0);
  useEffect(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    let live = true;
    Promise.all([listFriendships(), unreadMessageCounts().catch(() => ({}) as Record<string, number>)])
      .then(([rows, unread]) => {
        if (!live) return;
        const requests = rows.filter((r) => r.status === "pending" && r.direction === "incoming").length;
        setIncoming(requests + Object.values(unread).reduce((a, n) => a + n, 0));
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
      className="relative grid size-11 shrink-0 place-items-center rounded-full border border-line text-muted active:scale-95"
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20c.5-3.6 3.2-6 6.5-6s6 2.4 6.5 6" />
        <circle cx="17" cy="9" r="2.5" />
        <path d="M16.5 14.2c2.7.2 4.6 2.3 5 5.3" />
      </svg>
      {incoming > 0 && (
        <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-[#ef233c] px-1 text-[10px] font-bold text-white">{incoming}</span>
      )}
    </Link>
  );
}
