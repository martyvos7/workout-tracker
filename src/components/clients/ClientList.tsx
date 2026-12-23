"use client";
import { tr } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type RefObject } from "react";
import { BulkBar } from "@/components/clients/BulkBar";
import { FirstWeek } from "@/components/clients/FirstWeek";
import { JoinLinkPanel } from "@/components/clients/JoinLink";
import { JoinRequests } from "@/components/clients/JoinRequests";
import { NewClientForm } from "@/components/clients/NewClientForm";
import { InvitesPanel } from "@/components/Invites";
import { IconCheck, IconChevronRight, IconPlus } from "@/components/LineIcons";
import { MoreRows, SearchInput } from "@/components/LongList";
import { PersonAvatar } from "@/components/PersonAvatar";
import { Button, cx, EmptyState, ErrorState, PageHeader, Sheet, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { lastSeenText } from "@/lib/lastseen";
import { CLIENT_FILTERS, filterClients, CLIENT_SORTS, filterCounts, labelCounts, sortClients, trainingFirst, type CheckinFlags, type ClientFilter, type ClientSort } from "@/lib/clientlist";
import { loadCheckinFlags } from "@/lib/clientlist-data";
import { ago, clientsLastSeen, useActiveClient, useChatThreads, listClients, setActiveClient, type ClientOverview } from "@/lib/trainer";
import { loadLabels } from "@/lib/labels";
import { listJoinRequests } from "@/lib/onboarding-api";
import { useListView } from "@/lib/useListView";
import { useLoad } from "@/lib/useLoad";

const POLL_MS = 15_000;

const SORT_KEY = "wt-client-sort";
function savedSort(): ClientSort {
  try {
    const v = localStorage.getItem(SORT_KEY);
    return CLIENT_SORTS.find((s) => s.value === v)?.value ?? "name";
  } catch {
    return "name";
  }
}

type AddSheet = "menu" | "link" | "invite" | "account";
/** Screens that show whichever client is picked: choosing another one there keeps the screen. */
const SAME_SCREEN = ["/plan", "/progress", "/history"];

/** The trainer's clients. `pane`: the scrolling column it sits in on a wide screen, next to the open client. */
export function ClientList({ pane }: { pane?: RefObject<HTMLElement | null> }) {
  const { user } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const active = useActiveClient();
  const { data, error, loading, reload, setData } = useLoad((mode) => listClients(mode), [user?.id], { savedFirst: true });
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
  const { data: labelData, reload: reloadLabels } = useLoad(() => loadLabels().catch(() => ({}) as Record<string, string[]>), [user?.id]);
  const labels = labelData ?? {};
  const { data: requests, reload: reloadRequests } = useLoad(() => listJoinRequests().catch(() => []), [user?.id]);
  const [sheet, setSheet] = useState<AddSheet | null>(null);
  /** Client ids ticked while selecting; null when not selecting. */
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  const open = (c: ClientOverview) => {
    view.leave();
    setActiveClient({
      id: c.client_id,
      username: c.username,
      gender: c.gender,
    });
    router.push(pane && SAME_SCREEN.includes(path) ? path : `/clients/view?id=${c.client_id}`);
  };

  const list = data ?? [];
  const view = useListView<ClientFilter>("clients", "all", !!data, pane);
  const { query, filter } = view;
  const [sort, setSort] = useState<ClientSort>(savedSort);
  const changeSort = (s: ClientSort) => {
    setSort(s);
    view.restart();
    try {
      localStorage.setItem(SORT_KEY, s);
    } catch {}
  };
  const ids = list.map((c) => c.client_id).join(",");
  const { data: flags } = useLoad(() => loadCheckinFlags(ids ? ids.split(",") : []).catch(() => ({}) as Record<string, CheckinFlags>), [ids]);
  const counts = filterCounts(list, flags ?? {});
  const shown = trainingFirst(sortClients(filterClients(list, query, filter, flags ?? {}, labels), sort));

  const groups = labelCounts(labels);
  // The last client left a group that was being shown: show everyone again.
  const goneGroup = filter.startsWith("label:") && !!labelData && !groups.some((g) => `label:${g.label}` === filter);
  const { setFilter } = view;
  useEffect(() => {
    if (goneGroup) setFilter("all");
  }, [goneGroup, setFilter]);

  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const pickedRows = picked ? list.filter((c) => picked.has(c.client_id)).map((c) => ({ id: c.client_id, username: c.username })) : [];
  const allShown = !!picked && shown.length > 0 && shown.every((c) => picked.has(c.client_id));

  const menu: { label: string; body: string; go: AddSheet | string }[] = [
    { label: tr`Share your link`, body: tr`One link and QR code for everyone`, go: "link" },
    { label: tr`One-time invite`, body: tr`For one person, joins right away`, go: "invite" },
    { label: tr`Create an account`, body: tr`You pick their username and password`, go: "account" },
    { label: tr`Templates`, body: tr`Programs you can give to clients`, go: "/clients/templates" },
    { label: tr`Check-in forms`, body: tr`Questions your clients answer`, go: "/clients/forms" },
    { label: tr`Your brand`, body: tr`Photo, name, logo and welcome text`, go: "/clients/brand" },
  ];
  const chip = (value: ClientFilter, label: string, n?: number) => (
    <button
      key={value}
      type="button"
      role="radio"
      aria-checked={filter === value}
      onClick={() => setFilter(value)}
      className={cx("min-h-10 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-[13.5px] font-semibold", filter === value ? "border-ink bg-ink text-bg" : "border-line bg-surface text-muted")}
    >
      {label}
      {n !== undefined && <span className="num ml-1.5 opacity-70">{n}</span>}
    </button>
  );

  return (
    <>
      <PageHeader
        title={tr`Clients`}
        subtitle={data ? (list.length === 1 ? tr`${list.length} client` : tr`${list.length} clients`) : undefined}
        action={
          <Button variant="primary" size="sm" onClick={() => setSheet("menu")} aria-label={tr`Add clients and more`} className="!px-0 w-11">
            <IconPlus className="size-5" />
          </Button>
        }
      >
        {list.length > 3 && <SearchInput value={query} onChange={view.setQuery} label={tr`Search clients`} className="mb-2" />}
      </PageHeader>
      {created && (
        <p role="status" className="mb-4 text-sm text-accent">
          {tr`Account created. ${created} can sign in with that username and password.`}
        </p>
      )}
      <JoinRequests
        requests={requests ?? []}
        onAnswered={() => {
          reloadRequests();
          reload();
        }}
      />
      {data && list.length < 10 && <FirstWeek hasClients={list.length > 0} onInvite={() => setSheet("link")} />}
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
              <Button variant="primary" onClick={() => setSheet("link")}>
                {tr`Share your link`}
              </Button>
              <Button onClick={() => setSheet("account")}>{tr`Add a client`}</Button>
            </div>
          }
        />
      ) : (
        <>
          <div role="radiogroup" aria-label={tr`Filter clients`} className="-mx-4 mb-1 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
            {CLIENT_FILTERS.map((f) => chip(f.value, f.label, f.value === "all" ? undefined : counts[f.value]))}
            {groups.map((g) => chip(`label:${g.label}`, g.label, g.n))}
          </div>
          {list.length > 1 && (
            <div className="mb-1 flex items-center justify-between gap-3 text-[13px] text-muted">
              <button type="button" onClick={() => setPicked(picked ? null : new Set())} aria-pressed={!!picked} className="min-h-11 shrink-0 font-semibold text-accent">
                {picked ? tr`Cancel` : tr`Select`}
              </button>
              <select aria-label={tr`Sort clients`} value={sort} onChange={(e) => changeSort(e.target.value as ClientSort)} className="min-h-11 max-w-[70%] bg-transparent text-right font-semibold text-ink">
                {CLIENT_SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          {shown.length === 0 && <p className="py-8 text-center text-sm text-muted">{tr`No clients match.`}</p>}
          <ul className="border-t border-line">
            {shown.slice(0, view.shown).map((c) => (
              <li key={c.client_id} className="border-b border-line">
                <button type="button" onClick={() => (picked ? toggle(c.client_id) : open(c))} role={picked ? "checkbox" : undefined} aria-checked={picked ? picked.has(c.client_id) : undefined} aria-current={pane && active?.id === c.client_id ? "true" : undefined} className={cx("flex min-h-[72px] items-center gap-3 text-left", pane && !picked && active?.id === c.client_id && path !== "/clients" ? "-mx-4 w-[calc(100%+2rem)] bg-surface-2 px-4" : "w-full")}>
                  {picked && (
                    <span aria-hidden className={cx("grid size-6 shrink-0 place-items-center rounded-full border", picked.has(c.client_id) ? "border-accent bg-accent text-accent-ink" : "border-dim")}>
                      {picked.has(c.client_id) && <IconCheck className="!size-4" />}
                    </span>
                  )}
                  <PersonAvatar id={c.client_id} name={c.username} size={44} />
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
                    {labels[c.client_id] && <span className="mt-0.5 block truncate text-[12px] text-dim">{labels[c.client_id].join(" · ")}</span>}
                    {!c.live_since && !labels[c.client_id] && lastSeenText(seen?.[c.client_id]) && <span className="mt-0.5 block truncate text-[12px] text-dim">{lastSeenText(seen?.[c.client_id])}</span>}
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
          <MoreRows shown={view.shown} total={shown.length} more={view.more} />
        </>
      )}
      <p className="mt-6 text-xs text-dim">
        {trx`Logging your own workouts? ${<Link href="/settings" className="underline underline-offset-2">
          {tr`Switch to Personal mode in Settings.`}
        </Link>}`}
      </p>

      {picked && (
        <>
          {!pane && <div className="h-28" />}
          <BulkBar
            picked={pickedRows}
            total={shown.length}
            labels={labels}
            pane={!!pane}
            onAll={() => setPicked(allShown ? new Set() : new Set(shown.map((c) => c.client_id)))}
            onClose={() => setPicked(null)}
            onChanged={() => {
              reload();
              reloadLabels();
            }}
          />
        </>
      )}

      <Sheet open={sheet === "menu"} onClose={() => setSheet(null)} title={tr`Add and set up`}>
        <ul className="divide-y divide-line">
          {menu.map((m) => {
            const row = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-semibold text-ink">{m.label}</span>
                  <span className="mt-0.5 block text-[12.5px] text-muted">{m.body}</span>
                </span>
                <IconChevronRight className="size-4 text-dim" />
              </>
            );
            const cls = "flex min-h-[64px] w-full items-center gap-3 text-left";
            return (
              <li key={m.label}>
                {m.go.startsWith("/") ? (
                  <Link href={m.go} onClick={() => setSheet(null)} className={cls}>
                    {row}
                  </Link>
                ) : (
                  <button type="button" onClick={() => setSheet(m.go as AddSheet)} className={cls}>
                    {row}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </Sheet>
      <Sheet open={sheet === "link"} onClose={() => setSheet(null)} title={tr`Share your link`}>
        <JoinLinkPanel />
      </Sheet>
      <Sheet
        open={sheet === "invite"}
        onClose={() => {
          setSheet(null);
          reload();
        }}
        title={tr`One-time invite`}
      >
        <InvitesPanel />
      </Sheet>
      <Sheet open={sheet === "account"} onClose={() => setSheet(null)} title={tr`New client`}>
        <NewClientForm
          onDone={(name) => {
            setSheet(null);
            setCreated(name);
            reload();
          }}
        />
      </Sheet>
    </>
  );
}
