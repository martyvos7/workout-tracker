"use client";
import { useState } from "react";
import { LinkRow } from "@/components/settings/rows";
import { ErrorState, PageHeader, Spinner } from "@/components/ui";
import { adminAccounts, adminStats, resetTeQuiero, type AdminStats } from "@/lib/admin";
import { useAuth } from "@/lib/auth";
import { useLoad } from "@/lib/useLoad";

export default function AdminPage() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => adminStats(), [user?.id]);

  return (
    <>
      <PageHeader title="Admin" subtitle="How people use SCARSPLIT · totals only" back="/settings" />
      {loading && !data ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={/not allowed/i.test(String((error as Error).message ?? error)) ? new Error("This page is only for the app admin.") : error} onRetry={reload} />
      ) : data ? (
        <Stats s={data} />
      ) : null}
    </>
  );
}

function Stats({ s }: { s: AdminStats }) {
  const f = s.features;
  const pct = (n: number) => (s.accounts ? `${Math.round((n / s.accounts) * 100)}%` : "0%");
  return (
    <div className="flex flex-col gap-8 pb-8">
      <div className="border-y border-line">
        <LinkRow href="/settings/admin/trainers" label="Trainers" hint="Approve, pause, client counts, new passwords" />
      </div>
      <section>
        <h2 className="label mb-3 border-b border-line pb-2">Accounts</h2>
        <div className="grid grid-cols-3 gap-y-5">
          <Big label="Total" n={s.accounts} />
          <Big label="New today" n={s.new_today} />
          <Big label="New this week" n={s.new_7d} />
        </div>
        <Bars title="Sign-ups · last 30 days" days={s.signups_30d} />
      </section>

      <section>
        <h2 className="label mb-3 border-b border-line pb-2">Activity</h2>
        <div className="grid grid-cols-3 gap-y-5">
          <Big label="Active today" n={s.active_1d} />
          <Big label="Active 7 days" n={s.active_7d} />
          <Big label="Active 30 days" n={s.active_30d} />
          <Big label="Training now" n={s.live_now} accent />
          <Big label="Workouts 7 days" n={s.workouts_7d} />
          <Big label="Workouts total" n={s.workouts_total} />
          <Big label="Sets 7 days" n={s.sets_7d} />
          <Big label="Friendships" n={s.friendships} />
          <Big label="Messages 7 days" n={s.messages_7d} />
        </div>
        <Bars title="Workouts finished · last 30 days" days={s.workouts_30d} />
        <p className="mt-2 text-xs text-dim">Active = logged a workout or sent a message.</p>
      </section>

      <section>
        <h2 className="label mb-1 border-b border-line pb-2">Features used</h2>
        <ul>
          {(
            [
              ["Friends", f.friends],
              ["Chat", f.chat],
              ["Cardio", f.cardio],
              ["Warm-ups", f.warmups],
              ["Workout ratings on", f.ratings],
              ["Profile photo", f.photo],
            ] as const
          ).map(([k, n]) => (
            <li key={k} className="flex min-h-12 items-center justify-between border-b border-line">
              <span className="font-medium">{k}</span>
              <span className="num text-[13px] text-dim">
                <span className="text-[15px] font-semibold text-ink">{n}</span> people · {pct(n)}
              </span>
            </li>
          ))}
          <li className="flex min-h-12 items-center justify-between border-b border-line">
            <span className="font-medium">Body model</span>
            <span className="num text-[13px] text-dim">
              <span className="font-semibold text-ink">{f.male}</span> male · <span className="font-semibold text-ink">{f.female}</span> female
            </span>
          </li>
        </ul>
      </section>

      <Accounts />

      <TeQuiero />

      {s.top_exercises.length > 0 && (
        <section>
          <h2 className="label mb-1 border-b border-line pb-2">Most-logged exercises</h2>
          <ol>
            {s.top_exercises.map((e, i) => (
              <li key={e.name} className="flex min-h-11 items-center gap-3 border-b border-line">
                <span className="num w-5 text-[13px] text-dim">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{e.name}</span>
                <span className="num text-[13px] text-muted">{e.n}×</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

function Big({ label, n, accent }: { label: string; n: number; accent?: boolean }) {
  return (
    <div>
      <p className={`num text-[28px] font-bold leading-none tracking-[-0.02em] ${accent && n > 0 ? "text-accent" : ""}`}>{n}</p>
      <p className="mt-1 text-[11px] font-medium uppercase tracking-[0.1em] text-dim">{label}</p>
    </div>
  );
}

function Bars({ title, days }: { title: string; days: { d: string; n: number }[] }) {
  const max = Math.max(1, ...days.map((x) => x.n));
  return (
    <div className="mt-6">
      <p className="mb-2 text-xs text-dim">{title}</p>
      <div className="flex h-20 items-end gap-[3px]" role="img" aria-label={`${title}: ${days.reduce((a, x) => a + x.n, 0)} in total`}>
        {days.map((x) => (
          <div key={x.d} className="flex-1 rounded-t-sm bg-accent" style={{ height: `${Math.max(x.n ? 8 : 2, (x.n / max) * 100)}%`, opacity: x.n ? 1 : 0.18 }} title={`${x.d}: ${x.n}`} />
        ))}
      </div>
    </div>
  );
}

function Accounts() {
  const { user } = useAuth();
  const { data, error } = useLoad(() => adminAccounts(), [user?.id]);
  const [q, setQ] = useState("");
  const list = (data ?? []).filter((a) => a.username.includes(q.trim().toLowerCase()));
  return (
    <section>
      <h2 className="label mb-3 flex items-baseline justify-between border-b border-line pb-2">
        <span>Accounts</span>
        {data && <span className="num normal-case tracking-normal text-dim">{data.length}</span>}
      </h2>
      {error ? (
        <p className="text-sm text-danger">{(error as Error).message}</p>
      ) : !data ? (
        <Spinner />
      ) : (
        <>
          {data.length > 8 && (
            <input
              className="mb-2 min-h-11 w-full rounded-xl border border-line bg-surface-2 px-3 text-[15px] outline-none placeholder:text-dim focus:border-accent"
              placeholder="Search usernames"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          )}
          <ul>
            {list.map((a) => (
              <li key={a.username} className="flex min-h-11 items-center gap-3 border-b border-line">
                <span className="min-w-0 flex-1 truncate font-medium">{a.username}</span>
                <span className="num shrink-0 text-[13px] text-dim">
                  {new Date(a.created_at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}
                </span>
              </li>
            ))}
            {list.length === 0 && <li className="py-3 text-sm text-dim">No matches.</li>}
          </ul>
        </>
      )}
    </section>
  );
}

function TeQuiero() {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");
  const go = async () => {
    setState("busy");
    try {
      const t = await resetTeQuiero();
      setState("done");
      setMsg(`Reset at ${new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. It shows next time scar opens the app.`);
    } catch (e) {
      setState("error");
      setMsg((e as Error).message);
    }
  };
  return (
    <section>
      <h2 className="label mb-3 border-b border-line pb-2">Te quiero</h2>
      <button
        type="button"
        onClick={go}
        disabled={state === "busy"}
        className="min-h-12 w-full rounded-xl bg-accent px-4 text-[15px] font-semibold text-accent-ink active:opacity-80 disabled:opacity-60"
      >
        {state === "busy" ? "Resetting…" : "Reset te quiero for scar"}
      </button>
      {msg && (
        <p role="status" className={`mt-2 text-xs ${state === "error" ? "text-danger" : "text-muted"}`}>
          {msg}
        </p>
      )}
    </section>
  );
}
