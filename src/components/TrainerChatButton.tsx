"use client";
import Link from "next/link";
import { chatHref, useChatThreads } from "@/lib/trainer";

/** Personal mode, Today header: chat with my trainer (only shown when I have one). Badge = unread. */
export function TrainerChatButton() {
  const threads = useChatThreads();
  const trainer = threads?.find((t) => t.role === "trainer");
  if (!trainer) return null;
  return (
    <Link
      href={chatHref(trainer.other_id, trainer.username)}
      aria-label={trainer.unread ? `Message ${trainer.username}, ${trainer.unread} unread` : `Message ${trainer.username}`}
      className="relative grid size-11 shrink-0 place-items-center rounded-full border border-line bg-surface-2 text-muted transition active:scale-95"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l.9-4.4A8 8 0 1 1 20 12z" />
      </svg>
      {trainer.unread > 0 && (
        <span className="num absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border-2 border-bg bg-accent px-1 text-[10px] font-bold leading-none text-accent-ink">{trainer.unread}</span>
      )}
    </Link>
  );
}
