"use client";
import { tr, trText } from "@/lib/i18n";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { LinkRow } from "@/components/CheckinParts";
import { IconChevronRight } from "@/components/LineIcons";
import { Button, ConfirmButton, EmptyState, ErrorState, Field, inputCls, LinkButton, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { lastSeenText } from "@/lib/lastseen";
import { ago, chatHref, clientsLastSeen, listClients, removeLink, setActiveClient, setClientPassword, useActiveClient } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

export default function ClientViewPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <ClientView />
    </Suspense>
  );
}

const LINKS = [
  { href: "/plan", title: tr`Plan`, body: tr`Edit splits, days, exercises, sets and reps` },
  { href: "/progress", title: tr`Progress`, body: tr`Weights, lifts and muscles` },
  { href: "/history", title: tr`History`, body: tr`Every workout with weights; tap to edit` },
];

function ClientView() {
  const id = useSearchParams().get("id");
  const { user } = useAuth();
  const router = useRouter();
  const active = useActiveClient();
  const { data, error, loading, reload } = useLoad(() => listClients(), [user?.id]);
  const { data: seen } = useLoad(() => clientsLastSeen().catch(() => ({}) as Record<string, string>), [user?.id]);
  const client = data?.find((c) => c.client_id === id) ?? null;
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (client && active?.id !== client.client_id) setActiveClient({ id: client.client_id, username: client.username, gender: client.gender });
  }, [client, active?.id]);

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!client || !user) return <EmptyState title={tr`Client not found`} action={<LinkButton href="/clients">{tr`Back to Clients`}</LinkButton>} />;

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setMsg(null);
    setBusy(true);
    try {
      await setClientPassword(client.client_id, password);
      setMsg({ ok: true, text: tr`Password changed. Tell ${client.username} the new one.` });
      setPassword("");
    } catch (x) {
      setMsg({ ok: false, text: trText((x as Error).message) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setMsg(null);
    try {
      await removeLink(client.client_id, user.id);
      setActiveClient(null);
      router.replace("/clients");
    } catch (x) {
      setMsg({ ok: false, text: trText((x as Error).message) });
    }
  };

  return (
    <>
      <PageHeader title={client.username} subtitle={[ago(client.last_workout_at), client.live_since ? null : lastSeenText(seen?.[client.client_id])].filter(Boolean).join(" · ")} back="/clients" />
      <div className="flex flex-col gap-7">
        <section>
          <div className="grid grid-cols-2 border-y border-line">
            <Stat value={client.workouts_7d} label={tr`This week`} />
            <Stat value={client.workouts_28d} label={tr`Last 4 weeks`} className="border-l border-line pl-4" />
          </div>
          {client.live_since && (
            <Link href={`/clients/live?id=${client.client_id}`} className="flex min-h-[68px] items-center gap-2.5 border-b border-line">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-accent" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-semibold text-accent">{tr`Live now`}</span>
                <span className="mt-0.5 block truncate text-[12.5px] text-muted">{tr`Follow this workout, change weights and reps`}</span>
              </span>
              <IconChevronRight className="size-4 text-dim" />
            </Link>
          )}
        </section>

        <LinkButton href={chatHref(client.client_id, client.username)} variant="primary" className="w-full">
          {tr`Message ${client.username}`}
        </LinkButton>

        <section>
          <ul className="border-t border-line">
            {LINKS.map((l) => (
              <li key={l.href} className="border-b border-line">
                <Link href={l.href} className="flex min-h-[68px] items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[16px] font-semibold text-ink">{l.title}</span>
                    <span className="mt-0.5 block truncate text-[12.5px] text-muted">{l.body}</span>
                  </span>
                  <IconChevronRight className="size-4 text-dim" />
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h2 className="label border-b border-line pb-2">{tr`Coaching`}</h2>
          <ul>
            <li className="border-b border-line">
              <Link href={`/clients/intake?id=${client.client_id}`} className="flex min-h-[68px] items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-semibold text-ink">{tr`Intake`}</span>
                  <span className="mt-0.5 block truncate text-[12.5px] text-muted">{tr`Goals, experience, injuries, food, consent`}</span>
                </span>
                <IconChevronRight className="size-4 text-dim" />
              </Link>
            </li>
            <li className="border-b border-line">
              <Link href={`/clients/nutrition?id=${client.client_id}`} className="flex min-h-[68px] items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-semibold text-ink">{tr`Nutrition`}</span>
                  <span className="mt-0.5 block truncate text-[12.5px] text-muted">{tr`Targets, meal plan and food log`}</span>
                </span>
                <IconChevronRight className="size-4 text-dim" />
              </Link>
            </li>
            <li className="border-b border-line">
              <Link href={`/clients/templates?client=${client.client_id}`} className="flex min-h-[68px] items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-semibold text-ink">{tr`Give a template`}</span>
                  <span className="mt-0.5 block truncate text-[12.5px] text-muted">{tr`Add one of your saved programs to their plan`}</span>
                </span>
                <IconChevronRight className="size-4 text-dim" />
              </Link>
            </li>
            <li className="border-b border-line">
              <Link href={`/clients/track?id=${client.client_id}`} className="flex min-h-[68px] items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-semibold text-ink">{tr`Body & photos`}</span>
                  <span className="mt-0.5 block truncate text-[12.5px] text-muted">{tr`Weight trend, steps, water and progress photos`}</span>
                </span>
                <IconChevronRight className="size-4 text-dim" />
              </Link>
            </li>
            <li className="border-b border-line">
              <LinkRow href={`/clients/checkins?id=${client.client_id}`} title={tr`Check-ins`} body={tr`Form, schedule and answers to review`} />
            </li>
          </ul>
        </section>

        <section>
          <h2 className="label mb-3 border-b border-line pb-2">{tr`Account`}</h2>
          <form onSubmit={changePassword} className="flex flex-col gap-3">
            <Field label={tr`New password for ${client.username}`}>
              <input className={inputCls} type="text" value={password} onChange={(e) => setPassword(e.target.value)} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
            </Field>
            <Button type="submit" disabled={busy || !password}>
              {tr`Set new password`}
            </Button>
          </form>
          {msg && (
            <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "mt-3 text-sm text-accent" : "mt-3 text-sm text-danger"}>
              {msg.text}
            </p>
          )}
          <div className="mt-6 flex flex-col gap-2">
            <ConfirmButton label={tr`Remove client`} confirmLabel={tr`Tap again: remove ${client.username}`} onConfirm={() => void remove()} />
            <p className="text-xs text-dim">{tr`Their account and workouts stay; you just stop seeing them.`}</p>
          </div>
        </section>
      </div>
    </>
  );
}

function Stat({ value, label, className }: { value: number; label: string; className?: string }) {
  return (
    <div className={`py-4 ${className ?? ""}`}>
      <div className="num text-4xl font-bold leading-none tracking-tight">{value}</div>
      <div className="label mt-2">{label}</div>
    </div>
  );
}
