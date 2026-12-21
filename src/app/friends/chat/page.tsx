"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { IconChevronLeft, IconHeart, IconSend } from "@/components/LineIcons";
import { Avatar } from "@/components/Avatar";
import { cx, ErrorState, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { clearTyping, friendTyping, getChat, markChatRead, sendChatMessage, setTyping, toggleMessageHeart, type ChatMessage } from "@/lib/friends";
import { chatThreads, type ChatThread } from "@/lib/trainer";

/** Trainer <-> client chat (friends can't message any more, martyn 2026-12-21). */
export default function ChatPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Chat />
    </Suspense>
  );
}

const POLL_MS = 2500;
const TYPING_BEAT_MS = 2500;

function timeLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function Chat() {
  const params = useSearchParams();
  const id = params.get("id") ?? "";
  const username = params.get("u") || "Friend";
  const { user, profile } = useAuth();
  const [thread, setThread] = useState<ChatThread | null>(null);
  useEffect(() => {
    chatThreads().then((t) => setThread(t.find((x) => x.other_id === id) ?? null), () => {});
  }, [id]);
  const back = profile?.trainer_mode ? "/messages" : "/";
  const [msgs, setMsgs] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);
  const lastTap = useRef<{ id: string; t: number }>({ id: "", t: 0 });
  const [popId, setPopId] = useState<string | null>(null);
  const [theyTyping, setTheyTyping] = useState(false);
  const lastBeat = useRef(0);

  // Double-tap a bubble to heart / un-heart it. Optimistic; reverts if the server refuses.
  const heart = async (m: ChatMessage) => {
    const flip = (on: boolean) => setMsgs((cur) => cur?.map((x) => (x.id === m.id ? { ...x, hearted_by_me: on } : x)) ?? cur);
    const next = !m.hearted_by_me;
    flip(next);
    if (next) {
      setPopId(m.id);
      setTimeout(() => setPopId((p) => (p === m.id ? null : p)), 700);
    }
    try {
      await toggleMessageHeart(m.id);
    } catch {
      flip(!next);
    }
  };
  const onTap = (m: ChatMessage) => {
    const now = Date.now();
    if (lastTap.current.id === m.id && now - lastTap.current.t < 350) {
      lastTap.current = { id: "", t: 0 };
      void heart(m);
    } else lastTap.current = { id: m.id, t: now };
  };

  const load = useCallback(async () => {
    if (!id || !navigator.onLine) return;
    try {
      const [m, typing] = await Promise.all([getChat(id), friendTyping(id).catch(() => false)]);
      setMsgs(m);
      setTheyTyping(typing);
      setError(null);
      if (m.some((x) => !x.mine && !x.read_at)) void markChatRead(id).catch(() => {});
    } catch (e) {
      setError(e as Error);
    }
  }, [id]);

  useEffect(() => {
    if (!user) return;
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    const onVis = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load, user]);

  useEffect(() => {
    const n = (msgs?.length ?? 0) + (theyTyping ? 1 : 0);
    if (n !== lastCount.current) {
      bottom.current?.scrollIntoView({ block: "end" });
      lastCount.current = n;
    }
  }, [msgs, theyTyping]);

  const onType = (v: string) => {
    setText(v);
    const now = Date.now();
    if (v.trim() && now - lastBeat.current > TYPING_BEAT_MS) {
      lastBeat.current = now;
      void setTyping(id).catch(() => {});
    } else if (!v.trim() && lastBeat.current) {
      lastBeat.current = 0;
      void clearTyping(id).catch(() => {});
    }
  };

  // Last message I sent gets the iMessage-style receipt underneath.
  const lastMineId = msgs ? [...msgs].reverse().find((m) => m.mine)?.id : undefined;
  const receipt = (m: ChatMessage) =>
    m.read_at ? `Read ${new Date(m.read_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : m.delivered_at ? "Delivered" : "Sent";

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setSendErr(null);
    lastBeat.current = 0;
    try {
      void clearTyping(id).catch(() => {});
      await sendChatMessage(id, body);
      setText("");
      await load();
    } catch (err) {
      setSendErr((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="pt-safe sticky top-0 z-20 -mx-4 border-b border-line bg-bg px-4">
        <div className="flex min-h-16 items-center gap-2 py-2">
          <Link href={back} aria-label="Back" className="-ml-2 grid size-11 place-items-center rounded-full text-muted hover:bg-surface-2">
            <IconChevronLeft className="size-6" />
          </Link>
          {id && <Avatar src={thread?.avatar_url} name={username} size={34} />}
          <h1 className="min-w-0 flex-1 truncate text-[22px] font-bold tracking-[-0.02em]">{username}</h1>
          {thread?.role === "client" && (
            <Link href={`/clients/view?id=${id}`} className="shrink-0 rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm font-semibold text-muted">
              Client
            </Link>
          )}
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-1.5 py-4">
        {msgs === null && !error ? (
          <Spinner />
        ) : error && !msgs ? (
          <ErrorState error={error} onRetry={load} />
        ) : msgs && msgs.length === 0 ? (
          <p className="mt-10 text-center text-muted">No messages yet. Say hi to {username}.</p>
        ) : (
          msgs?.map((m, i) => {
            const prev = msgs[i - 1];
            const showTime = !prev || new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() > 10 * 60 * 1000;
            return (
              <div key={m.id} className="flex flex-col">
                {showTime && <p className="label num my-3 text-center">{timeLabel(m.created_at)}</p>}
                <div className={cx("relative max-w-[80%]", m.mine ? "self-end" : "self-start", (m.hearted_by_me || m.hearted_by_them) && "mb-3")}>
                  <p
                    onClick={() => onTap(m)}
                    style={{ touchAction: "manipulation", WebkitUserSelect: "none", userSelect: "none" }}
                    aria-label={`${m.body}. Double-tap to ${m.hearted_by_me ? "remove heart" : "heart"}.`}
                    className={cx(
                      "cursor-pointer whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-[15px] leading-snug",
                      m.mine ? "rounded-br-md bg-accent text-accent-ink" : "rounded-bl-md border border-line bg-surface-2 text-ink",
                    )}
                  >
                    {m.body}
                  </p>
                  {popId === m.id && (
                    <span aria-hidden className="pointer-events-none absolute inset-0 grid animate-[heartpop_.7s_ease-out_forwards] place-items-center text-accent">
                      <IconHeart filled className="size-10 drop-shadow-[0_2px_8px_rgba(0,0,0,0.5)]" />
                    </span>
                  )}
                  {(m.hearted_by_me || m.hearted_by_them) && (
                    <span
                      aria-label={m.hearted_by_me && m.hearted_by_them ? "Hearted by you both" : m.hearted_by_me ? "You hearted this" : "They hearted this"}
                      className={cx(
                        "absolute -bottom-3 flex items-center rounded-full border-2 border-bg bg-surface-2 px-1.5 py-0.5 text-xs leading-none text-accent",
                        m.mine ? "left-2" : "right-2",
                      )}
                    >
                      <IconHeart filled className="size-3" />
                      {m.hearted_by_me && m.hearted_by_them && <span className="num ml-0.5 text-[10px] font-bold text-muted">2</span>}
                    </span>
                  )}
                </div>
                {m.id === lastMineId && (
                  <p className={cx("mr-1 mt-1 self-end text-[11px] font-medium", m.read_at ? "text-muted" : "text-dim")} aria-live="polite">
                    {receipt(m)}
                  </p>
                )}
              </div>
            );
          })
        )}
        {theyTyping && (
          <div className="mt-1 flex self-start" aria-live="polite" aria-label={`${username} is typing`}>
            <div className="flex items-center gap-1 rounded-2xl rounded-bl-md border border-line bg-surface-2 px-4 py-3.5">
              {[0, 1, 2].map((i) => (
                <span key={i} className="size-1.5 animate-[typing_1.2s_ease-in-out_infinite] rounded-full bg-muted" style={{ animationDelay: `${i * 0.15}s` }} />
              ))}
            </div>
          </div>
        )}
        <div ref={bottom} />
      </div>

      <form onSubmit={send} className="pb-safe sticky bottom-0 -mx-4 border-t border-line bg-bg px-4 pt-2">
        {sendErr && (
          <p role="alert" className="pb-1 text-sm text-danger">
            {sendErr}
          </p>
        )}
        <div className="flex items-end gap-2 pb-2">
          <textarea
            value={text}
            onChange={(e) => onType(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !("ontouchstart" in window)) {
                e.preventDefault();
                void send(e);
              }
            }}
            rows={1}
            maxLength={1000}
            placeholder={`Message ${username}`}
            aria-label={`Message ${username}`}
            className="max-h-32 min-h-11 flex-1 resize-none rounded-2xl border border-line bg-surface-2 px-4 py-2.5 text-base text-ink outline-none placeholder:text-dim focus:border-accent"
          />
          <button type="submit" disabled={!text.trim() || sending} aria-label="Send" className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink disabled:opacity-40">
            <IconSend className="size-5" />
          </button>
        </div>
      </form>
    </div>
  );
}
