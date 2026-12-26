"use client";
import { tr } from "@/lib/i18n";
import Link from "next/link";
import { useState } from "react";
import { chatHref, useChatThreads } from "@/lib/trainer";
import { IconClose } from "./LineIcons";
import { PersonAvatar } from "./PersonAvatar";

const CLOSED_KEY = "wt-workout-message-closed";
const closedBefore = () => {
  try {
    return sessionStorage.getItem(CLOSED_KEY);
  } catch {
    return null;
  }
};

/** Chat previews for messages without text come from the server in English. */
function preview(body: string | null) {
  if (body === "Voice message") return tr`Voice message`;
  if (body === "Shared a workout") return tr`Shared a workout`;
  if (body === "Shared a plan day") return tr`Shared a plan day`;
  return body;
}

/**
 * "Your trainer messaged you" on the workout screen, which has no tab bar and so no unread badge.
 * Stays until the chat is opened or it's closed; a newer message brings it back.
 */
export function WorkoutMessage({ sessionId }: { sessionId: string }) {
  const thread = useChatThreads()?.find((t) => t.role === "trainer" && t.unread > 0);
  const [closed, setClosed] = useState(closedBefore);
  if (!thread) return null;
  const message = `${thread.other_id}:${thread.last_at}`;
  if (closed === message) return null;
  const close = () => {
    setClosed(message);
    try {
      sessionStorage.setItem(CLOSED_KEY, message);
    } catch {}
  };
  return (
    <div role="status" className="flex animate-[pop_.25s_ease-out] items-center border-b border-line bg-surface-2 pl-4 pr-1">
      <Link href={`${chatHref(thread.other_id, thread.username)}&workout=${encodeURIComponent(sessionId)}`} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2 active:opacity-70">
        <PersonAvatar id={thread.other_id} role="trainer" name={thread.username} size={38} />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[14px] font-bold text-ink">{thread.username}</span>
          <span className="mt-0.5 block truncate text-[13px] text-muted">{(!thread.last_mine && preview(thread.last_body)) || tr`Message`}</span>
        </span>
        <span aria-label={tr`${thread.unread} unread`} className="num grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-accent-ink">
          {thread.unread}
        </span>
      </Link>
      <button type="button" onClick={close} aria-label={tr`Close`} className="grid size-11 shrink-0 place-items-center rounded-full text-muted active:text-ink">
        <IconClose className="size-4" />
      </button>
    </div>
  );
}
