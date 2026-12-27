"use client";
import { languagePending, onLanguageReady, tr } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth";
import { initTrainer, refreshChatThreads, useActiveClient, useChatThreads } from "@/lib/trainer";
import { touchLastSeen } from "@/lib/friends";
import { useWide } from "@/lib/useWide";
import { ClientList } from "./clients/ClientList";
import { DailyNote } from "./DailyNote";
import { SyncBadge } from "./SyncBadge";
import { cx, EmptyState, LinkButton, Spinner } from "./ui";

const tabs = [
  { href: "/", label: tr`Today`, icon: IconToday },
  { href: "/plan", label: tr`Plan`, icon: IconPlan },
  { href: "/progress", label: tr`Progress`, icon: IconChart },
  { href: "/history", label: tr`History`, icon: IconHistory },
  { href: "/settings", label: tr`Settings`, icon: IconSettings },
];

// Trainer mode: Clients replaces Today; Plan, Progress and History show the picked client.
// Clients with a trainer get a Trainer tab (messages for now; later form videos, nutrition).
const clientTabs = [...tabs.slice(0, 4), { href: "/trainer", label: tr`Trainer`, icon: IconTrainer }, tabs[4]];
const trainerTabs = [{ href: "/clients", label: tr`Clients`, icon: IconClients }, { href: "/messages", label: tr`Messages`, icon: IconMessages }, ...tabs.slice(1)];
/** Screens that show the picked client's data in Trainer mode. */
export const CLIENT_SCOPED = ["/plan", "/exercises", "/progress", "/history"];
const isScoped = (path: string) => CLIENT_SCOPED.some((p) => path === p || path.startsWith(`${p}/`));

// TEMPORARY (martyn, tester lockdown): tabs listed here show greyed out and can't be tapped.
// Set to [] to unlock everything again.
const LOCKED_TABS: string[] = [];

const PUBLIC = ["/login", "/join"];
const BARE = ["/preview"];

const noSubscribe = () => () => {};

export function AppShell({ children }: { children: React.ReactNode }) {
  const { loading, user, configured, profile } = useAuth();
  const trainerMode = !!profile?.is_trainer && !!profile?.trainer_mode;
  const client = useActiveClient();
  const threads = useChatThreads();
  const hasTrainer = !trainerMode && !!threads?.some((t) => t.role === "trainer");
  const navTabs = trainerMode ? trainerTabs : hasTrainer ? clientTabs : tabs;
  const pathname = usePathname();
  const router = useRouter();
  // Trainers on a computer: tabs on the left, then the client list, then the open screen.
  const columns = useWide() && trainerMode;
  const listColumn = useRef<HTMLElement>(null);
  const isPublic = PUBLIC.includes(pathname);
  const isWorkout = pathname.startsWith("/workout");
  const isChat = pathname.startsWith("/friends/chat");

  useEffect(() => {
    if (!loading && configured && !user && !isPublic && !BARE.includes(pathname)) router.replace("/login");
  }, [loading, user, isPublic, router, configured, pathname]);

  // Before children fetch (their effects run after this), so reads go to the right account.
  useLayoutEffect(() => {
    initTrainer(user?.id ?? null, trainerMode);
  }, [user?.id, trainerMode]);

  // Trainer mode has no Today or own workouts; Personal mode has no Clients.
  const offMode = trainerMode ? pathname === "/" || pathname.startsWith("/workout") : pathname.startsWith("/clients");
  useEffect(() => {
    if (user && profile && offMode) router.replace(trainerMode ? "/clients" : "/");
  }, [user, profile, offMode, trainerMode, router]);
  // "Last seen" for friends: ping while the app is open and in the foreground.
  const userId = user?.id;
  useEffect(() => {
    void refreshChatThreads();
  }, [userId]);
  useEffect(() => {
    if (!userId) return;
    const ping = () => {
      if (document.visibilityState === "visible") touchLastSeen().catch(() => {});
    };
    ping();
    const iv = setInterval(ping, 60_000);
    document.addEventListener("visibilitychange", ping);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", ping);
    };
  }, [userId]);

  // The server only knows English, so text waits for the browser, which knows the chosen language.
  const inBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);
  const waitingForLanguage = useSyncExternalStore(onLanguageReady, languagePending, () => false);
  if (!inBrowser || waitingForLanguage) return <div className="min-h-dvh" />;

  if (!configured) {
    return (
      <main className="mx-auto max-w-lg p-6">
        <h1 className="mb-2 text-2xl font-bold">{tr`Setup needed`}</h1>
        <p className="text-muted">
          {trx`Set ${<code>NEXT_PUBLIC_SUPABASE_URL</code>} and ${<code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>} (see README) and rebuild.`}
        </p>
      </main>
    );
  }
  if (isPublic || BARE.includes(pathname)) return <>{children}</>;
  if (loading || !user) return <Spinner />;
  if (offMode) return <Spinner />;
  const pickClient = trainerMode && !client && isScoped(pathname);

  const screen = pickClient ? (
    <div className="pt-safe pt-16">
      <EmptyState
        title={tr`Pick a client first`}
        body={tr`In Trainer mode, Plan, Progress and History show the client you pick.`}
        action={
          columns ? undefined : (
            <LinkButton href="/clients" variant="primary">
              {tr`Choose a client`}
            </LinkButton>
          )
        }
      />
    </div>
  ) : (
    children
  );
  const mainKey = !trainerMode ? "own" : isScoped(pathname) ? `client:${client?.id ?? ""}` : "trainer";
  const tabLinks = navTabs.map((t) => {
    const active = t.href === "/" ? pathname === "/" : pathname.startsWith(t.href) || (t.href === "/plan" && pathname.startsWith("/exercises"));
    if (LOCKED_TABS.includes(t.href)) {
      return (
        <li key={t.href}>
          <span aria-disabled="true" className="flex min-h-16 cursor-not-allowed flex-col items-center justify-center gap-1 text-[11px] font-semibold text-muted opacity-30">
            <t.icon />
            {t.label}
          </span>
        </li>
      );
    }
    return (
      <li key={t.href}>
        <Link
          href={t.href}
          aria-current={active ? "page" : undefined}
          className={cx("flex min-h-16 flex-col items-center justify-center gap-1 font-medium", navTabs.length === 6 && t.label.length > 10 ? "text-[9px]" : "text-[10.5px]", active ? "text-ink [&_svg]:text-accent" : "text-dim")}
        >
          <span className="relative">
            <t.icon />
            {(t.href === "/messages" || t.href === "/trainer") && <UnreadDot threads={threads} />}
          </span>
          {t.label}
        </Link>
      </li>
    );
  });

  if (columns) {
    const withList = !["/settings", "/messages"].some((p) => pathname.startsWith(p));
    return (
      <div className={cx("grid min-h-dvh", withList ? "grid-cols-[88px_minmax(320px,380px)_minmax(0,1fr)]" : "grid-cols-[88px_minmax(0,1fr)]")}>
        <nav aria-label={tr`Main`} className="sticky top-0 h-dvh border-r border-line pt-3">
          <ul className="flex flex-col gap-1">{tabLinks}</ul>
        </nav>
        {/* Hidden rather than removed on Settings and Messages (which has its own list), so the list is still where you left it. */}
        <aside ref={listColumn} aria-label={tr`Clients`} className={cx("sticky top-0 z-30 h-dvh overflow-y-auto overscroll-contain border-r border-line px-4", !withList && "hidden")}>
          <ClientList pane={listColumn} />
        </aside>
        <main key={mainKey} className={cx("mx-auto w-full max-w-3xl px-6", withList && "[&_.app-logo]:hidden", isChat ? "pb-0" : "pb-10")}>
          {screen}
        </main>
        <DailyNote />
        {!isChat && <SyncBadge />}
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col">
      <main key={mainKey} className={cx("flex-1 px-4", isChat ? "pb-0" : isWorkout ? "pb-8" : "pb-28")}>
        {screen}
      </main>
      <DailyNote />
      {!isWorkout && !isChat && <SyncBadge />}
      {!isWorkout && !isChat && (
        <nav aria-label={tr`Main`} className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg [transform:translateZ(0)]">
          <ul className={cx("mx-auto grid max-w-2xl", navTabs.length === 6 ? "grid-cols-6" : "grid-cols-5")}>{tabLinks}</ul>
        </nav>
      )}
    </div>
  );
}

const svg = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
function IconToday() {
  return (
    <svg {...svg}>
      <path d="M6.5 6.5v11M17.5 6.5v11M3 9.5v5M21 9.5v5M6.5 12h11" />
    </svg>
  );
}
/** Unread messages badge on the trainer's Messages tab. */
function UnreadDot({ threads }: { threads: ReturnType<typeof useChatThreads> }) {
  const n = (threads ?? []).reduce((a, t) => a + t.unread, 0);
  if (!n) return null;
  return <span className="num absolute -right-2.5 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9px] font-bold leading-none text-accent-ink">{n}</span>;
}
function IconTrainer() {
  return (
    <svg {...svg}>
      <circle cx="12" cy="7" r="3.5" />
      <path d="M5 20.5c.7-4 3.5-6.5 7-6.5s6.3 2.5 7 6.5M8.5 14.8 12 18l3.5-3.2" />
    </svg>
  );
}
function IconMessages() {
  return (
    <svg {...svg}>
      <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l.9-4.4A8 8 0 1 1 20 12z" />
    </svg>
  );
}
function IconClients() {
  return (
    <svg {...svg}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c1.9.7 3.1 2.4 3.5 5.2" />
    </svg>
  );
}
function IconPlan() {
  return (
    <svg {...svg}>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M8 9h8M8 13h8M8 17h5" />
    </svg>
  );
}
function IconChart() {
  return (
    <svg {...svg}>
      <path d="M4 19h16M6 15l4-4 3 3 5-6" />
    </svg>
  );
}
function IconHistory() {
  return (
    <svg {...svg}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l3 2" />
    </svg>
  );
}
function IconSettings() {
  return (
    <svg {...svg}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}
