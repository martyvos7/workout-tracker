"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { DailyNote } from "./DailyNote";
import { SyncBadge } from "./SyncBadge";
import { cx, Spinner } from "./ui";

const tabs = [
  { href: "/", label: "Today", icon: IconToday },
  { href: "/plan", label: "Plan", icon: IconPlan },
  { href: "/progress", label: "Progress", icon: IconChart },
  { href: "/history", label: "History", icon: IconHistory },
  { href: "/friends", label: "Friends", icon: IconFriends },
  { href: "/settings", label: "Settings", icon: IconSettings },
];

// TEMPORARY (martyn, tester lockdown): tabs listed here show greyed out and can't be tapped.
// Set to [] to unlock everything again.
const LOCKED_TABS: string[] = [];

const PUBLIC = ["/login"];
const BARE = ["/preview"];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { loading, user, configured } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const isPublic = PUBLIC.includes(pathname);
  const isWorkout = pathname.startsWith("/workout");

  useEffect(() => {
    if (!loading && configured && !user && !isPublic && !BARE.includes(pathname)) router.replace("/login");
  }, [loading, user, isPublic, router, configured, pathname]);

  if (!configured) {
    return (
      <main className="mx-auto max-w-lg p-6">
        <h1 className="mb-2 text-2xl font-bold">Setup needed</h1>
        <p className="text-muted">
          Set <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> (see README) and rebuild.
        </p>
      </main>
    );
  }
  if (isPublic || BARE.includes(pathname)) return <>{children}</>;
  if (loading || !user) return <Spinner />;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col">
      <main className={cx("flex-1 px-4", isWorkout ? "pb-8" : "pb-28")}>{children}</main>
      <DailyNote />
      {!isWorkout && <SyncBadge />}
      {!isWorkout && (
        <nav aria-label="Main" className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur">
          <ul className="mx-auto grid max-w-2xl grid-cols-6">
            {tabs.map((t) => {
              const active = t.href === "/" ? pathname === "/" : pathname.startsWith(t.href) || (t.href === "/plan" && pathname.startsWith("/exercises"));
              if (LOCKED_TABS.includes(t.href)) {
                return (
                  <li key={t.href}>
                    <span aria-disabled="true" className="flex min-h-16 cursor-not-allowed flex-col items-center justify-center gap-1 text-[10px] font-semibold text-muted opacity-30">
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
                    className={cx("flex min-h-16 flex-col items-center justify-center gap-1 text-[10px] font-semibold", active ? "text-accent" : "text-muted")}
                  >
                    <t.icon />
                    {t.label}
                  </Link>
                </li>
              );
            })}
          </ul>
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
function IconFriends() {
  return (
    <svg {...svg}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.5-3.6 3.2-6 6.5-6s6 2.4 6.5 6" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M16.5 14.2c2.7.2 4.6 2.3 5 5.3" />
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
