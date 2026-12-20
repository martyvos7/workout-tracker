"use client";
import { Avatar } from "@/components/Avatar";
import Link from "next/link";
import { useState } from "react";
import { Challenges } from "@/components/Challenges";
import { IconChat, IconChevronRight, IconTrophy } from "@/components/LineIcons";
import { Button, ConfirmButton, cx, EmptyState, ErrorState, Field, inputCls, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { type Friendship, friendsLastSeen, friendsLive, useFriendAvatars, listFriendships, removeFriendship, respondFriendRequest, sendFriendRequest, unreadMessageCounts, MESSAGES_ENABLED } from "@/lib/friends";
import { useLoad } from "@/lib/useLoad";
import { lastSeenText } from "@/lib/lastseen";
import { listChallenges, localDay, sendChallenge, syncChallengeScores } from "@/lib/challenges";

const RESULT_TEXT: Record<string, (u: string) => string> = {
  sent: (u) => `Request sent to ${u}.`,
  accepted: (u) => `You're now friends with ${u}.`,
  already_sent: (u) => `You already sent ${u} a request.`,
  already_friends: (u) => `You're already friends with ${u}.`,
};

const label = (f: Friendship) => f.username ?? "unknown";

export default function FriendsPage() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => listFriendships(), [user?.id]);
  const { data: unread } = useLoad(() => (MESSAGES_ENABLED ? unreadMessageCounts() : Promise.resolve({} as Record<string, number>)).catch(() => ({}) as Record<string, number>), [user?.id]);
  const { data: live } = useLoad(() => friendsLive().catch(() => ({}) as Awaited<ReturnType<typeof friendsLive>>), [user?.id]);
  const { data: seen } = useLoad(() => friendsLastSeen().catch(() => ({}) as Record<string, string>), [user?.id]);
  const avatars = useFriendAvatars(true);
  // Post my latest scores first so the head-to-head is current, then load challenges.
  const { data: challenges, reload: reloadChallenges } = useLoad(
    () => syncChallengeScores().catch(() => {}).then(() => listChallenges(30)),
    [user?.id],
  );
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<unknown>) => {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
      reload();
      reloadChallenges();
    }
  };

  const challenge = (f: Friendship) =>
    act(async () => {
      const r = await sendChallenge(f.friend_id);
      setMsg({ ok: true, text: r === "accepted" ? `Challenge on with ${label(f)}! Best workout score today wins.` : r === "already" ? `You already have a challenge with ${label(f)} today.` : `Challenge sent to ${label(f)}.` });
    });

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
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
      reload();
    }
  };

  const list = data ?? [];
  const today = localDay();
  const challenged = new Set((challenges ?? []).filter((c) => c.day === today).map((c) => c.friend_id));
  const incoming = list.filter((f) => f.status === "pending" && f.direction === "incoming");
  const friends = list.filter((f) => f.status === "accepted");
  const outgoing = list.filter((f) => f.status === "pending" && f.direction === "outgoing");

  return (
    <>
      <PageHeader title="Friends" subtitle="See what your friends train" back="/" />
      <div className="flex flex-col gap-7">
        <section>
          <form onSubmit={send} className="flex flex-col gap-3">
            <Field label="Add a friend">
              <input
                className={inputCls}
                placeholder="Their username"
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
              Send request
            </Button>
            {msg && (
              <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-accent" : "text-sm text-danger"}>
                {msg.text}
              </p>
            )}
            <p className="text-xs text-dim">Friends see your exercises and reps. Your weights stay private.</p>
          </form>
        </section>

        {loading && !data ? (
          <Spinner />
        ) : error && !data ? (
          <ErrorState error={error} onRetry={reload} />
        ) : list.length === 0 ? (
          <EmptyState title="No friends yet" body="Add someone by their username above." />
        ) : (
          <>
            {challenges && <Challenges list={challenges} avatars={avatars} busy={busy} act={act} />}

            {incoming.length > 0 && (
              <Section title="Requests">
                {incoming.map((f) => (
                  <li key={f.id} className="flex min-h-16 items-center gap-2 border-b border-line">
                    <span className="min-w-0 flex-1 truncate text-[16px] font-semibold">{label(f)}</span>
                    <Button size="sm" variant="primary" disabled={busy} onClick={() => act(() => respondFriendRequest(f.id, true))}>
                      Accept
                    </Button>
                    <Button size="sm" disabled={busy} onClick={() => act(() => respondFriendRequest(f.id, false))}>
                      Decline
                    </Button>
                  </li>
                ))}
              </Section>
            )}

            {friends.length > 0 && (
              <Section title="Friends">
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
                            Training now · {live[f.friend_id].name}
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
                      aria-label={`Message ${label(f)}${unread?.[f.friend_id] ? `, ${unread[f.friend_id]} unread` : ""}`}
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
                    <button
                      type="button"
                      onClick={() => challenge(f)}
                      disabled={busy || challenged.has(f.friend_id)}
                      aria-label={challenged.has(f.friend_id) ? `Already challenged ${label(f)} today` : `Challenge ${label(f)} to today`}
                      className={cx(
                        "grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 active:scale-[0.98]",
                        challenged.has(f.friend_id) ? "text-accent" : "text-muted",
                      )}
                    >
                      <IconTrophy className="size-[18px]" />
                    </button>
                    <ConfirmButton size="sm" label="Remove" confirmLabel="Confirm" onConfirm={() => act(() => removeFriendship(f.id))} />
                  </li>
                ))}
                <p className="pt-2 text-xs text-dim">Tap the trophy to challenge a friend for today. Best workout score wins: 0–100 for hitting your targets and beating your last time, so any strength level can win.</p>
              </Section>
            )}

            {outgoing.length > 0 && (
              <Section title="Sent">
                {outgoing.map((f) => (
                  <li key={f.id} className="flex min-h-16 items-center gap-3 border-b border-line">
                    <span className="min-w-0 flex-1 truncate text-[16px] font-semibold text-muted">{label(f)}</span>
                    <span className="label">Pending</span>
                    <Button size="sm" disabled={busy} onClick={() => act(() => removeFriendship(f.id))}>
                      Cancel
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
