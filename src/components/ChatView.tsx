"use client";
import { tr, trText, locale } from "@/lib/i18n";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { IconChevronLeft, IconChevronRight, IconClose, IconHeart, IconPlus, IconSend } from "@/components/LineIcons";
import { Avatar } from "@/components/Avatar";
import { Button, cx, ErrorState, Segmented, Sheet, Spinner } from "@/components/ui";
import { MicButton, RecordingBar, useVoiceRecorder, VoiceBubble } from "@/components/VoiceMessage";
import { useAuth } from "@/lib/auth";
import { chatDays, chatWorkouts, clearTyping, type ChatDay, friendTyping, getChat, markChatRead, sendChatMessage, setTyping, toggleMessageHeart, unsendMessage, type ChatMessage, type ChatWorkout } from "@/lib/friends";
import { clock } from "@/lib/voice";
import { loadVoiceUrls } from "@/lib/voice-data";
import { listClients, refreshChatThreads, setActiveClient, useChatThreads } from "@/lib/trainer";

function workoutDate(iso: string) {
  return new Date(iso).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" });
}

const POLL_MS = 2500;
const TYPING_BEAT_MS = 2500;
const HOLD_MS = 450;

function timeLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString(locale(), { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });
}

/** Letting go after a long press isn't a tap: not on the bubble, nor on the sheet that just opened under the finger. */
function swallowRelease() {
  const stop = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
  const done = () => setTimeout(() => window.removeEventListener("click", stop, true), 100);
  window.addEventListener("click", stop, { capture: true, once: true });
  window.addEventListener("pointerup", done, { once: true });
  window.addEventListener("pointercancel", done, { once: true });
}

/** One-to-one chat (trainer <-> client). `embedded`: no own header, composer sits above the tab bar. */
export function ChatView({ id, username, embedded = false }: { id: string; username: string; embedded?: boolean }) {
  const { user, profile } = useAuth();
  const thread = useChatThreads()?.find((x) => x.other_id === id) ?? null;
  const back = profile?.is_trainer && profile?.trainer_mode ? "/messages" : "/trainer";
  const [msgs, setMsgs] = useState<ChatMessage[] | null>(null);
  const router = useRouter();
  const [attach, setAttach] = useState<{ kind: "workout"; w: ChatWorkout } | { kind: "day"; d: ChatDay } | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickTab, setPickTab] = useState<"workouts" | "days">("workouts");
  const [workouts, setWorkouts] = useState<ChatWorkout[] | null>(null);
  const [days, setDays] = useState<ChatDay[] | null>(null);
  const openPicker = () => {
    setPicking(true);
    setWorkouts(null);
    setDays(null);
    chatWorkouts(id).then(setWorkouts, () => setWorkouts([]));
    chatDays(id).then(setDays, () => setDays([]));
  };
  // Open a referenced workout: a trainer views it as their client, a client opens their own history.
  const openRef = async (href: string) => {
    if (thread?.role === "client") {
      if (!profile?.is_trainer || !profile?.trainer_mode) return;
      const c = (await listClients().catch(() => [])).find((x) => x.client_id === id);
      setActiveClient({ id, username: c?.username ?? username, gender: c?.gender ?? null });
    }
    router.push(href);
  };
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
  // Trainers can unsend their own messages: press and hold a bubble (or right-click it).
  const canUnsend = (m: ChatMessage) => m.mine && thread?.role === "client";
  const [picked, setPicked] = useState<ChatMessage | null>(null);
  const [unsending, setUnsending] = useState(false);
  const [unsendErr, setUnsendErr] = useState<string | null>(null);
  const unsent = useRef(new Set<string>());
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const closePicked = useCallback(() => setPicked(null), []);
  const pick = (m: ChatMessage) => {
    setUnsendErr(null);
    setPicked(m);
  };
  const endHold = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = null;
  };
  const holdHandlers = (m: ChatMessage) =>
    canUnsend(m)
      ? {
          onPointerDown: (e: React.PointerEvent) => {
            endHold();
            // Dragging the position bar of a voice message isn't a press.
            if (e.button !== 0 || (e.target as HTMLElement).tagName === "INPUT") return;
            hold.current = {
              x: e.clientX,
              y: e.clientY,
              timer: setTimeout(() => {
                swallowRelease();
                pick(m);
              }, HOLD_MS),
            };
          },
          onPointerMove: (e: React.PointerEvent) => {
            if (hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 10) endHold();
          },
          onPointerUp: endHold,
          onPointerCancel: endHold,
          onPointerLeave: endHold,
          onContextMenu: (e: React.MouseEvent) => {
            e.preventDefault();
            endHold();
            pick(m);
          },
        }
      : {};
  const unsend = async () => {
    if (!picked || unsending) return;
    setUnsending(true);
    setUnsendErr(null);
    try {
      await unsendMessage(picked.id);
      unsent.current.add(picked.id);
      setMsgs((cur) => cur?.filter((x) => x.id !== picked.id) ?? cur);
      setPicked(null);
      void refreshChatThreads();
    } catch (e) {
      setUnsendErr(trText((e as Error).message));
    } finally {
      setUnsending(false);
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
      const [all, typing] = await Promise.all([getChat(id), friendTyping(id).catch(() => false)]);
      // An answer that was already on its way still has a message unsent meanwhile.
      const m = all.filter((x) => !unsent.current.has(x.id));
      // Polled every few seconds: only redraw when something changed.
      setMsgs((cur) => (cur && JSON.stringify(cur) === JSON.stringify(m) ? cur : m));
      setTheyTyping(typing);
      setError(null);
      if (m.some((x) => !x.mine && !x.read_at)) void markChatRead(id).then(refreshChatThreads, () => {});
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
    // Not when a message is unsent: the rest stays where it is.
    if (n > lastCount.current) bottom.current?.scrollIntoView({ block: "end" });
    lastCount.current = n;
  }, [msgs, theyTyping]);

  // Have the links ready so a tap plays straight away.
  useEffect(() => {
    const paths = msgs?.flatMap((m) => m.voice_path ?? []) ?? [];
    if (paths.length) void loadVoiceUrls(paths).catch(() => {});
  }, [msgs]);
  const voice = useVoiceRecorder(user?.id, id, load);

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
    m.read_at ? tr`Read ${new Date(m.read_at).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" })}` : m.delivered_at ? tr`Delivered` : tr`Sent`;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if ((!body && !attach) || sending) return;
    setSending(true);
    setSendErr(null);
    lastBeat.current = 0;
    try {
      void clearTyping(id).catch(() => {});
      await sendChatMessage(id, body, attach?.kind === "workout" ? { sessionId: attach.w.session_id } : attach?.kind === "day" ? { dayId: attach.d.day_id } : undefined);
      setText("");
      setAttach(null);
      await load();
    } catch (err) {
      setSendErr(trText((err as Error).message));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={cx("flex flex-col", !embedded && "min-h-dvh")}>
      {!embedded && (
      <header className="pt-safe sticky top-0 z-20 -mx-4 border-b border-line bg-bg px-4">
        <div className="flex min-h-16 items-center gap-2 py-2">
          <Link href={back} aria-label={tr`Back`} className="-ml-2 grid size-11 place-items-center rounded-full text-muted hover:bg-surface-2">
            <IconChevronLeft className="size-6" />
          </Link>
          {id && <Avatar src={thread?.avatar_url} name={username} size={34} />}
          <h1 className="min-w-0 flex-1 truncate text-[22px] font-bold tracking-[-0.02em]">{username}</h1>
          {thread?.role === "client" && (
            <Link href={`/clients/view?id=${id}`} className="shrink-0 rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm font-semibold text-muted">
              {tr`Client`}
            </Link>
          )}
        </div>
      </header>
      )}

      <div className="flex flex-1 flex-col gap-1.5 py-4">
        {msgs === null && !error ? (
          <Spinner />
        ) : error && !msgs ? (
          <ErrorState error={error} onRetry={load} />
        ) : msgs && msgs.length === 0 ? (
          <p className="mt-10 text-center text-muted">{tr`No messages yet. Say hi to ${username}.`}</p>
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
                    {...holdHandlers(m)}
                    style={{ touchAction: "manipulation", WebkitUserSelect: "none", userSelect: "none", WebkitTouchCallout: "none" }}
                    aria-label={`${m.body ?? (m.ref_name ? tr`Workout: ${m.ref_name}` : m.ref_day_name ? tr`Plan day: ${m.ref_day_name}` : m.voice_path ? tr`Voice message` : tr`Message`)}. ${m.hearted_by_me ? tr`Double-tap to remove heart.` : tr`Double-tap to heart.`}`}
                    className={cx(
                      "cursor-pointer whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-[15px] leading-snug",
                      m.mine ? "rounded-br-md bg-accent text-accent-ink" : "rounded-bl-md border border-line bg-surface-2 text-ink",
                    )}
                  >
                    {m.voice_path ? (
                      <VoiceBubble path={m.voice_path} seconds={m.voice_seconds ?? 1} mine={m.mine} />
                    ) : m.ref_session_id ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openRef(`/history/session?id=${m.ref_session_id}`);
                        }}
                        className={cx(
                          "-mx-1.5 flex w-[calc(100%+0.75rem)] min-w-52 items-center gap-3 rounded-xl px-3 py-2.5 text-left",
                          m.mine ? "bg-black/15" : "bg-surface",
                          m.body && "mb-1.5",
                        )}
                      >
                        <span className="min-w-0 flex-1 leading-tight">
                          <span className={cx("block text-[10.5px] font-semibold uppercase tracking-[0.08em]", m.mine ? "text-accent-ink/80" : "text-accent")}>{tr`Workout`}</span>
                          <span className="block truncate text-[15px] font-bold">{m.ref_name}</span>
                          <span className={cx("num block text-[12.5px]", m.mine ? "text-accent-ink/80" : "text-muted")}>
                            {tr`${workoutDate(m.ref_started_at!)} · ${m.ref_exercise_count} exercises · ${m.ref_set_count} sets`}
                          </span>
                        </span>
                        <IconChevronRight className="size-4 opacity-70" />
                      </button>
                    ) : m.ref_day_id ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openRef(`/plan/day?id=${m.ref_day_id}`);
                        }}
                        className={cx(
                          "-mx-1.5 flex w-[calc(100%+0.75rem)] min-w-52 items-center gap-3 rounded-xl px-3 py-2.5 text-left",
                          m.mine ? "bg-black/15" : "bg-surface",
                          m.body && "mb-1.5",
                        )}
                      >
                        <span className="min-w-0 flex-1 leading-tight">
                          <span className={cx("block text-[10.5px] font-semibold uppercase tracking-[0.08em]", m.mine ? "text-accent-ink/80" : "text-accent")}>{tr`Plan day`}</span>
                          <span className="block truncate text-[15px] font-bold">{m.ref_day_name}</span>
                          <span className={cx("num block text-[12.5px]", m.mine ? "text-accent-ink/80" : "text-muted")}>
                            {tr`${m.ref_split_name} · ${m.ref_day_exercise_count} exercises`}
                          </span>
                        </span>
                        <IconChevronRight className="size-4 opacity-70" />
                      </button>
                    ) : (
                      !m.body && <span className="italic opacity-70">{tr`No longer available`}</span>
                    )}
                    {m.body}
                  </p>
                  {canUnsend(m) && (
                    <button type="button" onClick={() => pick(m)} className="sr-only">
                      {tr`Unsend message`}
                    </button>
                  )}
                  {popId === m.id && (
                    <span aria-hidden className="pointer-events-none absolute inset-0 grid animate-[heartpop_.7s_ease-out_forwards] place-items-center text-accent">
                      <IconHeart filled className="size-10 drop-shadow-[0_2px_8px_rgba(0,0,0,0.5)]" />
                    </span>
                  )}
                  {(m.hearted_by_me || m.hearted_by_them) && (
                    <span
                      aria-label={m.hearted_by_me && m.hearted_by_them ? tr`Hearted by you both` : m.hearted_by_me ? tr`You hearted this` : tr`They hearted this`}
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
          <div className="mt-1 flex self-start" aria-live="polite" aria-label={tr`${username} is typing`}>
            <div className="flex items-center gap-1 rounded-2xl rounded-bl-md border border-line bg-surface-2 px-4 py-3.5">
              {[0, 1, 2].map((i) => (
                <span key={i} className="size-1.5 animate-[typing_1.2s_ease-in-out_infinite] rounded-full bg-muted" style={{ animationDelay: `${i * 0.15}s` }} />
              ))}
            </div>
          </div>
        )}
        <div ref={bottom} />
      </div>

      <form
        onSubmit={send}
        className={cx("sticky -mx-4 border-t border-line bg-bg px-4 pt-2", embedded ? "bottom-[calc(4rem+env(safe-area-inset-bottom))]" : "pb-safe bottom-0")}
      >
        {(sendErr || voice.error) && (
          <p role="alert" className="pb-1 text-sm text-danger">
            {sendErr || voice.error}
          </p>
        )}
        {attach && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2">
            <span className="min-w-0 flex-1 leading-tight">
              <span className="label !text-accent">{attach.kind === "workout" ? tr`Workout` : tr`Plan day`}</span>
              <span className="block truncate text-sm font-semibold text-ink">
                {attach.kind === "workout" ? attach.w.name : attach.d.day_name}{" "}
                <span className="num font-normal text-muted">· {attach.kind === "workout" ? workoutDate(attach.w.started_at) : attach.d.split_name}</span>
              </span>
            </span>
            <button type="button" onClick={() => setAttach(null)} aria-label={tr`Remove attachment`} className="grid size-9 place-items-center rounded-full text-muted hover:bg-surface">
              <IconClose className="size-4" />
            </button>
          </div>
        )}
        {voice.phase === "recording" || voice.phase === "ready" || voice.phase === "sending" ? (
          <RecordingBar voice={voice} />
        ) : (
        <div className="flex items-end gap-2 pb-2">
          <button type="button" onClick={openPicker} aria-label={tr`Share a workout or plan day`} className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-muted">
            <IconPlus className="size-5" />
          </button>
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
            placeholder={tr`Message ${username}`}
            aria-label={tr`Message ${username}`}
            className="max-h-32 min-h-11 flex-1 resize-none rounded-2xl border border-line bg-surface-2 px-4 py-2.5 text-base text-ink outline-none placeholder:text-dim focus:border-accent"
          />
          {!text.trim() && !attach && !sending ? (
            <MicButton
              disabled={voice.phase === "starting"}
              onClick={() => {
                setSendErr(null);
                void voice.start();
              }}
            />
          ) : (
          <button type="submit" disabled={(!text.trim() && !attach) || sending} aria-label={tr`Send`} className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink disabled:opacity-40">
            <IconSend className="size-5" />
          </button>
          )}
        </div>
        )}
      </form>

      <Sheet open={!!picked} onClose={closePicked} title={tr`Unsend message`}>
        {picked && (
          <>
            <p className="line-clamp-3 whitespace-pre-wrap break-words rounded-2xl bg-surface-2 px-4 py-2.5 text-[15px] text-ink">
              {picked.voice_path ? `${tr`Voice message`} · ${clock(picked.voice_seconds ?? 1)}` : (picked.body ?? picked.ref_name ?? picked.ref_day_name ?? tr`No longer available`)}
            </p>
            <p className="my-3 text-sm text-muted">{tr`It disappears for you and ${username}. They may have seen it already.`}</p>
            {unsendErr && (
              <p role="alert" className="mb-3 text-sm text-danger">
                {unsendErr}
              </p>
            )}
            <Button variant="danger" size="lg" className="w-full" disabled={unsending} onClick={() => void unsend()}>
              {unsending ? tr`Unsending…` : tr`Unsend`}
            </Button>
          </>
        )}
      </Sheet>

      <Sheet open={picking} onClose={() => setPicking(false)} title={tr`Share`}>
        <div className="mb-3">
          <Segmented
            label={tr`What to share`}
            value={pickTab}
            onChange={setPickTab}
            options={[
              { value: "workouts", label: tr`Workouts` },
              { value: "days", label: tr`Plan days` },
            ]}
          />
        </div>
        {pickTab === "days" ? (
          days === null ? (
            <Spinner />
          ) : days.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">{tr`No plan days yet.`}</p>
          ) : (
            <ul className="border-t border-line">
              {days.map((d) => (
                <li key={d.day_id} className="border-b border-line">
                  <button
                    type="button"
                    onClick={() => {
                      setAttach({ kind: "day", d });
                      setPicking(false);
                    }}
                    className="flex min-h-16 w-full items-center gap-3 text-left"
                  >
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate font-semibold text-ink">{d.day_name}</span>
                      <span className="num text-[12.5px] text-muted">
                        {tr`${d.split_name} · ${d.exercise_count} exercises`}
                      </span>
                    </span>
                    <IconPlus className="size-4 text-dim" />
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : workouts === null ? (
          <Spinner />
        ) : workouts.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">{tr`No workouts logged yet.`}</p>
        ) : (
          <ul className="border-t border-line">
            {workouts.map((w) => (
              <li key={w.session_id} className="border-b border-line">
                <button
                  type="button"
                  onClick={() => {
                    setAttach({ kind: "workout", w });
                    setPicking(false);
                  }}
                  className="flex min-h-16 w-full items-center gap-3 text-left"
                >
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate font-semibold text-ink">{w.name}</span>
                    <span className="num text-[12.5px] text-muted">
                      {tr`${workoutDate(w.started_at)} · ${w.exercise_count} exercises · ${w.set_count} sets`}
                    </span>
                  </span>
                  <IconPlus className="size-4 text-dim" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Sheet>
    </div>
  );
}
