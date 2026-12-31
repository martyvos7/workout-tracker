"use client";
import { tr, trText } from "@/lib/i18n";
import { Avatar } from "@/components/Avatar";
import Link from "next/link";
import { useState } from "react";
import { IconChat, IconChevronRight } from "@/components/LineIcons";
import { Button, ConfirmButton, cx, EmptyState, ErrorState, Field, inputCls, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { type Friendship, friendsLastSeen, friendsLive, useFriendAvatars, listFriendships, removeFriendship, respondFriendRequest, sendFriendRequest, unreadMessageCounts, ADD_FRIENDS_ENABLED, MESSAGES_ENABLED } from "@/lib/friends";
import { useLoad } from "@/lib/useLoad";
import { lastSeenText } from "@/lib/lastseen";

const RESULT_TEXT: Record<string, (u: string) => string> = {
  sent: (u) => tr`Request sent to ${u}.`,
  accepted: (u) => tr`You're now friends with ${u}.`,
  already_sent: (u) => tr`You already sent ${u} a request.`,
  already_friends: (u) => tr`You're already friends with ${u}.`,
};

const label = (f: Friendship) => f.username ?? tr`unknown`;

export default function FriendsPage() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => listFriendships(), [user?.id]);
  const { data: unread } = useLoad(() => (MESSAGES_ENABLED ? unreadMessageCounts() : Promise.resolve({} as Record<string, number>)).catch(() => ({}) as Record<string, number>), [user?.id]);
  const { data: live } = useLoad(() => friendsLive().catch(() => ({}) as Awaited<ReturnType<typeof friendsLive>>), [user?.id]);
  const { data: seen } = useLoad(() => friendsLastSeen().catch(() => ({}) as Record<string, string>), [user?.id]);
  const avatars = useFriendAvatars(true);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<unknown>) => {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setMsg({ ok: false, text: trText((e as Error).message) });
    } finally {
      setBusy(false);
      reload();
    }
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = name.trim().toLowerCase();
    if (!u) return;
    setMsg(null);
    setBusy(true);
    try {
      const r = await sendFriendRequest(u);
      setMsg({ ok: true, text: (RESULT_TEXT[r] ?? RESULT_TEXT.sent)(u) });
      setName("");
    } catch (err) {
      setMsg({ ok: false, text: trText((err as Error).message) });
    } finally {
      setBusy(false);
      reload();
    }
  };

  const list = data ?? [];
  const incoming = list.filter((f) => f.status === "pending" && f.direction === "incoming");
  const friends = list.filter((f) => f.status === "accepted");
  const outgoing = list.filter((f) => f.status === "pending" && f.direction === "outgoing");

  return (
    <>
      <PageHeader title={tr`Friends`} subtitle={tr`See what your friends train`} back="/" />
      <div className="flex flex-col gap-7">
        <section>
          <div className="flex flex-col gap-3">
            {ADD_FRIENDS_ENABLED ? (
              <form onSubmit={send} className="flex flex-col gap-3">
                <Field label={tr`Add a friend`}>
                  <input
                    className={inputCls}
                    placeholder={tr`Their username`}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoCapitalize="off"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    enterKeyHint="send"
                  />
                </Field>
                <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
                  {tr`Send request`}
                </Button>
              </form>
            ) : (
              <p className="text-sm text-muted">{tr`Adding new friends is paused for now.`}</p>
            )}
            {msg && (
              <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-accent" : "text-sm text-danger"}>
                {msg.text}
              </p>
            )}
            <p className="text-xs text-dim">{tr`Friends see your exercises and reps, and your scores if Workout ratings is on. Your weights stay private.`}</p>
          </div>
        </section>

        {loading && !data ? (
          <Spinner />
        ) : error && !data ? (
          <ErrorState error={error} onRetry={reload} />
        ) : list.length === 0 ? (
          <EmptyState title={tr`No friends yet`} body={ADD_FRIENDS_ENABLED ? tr`Add someone by their username above.` : undefined} />
        ) : (
          <>
            {incoming.length > 0 && (
              <Section title={tr`Requests`}>
                {incoming.map((f) => (
                  <li key={f.id} className="flex min-h-16 items-center gap-2 border-b border-line">
                    <span className="min-w-0 flex-1 truncate text-[16px] font-semibold">{label(f)}</span>
                    {ADD_FRIENDS_ENABLED && (
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => act(() => respondFriendRequest(f.id, true))}>
                        {tr`Accept`}
                      </Button>
                    )}
                    <Button size="sm" disabled={busy} onClick={() => act(() => respondFriendRequest(f.id, false))}>
                      {tr`Decline`}
                    </Button>
                  </li>
                ))}
              </Section>
            )}

            {friends.length > 0 && (
              <Section title={tr`Friends`}>
                {friends.map((f) => (
                  <li key={f.id} className="flex min-h-16 items-center gap-2 border-b border-line">
                    <Link href={`/friends/view?id=${f.friend_id}&u=${encodeURIComponent(label(f))}`} className="flex min-h-14 min-w-0 flex-1 items-center gap-2.5">
                      <Avatar src={avatars[f.friend_id]} name={label(f)} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[16px] font-semibold">{label(f)}</span>
                        {live?.[f.friend_id] && (
                          <span className="mt-0.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-accent">
                            <span className="relative flex size-2">
                              <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
                              <span className="relative inline-flex size-2 rounded-full bg-accent" />
                            </span>
                            {tr`Training now · ${live[f.friend_id].name}`}
                          </span>
                        )}
                        {!live?.[f.friend_id] && lastSeenText(seen?.[f.friend_id]) && (
                          <span className="mt-0.5 block truncate text-[12px] text-dim">{lastSeenText(seen?.[f.friend_id])}</span>
                        )}
                      </span>
                      <IconChevronRight className="size-4 text-dim" />
                    </Link>
                    {MESSAGES_ENABLED && <Link
                      href={`/friends/chat?id=${f.friend_id}&u=${encodeURIComponent(label(f))}`}
                      aria-label={tr`Message ${label(f)}${unread?.[f.friend_id] ? tr`, ${unread[f.friend_id]} unread` : ""}`}
                      className={cx(
                        "relative grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 active:scale-[0.98]",
                        unread?.[f.friend_id] ? "text-ink" : "text-muted",
                      )}
                    >
                      <IconChat className="size-[18px]" />
                      {!!unread?.[f.friend_id] && (
                        <span className="num absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full border-2 border-bg bg-accent px-1 text-[10px] font-bold text-accent-ink">{unread[f.friend_id]}</span>
                      )}
                    </Link>}
                    <ConfirmButton size="sm" label={tr`Remove`} confirmLabel={tr`Confirm`} onConfirm={() => act(() => removeFriendship(f.id))} />
                  </li>
                ))}
              </Section>
            )}

            {outgoing.length > 0 && (
              <Section title={tr`Sent`}>
                {outgoing.map((f) => (
                  <li key={f.id} className="flex min-h-16 items-center gap-3 border-b border-line">
                    <span className="min-w-0 flex-1 truncate text-[16px] font-semibold text-muted">{label(f)}</span>
                    <span className="label">{tr`Pending`}</span>
                    <Button size="sm" disabled={busy} onClick={() => act(() => removeFriendship(f.id))}>
                      {tr`Cancel`}
                    </Button>
                  </li>
                ))}
              </Section>
            )}
          </>
        )}
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="label mb-2">{title}</h2>
      <ul className="border-t border-line">{children}</ul>
    </section>
  );
}
