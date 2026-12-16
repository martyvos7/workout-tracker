"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, ConfirmButton, cx, EmptyState, ErrorState, Field, inputCls, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { type Friendship, listFriendships, removeFriendship, respondFriendRequest, sendFriendRequest, unreadMessageCounts } from "@/lib/friends";
import { useLoad } from "@/lib/useLoad";

const RESULT_TEXT: Record<string, (u: string) => string> = {
  sent: (u) => `Request sent to ${u}.`,
  accepted: (u) => `You're now friends with ${u}.`,
  already_sent: (u) => `You already sent ${u} a request.`,
  already_friends: (u) => `You're already friends with ${u}.`,
};

export default function FriendsPage() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => listFriendships(), [user?.id]);
  const { data: unread } = useLoad(() => unreadMessageCounts().catch(() => ({}) as Record<string, number>), [user?.id]);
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
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
      reload();
    }
  };

  const list = data ?? [];
  const incoming = list.filter((f) => f.status === "pending" && f.direction === "incoming");
  const friends = list.filter((f) => f.status === "accepted");
  const outgoing = list.filter((f) => f.status === "pending" && f.direction === "outgoing");
  const label = (f: Friendship) => f.username ?? "unknown";

  return (
    <>
      <PageHeader title="Friends" subtitle="See what your friends train" back="/" />
      <div className="flex flex-col gap-4">
        <Card>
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
            <p className="text-xs text-muted">Friends see your exercises and reps. Your weights stay private.</p>
          </form>
        </Card>

        {loading && !data ? (
          <Spinner />
        ) : error && !data ? (
          <ErrorState error={error} onRetry={reload} />
        ) : list.length === 0 ? (
          <EmptyState title="No friends yet" body="Add someone by their username above." />
        ) : (
          <>
            {incoming.length > 0 && (
              <Section title="Requests">
                {incoming.map((f) => (
                  <Card key={f.id} className="flex items-center gap-2 p-3">
                    <span className="min-w-0 flex-1 truncate font-bold">{label(f)}</span>
                    <Button size="sm" variant="primary" disabled={busy} onClick={() => act(() => respondFriendRequest(f.id, true))}>
                      Accept
                    </Button>
                    <Button size="sm" disabled={busy} onClick={() => act(() => respondFriendRequest(f.id, false))}>
                      Decline
                    </Button>
                  </Card>
                ))}
              </Section>
            )}

            {friends.length > 0 && (
              <Section title="Friends">
                {friends.map((f) => (
                  <Card key={f.id} className="flex items-center gap-2 p-2">
                    <Link href={`/friends/view?id=${f.friend_id}&u=${encodeURIComponent(label(f))}`} className="flex min-h-12 min-w-0 flex-1 items-center gap-2 px-2">
                      <span className="min-w-0 flex-1 truncate font-bold">{label(f)}</span>
                      <span className="text-xl text-muted" aria-hidden>
                        ›
                      </span>
                    </Link>
                    <Link
                      href={`/friends/chat?id=${f.friend_id}&u=${encodeURIComponent(label(f))}`}
                      aria-label={`Message ${label(f)}${unread?.[f.friend_id] ? `, ${unread[f.friend_id]} unread` : ""}`}
                      className="relative grid min-h-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#ff6b5e] to-[#c1121f] px-4 text-sm font-bold text-white active:scale-95"
                    >
                      Message
                      {!!unread?.[f.friend_id] && (
                        <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full border-2 border-surface bg-white px-1 text-[10px] font-bold text-[#c1121f]">{unread[f.friend_id]}</span>
                      )}
                    </Link>
                    <ConfirmButton size="sm" label="Remove" confirmLabel="Confirm" onConfirm={() => act(() => removeFriendship(f.id))} />
                  </Card>
                ))}
              </Section>
            )}

            {outgoing.length > 0 && (
              <Section title="Sent">
                {outgoing.map((f) => (
                  <Card key={f.id} className="flex items-center gap-2 p-3">
                    <span className="min-w-0 flex-1 truncate font-bold">{label(f)}</span>
                    <span className="text-xs text-muted">Pending</span>
                    <Button size="sm" disabled={busy} onClick={() => act(() => removeFriendship(f.id))}>
                      Cancel
                    </Button>
                  </Card>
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
    <section className="flex flex-col gap-2">
      <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h2>
      {children}
    </section>
  );
}
