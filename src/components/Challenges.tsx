"use client";
import { Avatar } from "@/components/Avatar";
import { Button, cx } from "@/components/ui";
import { cancelChallenge, type Challenge, localDay, outcome, respondChallenge } from "@/lib/challenges";
import { fmtDate } from "@/lib/dates";

const OUT: Record<string, { text: string; cls: string }> = {
  win: { text: "Won", cls: "text-accent" },
  loss: { text: "Lost", cls: "text-dim" },
  draw: { text: "Draw", cls: "text-muted" },
};

/** Today's head-to-heads (accept/decline/cancel) and recent results with a record per friend. */
export function Challenges({ list, avatars, busy, act }: { list: Challenge[]; avatars: Record<string, string>; busy: boolean; act: (fn: () => Promise<unknown>) => void }) {
  const today = localDay();
  // Live = today's; results = accepted challenges from finished days. Unanswered old ones just lapse.
  const live = list.filter((c) => c.day >= today);
  const results = list.filter((c) => c.status === "accepted" && c.day < today);
  if (!live.length && !results.length) return null;

  const record = new Map<string, { name: string; w: number; l: number; d: number }>();
  for (const c of results) {
    const r = record.get(c.friend_id) ?? { name: c.username ?? "friend", w: 0, l: 0, d: 0 };
    const o = outcome(c, today);
    if (o === "win") r.w++;
    else if (o === "loss") r.l++;
    else r.d++;
    record.set(c.friend_id, r);
  }

  return (
    <>
      {live.length > 0 && (
        <section>
          <h2 className="label mb-2">Today&apos;s challenges</h2>
          <ul className="border-t border-line">
            {live.map((c) => {
              const name = c.username ?? "friend";
              if (c.status === "pending")
                return (
                  <li key={c.id} className="flex min-h-16 items-center gap-2.5 border-b border-line">
                    <Avatar src={avatars[c.friend_id]} name={name} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold">{name}</span>
                      <span className="block text-[12.5px] text-dim">{c.direction === "incoming" ? "Challenged you to today" : "Waiting for them to accept"}</span>
                    </span>
                    {c.direction === "incoming" ? (
                      <>
                        <Button size="sm" variant="primary" disabled={busy} onClick={() => act(() => respondChallenge(c.id, true))}>
                          Accept
                        </Button>
                        <Button size="sm" disabled={busy} onClick={() => act(() => respondChallenge(c.id, false))}>
                          Decline
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" disabled={busy} onClick={() => act(() => cancelChallenge(c.id))}>
                        Cancel
                      </Button>
                    )}
                  </li>
                );
              const me = c.my_score;
              const them = c.their_score;
              const ahead = (me ?? 0) > (them ?? 0) ? "me" : (me ?? 0) < (them ?? 0) ? "them" : null;
              return (
                <li key={c.id} className="border-b border-line py-3">
                  <div className="flex items-center gap-3">
                    <Side label="You" score={me} lead={ahead === "me"} />
                    <span className="label shrink-0">vs</span>
                    <Side label={name} score={them} lead={ahead === "them"} right avatar={<Avatar src={avatars[c.friend_id]} name={name} size={28} />} />
                  </div>
                  <p className="mt-1.5 text-center text-[12.5px] text-dim">
                    {me == null && them == null ? "No workouts yet. Best workout score today wins." : ahead === "me" ? "You're ahead" : ahead === "them" ? `${name} is ahead` : "Level"}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {results.length > 0 && (
        <section>
          <h2 className="label mb-2">Challenge results</h2>
          {record.size > 0 && (
            <p className="mb-2 text-[13px] text-muted">
              {[...record.values()].map((r, i) => (
                <span key={i} className="mr-3 inline-block">
                  vs {r.name} <span className="num font-semibold text-ink">{r.w}–{r.l}</span>
                  {r.d > 0 && <span className="num text-dim"> ({r.d} draw{r.d > 1 ? "s" : ""})</span>}
                </span>
              ))}
            </p>
          )}
          <ul className="border-t border-line">
            {results.slice(0, 10).map((c) => {
              const o = OUT[outcome(c, today)];
              return (
                <li key={c.id} className="flex min-h-12 items-center gap-3 border-b border-line">
                  <span className="w-20 shrink-0 text-[13px] text-dim">{fmtDate(`${c.day}T12:00:00`, { weekday: "short", day: "numeric", month: "short" })}</span>
                  <span className="min-w-0 flex-1 truncate text-[15px] font-medium">vs {c.username ?? "friend"}</span>
                  <span className="num shrink-0 text-[14px] text-muted">
                    {c.my_score ?? "–"} <span className="text-dim">:</span> {c.their_score ?? "–"}
                  </span>
                  <span className={cx("w-10 shrink-0 text-right text-[13px] font-bold", o.cls)}>{o.text}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}

function Side({ label, score, lead, right, avatar }: { label: string; score: number | null; lead: boolean; right?: boolean; avatar?: React.ReactNode }) {
  return (
    <div className={cx("flex min-w-0 flex-1 flex-col", right ? "items-end text-right" : "items-start")}>
      <span className="flex h-7 min-w-0 max-w-full items-center gap-1.5">
        {avatar}
        <span className="truncate text-[13px] font-semibold text-muted">{label}</span>
      </span>
      <span className={cx("num text-[40px] font-bold leading-none tracking-[-0.03em]", lead ? "text-accent" : score == null ? "text-dim" : "text-ink")}>{score ?? "–"}</span>
    </div>
  );
}
