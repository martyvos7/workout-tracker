"use client";
import { tr, trText } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import Link from "next/link";
import { LinkRow } from "@/components/CheckinParts";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { InvitesPanel } from "@/components/Invites";
import { IconChevronRight, IconPlus } from "@/components/LineIcons";
import { Button, EmptyState, ErrorState, Field, inputCls, PageHeader, Segmented, Sheet, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { lastSeenText } from "@/lib/lastseen";
import { CLIENT_FILTERS, filterClients, filterCounts, trainingFirst, type CheckinFlags, type ClientFilter } from "@/lib/clientlist";
import { loadCheckinFlags } from "@/lib/clientlist-data";
import { ago, clientsLastSeen, useChatThreads, createClient, listClients, setActiveClient, type ClientOverview } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

const POLL_MS = 15_000;

export default function ClientsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const { data, error, loading, reload, setData } = useLoad(() => listClients(), [user?.id]);
  // Keep "Training now" current while the list is open. A failed refresh leaves the list as it is.
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      listClients().then(
        (fresh) => alive && setData(fresh),
        () => {},
      );
    };
    const iv = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      alive = false;
      clearInterval(iv);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [user?.id, setData]);
  const threads = useChatThreads();
  const unread = Object.fromEntries((threads ?? []).map((t) => [t.other_id, t.unread]));
  const { data: seen } = useLoad(() => clientsLastSeen().catch(() => ({}) as Record<string, string>), [user?.id]);
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  const open = (c: ClientOverview) => {
    setActiveClient({
      id: c.client_id,
      username: c.username,
      gender: c.gender,
    });
    router.push(`/clients/view?id=${c.client_id}`);
  };

  const list = data ?? [];
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ClientFilter>("all");
  const ids = list.map((c) => c.client_id).join(",");
  const { data: flags } = useLoad(() => loadCheckinFlags(ids ? ids.split(",") : []).catch(() => ({}) as Record<string, CheckinFlags>), [ids]);
  const counts = filterCounts(list, flags ?? {});
  const shown = trainingFirst(filterClients(list, query, filter, flags ?? {}));

  return (
    <>
      <PageHeader
        title={tr`Clients`}
        subtitle={data ? (list.length === 1 ? tr`${list.length} client` : tr`${list.length} clients`) : undefined}
        action={
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setInviting(true)}>
              {tr`Invite`}
            </Button>
            <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
              <IconPlus className="size-4" />
              {tr`Client`}
            </Button>
          </div>
        }
      />
      {created && (
        <p role="status" className="mb-4 text-sm text-accent">
          {tr`Account created. ${created} can sign in with that username and password.`}
        </p>
      )}
      {loading && !data ? (
        <Spinner />
      ) : error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : list.length === 0 ? (
        <EmptyState
          title={tr`No clients yet`}
          body={tr`Send an invite link, or create an account for a client yourself. You'll see their plan, weights and progress, and can edit their workouts.`}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => setInviting(true)}>
                {tr`Send an invite link`}
              </Button>
              <Button onClick={() => setAdding(true)}>{tr`Add a client`}</Button>
            </div>
          }
        />
      ) : (
        <>
          {list.length > 3 && (
            <input
              type="search"
              className={`${inputCls} mb-3`}
              placeholder={tr`Search clients`}
              aria-label={tr`Search clients`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          )}
          <div className="mb-3">
            <Segmented
              label={tr`Filter clients`}
              value={filter}
              onChange={setFilter}
              options={CLIENT_FILTERS.map((f) => ({
                value: f.value,
                label: f.value === "all" ? f.label : `${f.label} ${counts[f.value]}`,
              }))}
            />
          </div>
          {shown.length === 0 && <p className="py-8 text-center text-sm text-muted">{tr`No clients match.`}</p>}
          <ul className="border-t border-line">
            {shown.map((c) => (
              <li key={c.client_id} className="border-b border-line">
                <button type="button" onClick={() => open(c)} className="flex min-h-[72px] w-full items-center gap-3 text-left">
                  <Avatar src={c.avatar_url} name={c.username} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold text-ink">{c.username}</span>
                    {c.live_since ? (
                      <span className="mt-0.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-accent">
                        <span className="relative flex size-2">
                          <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
                          <span className="relative inline-flex size-2 rounded-full bg-accent" />
                        </span>
                        {tr`Training now`}
                      </span>
                    ) : (
                      <span className="mt-0.5 block truncate text-[12.5px] text-muted">
                        {trx`${ago(c.last_workout_at)} · ${<span className="num">{c.workouts_7d}</span>} this week`}
                      </span>
                    )}
                    {!c.live_since && lastSeenText(seen?.[c.client_id]) && <span className="mt-0.5 block truncate text-[12px] text-dim">{lastSeenText(seen?.[c.client_id])}</span>}
                  </span>
                  {(flags?.[c.client_id]?.toReview ?? 0) > 0 && <span className="rounded-full border border-accent px-2 py-0.5 text-[11px] font-semibold text-accent">{tr`Check-in`}</span>}
                  {flags?.[c.client_id]?.state === "overdue" && <span className="text-[11px] font-semibold text-danger">{tr`Overdue`}</span>}
                  {unread[c.client_id] > 0 && (
                    <span aria-label={tr`${unread[c.client_id]} unread messages`} className="num grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-accent-ink">
                      {unread[c.client_id]}
                    </span>
                  )}
                  <IconChevronRight className="size-4 text-dim" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <Link href="/clients/templates" className="mt-6 flex min-h-14 items-center gap-3 border-y border-line">
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-semibold text-ink">{tr`Templates`}</span>
          <span className="block truncate text-[12.5px] text-muted">{tr`Saved programs to give to clients`}</span>
        </span>
        <IconChevronRight className="size-4 text-dim" />
      </Link>
      <h2 className="label mt-8 border-b border-line pb-2">{tr`Coaching`}</h2>
      <ul>
        <li className="border-b border-line">
          <LinkRow href="/clients/forms" title={tr`Check-in forms`} body={tr`Questions your clients answer`} />
        </li>
      </ul>
      <p className="mt-6 text-xs text-dim">
        {trx`Logging your own workouts? ${<Link href="/settings" className="underline underline-offset-2">
          {tr`Switch to Personal mode in Settings.`}
        </Link>}`}
      </p>

      <Sheet
        open={inviting}
        onClose={() => {
          setInviting(false);
          reload();
        }}
        title={tr`Invite a client`}
      >
        <InvitesPanel />
      </Sheet>

      <Sheet open={adding} onClose={() => setAdding(false)} title={tr`New client`}>
        <NewClientForm
          onDone={(name) => {
            setAdding(false);
            setCreated(name);
            reload();
          }}
        />
      </Sheet>
    </>
  );
}

function NewClientForm({ onDone }: { onDone: (username: string) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [gender, setGender] = useState<"male" | "female">("male");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = username.trim().toLowerCase();
    if (!u || !password) return;
    setErr(null);
    setBusy(true);
    try {
      await createClient(u, password, gender);
      onDone(u);
    } catch (x) {
      setErr(trText((x as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {err && (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {err}
        </p>
      )}
      <Field label={tr`Username`} hint={tr`3–24 characters: letters, numbers, dot, dash or underscore.`}>
        <input className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
      </Field>
      <Field label={tr`Password`} hint={tr`Shown so you can give it to your client.`}>
        <input className={inputCls} type="text" value={password} onChange={(e) => setPassword(e.target.value)} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
      </Field>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-muted">{tr`Body model (muscle map)`}</span>
        <Segmented
          label={tr`Body model`}
          value={gender}
          onChange={setGender}
          options={[
            { value: "male", label: tr`Male` },
            { value: "female", label: tr`Female` },
          ]}
        />
      </div>
      <Button type="submit" variant="primary" disabled={busy || !username.trim() || !password}>
        {busy ? tr`Creating…` : tr`Create account`}
      </Button>
    </form>
  );
}
