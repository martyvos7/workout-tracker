"use client";
import { useState } from "react";
import { MoreRows, SearchInput } from "@/components/LongList";
import { IconChevronRight, IconPlus } from "@/components/LineIcons";
import { Button, ConfirmButton, ErrorState, Field, inputCls, PageHeader, Segmented, Sheet, Spinner } from "@/components/ui";
import { adminTrainers, easyPassword, setTrainer, setTrainerPassword, type TrainerRow } from "@/lib/admin";
import { useAuth } from "@/lib/auth";
import { lastSeenText } from "@/lib/lastseen";
import { useListView } from "@/lib/useListView";
import { useLoad } from "@/lib/useLoad";

type Filter = "all" | TrainerRow["status"];
type Sort = "name" | "clients" | "seen" | "newest";
const SORTS: Record<Sort, [label: string, by: (a: TrainerRow, b: TrainerRow) => number]> = {
  name: ["Name A–Z", (a, b) => a.username.localeCompare(b.username)],
  clients: ["Most clients", (a, b) => b.clients - a.clients],
  seen: ["Longest not seen", (a, b) => Date.parse(a.last_seen_at ?? "1970-01-01") - Date.parse(b.last_seen_at ?? "1970-01-01")],
  newest: ["Newest accounts", (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)],
};
const clientsText = (n: number) => `${n} ${n === 1 ? "client" : "clients"}`;
const day = (iso: string) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

/** App admin: every trainer, with approve, pause and a new password. No one's training data. */
export default function AdminTrainersPage() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => adminTrainers(), [user?.id]);
  const view = useListView<Filter>("admin-trainers", "all", !!data);
  const [sort, setSort] = useState<Sort>("name");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const all = data ?? [];
  const count = (s: TrainerRow["status"]) => all.filter((t) => t.status === s).length;
  const q = view.query.trim().toLowerCase();
  const list = all
    .filter((t) => (view.filter === "all" || t.status === view.filter) && (!q || t.username.includes(q) || t.brand_name?.toLowerCase().includes(q)))
    // Requests first: they wait for an answer.
    .sort((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting") || SORTS[sort][1](a, b));
  const selected = all.find((t) => t.username === open) ?? null;

  return (
    <>
      <PageHeader
        title="Trainers"
        subtitle={data ? `${count("active")} active · ${clientsText(all.reduce((a, t) => a + t.clients, 0))}` : undefined}
        back="/settings/admin"
        action={
          <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
            <IconPlus className="size-4" />
            Trainer
          </Button>
        }
      >
        <SearchInput value={view.query} onChange={view.setQuery} label="Search trainers" className="mb-2" />
      </PageHeader>
      {loading && !data ? (
        <Spinner />
      ) : error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : (
        <>
          <Segmented
            label="Filter trainers"
            value={view.filter}
            onChange={view.setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "waiting", label: `Waiting ${count("waiting")}` },
              { value: "paused", label: `Paused ${count("paused")}` },
            ]}
          />
          <div className="mt-2 flex items-center justify-between text-[13px] text-muted">
            <span>{list.length} shown</span>
            <select
              aria-label="Sort trainers"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as Sort);
                view.restart();
              }}
              className="min-h-11 bg-transparent text-right font-semibold text-ink"
            >
              {Object.entries(SORTS).map(([k, [label]]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {list.length === 0 && <p className="py-8 text-center text-sm text-muted">No trainers match.</p>}
          <ul className="border-t border-line">
            {list.slice(0, view.shown).map((t) => (
              <li key={t.username} className="border-b border-line">
                <button type="button" onClick={() => setOpen(t.username)} className="flex min-h-[68px] w-full items-center gap-3 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold text-ink">
                      {t.username}
                      {t.brand_name && <span className="font-normal text-muted"> · {t.brand_name}</span>}
                    </span>
                    <span className="mt-0.5 block truncate text-[12.5px] text-muted">
                      {t.status === "waiting" && t.requested_at ? `Asked ${day(t.requested_at)}` : `${clientsText(t.clients)} · ${lastSeenText(t.last_seen_at) || "Not seen yet"}`}
                    </span>
                  </span>
                  {t.status !== "active" && <span className={t.status === "waiting" ? "text-[11px] font-semibold text-accent" : "text-[11px] font-semibold text-dim"}>{t.status === "waiting" ? "Wants access" : "Paused"}</span>}
                  <IconChevronRight className="size-4 text-dim" />
                </button>
              </li>
            ))}
          </ul>
          <MoreRows shown={view.shown} total={list.length} more={view.more} />
        </>
      )}

      <Sheet open={!!selected} onClose={() => setOpen(null)} title={selected?.username ?? ""}>
        {selected && <TrainerActions key={selected.username} t={selected} onChanged={reload} onClose={() => setOpen(null)} />}
      </Sheet>
      <Sheet open={adding} onClose={() => setAdding(false)} title="Make someone a trainer">
        <AddTrainer
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      </Sheet>
    </>
  );
}

function TrainerActions({ t, onChanged, onClose }: { t: TrainerRow; onChanged: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>, close = true) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
      onChanged();
      if (close) onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4 pb-2">
      <dl className="grid grid-cols-2 gap-y-3 border-y border-line py-3 text-sm">
        <dt className="text-muted">Clients</dt>
        <dd className="num text-right font-semibold">{t.clients}</dd>
        <dt className="text-muted">Last active</dt>
        <dd className="text-right">{lastSeenText(t.last_seen_at) || "Not seen yet"}</dd>
        <dt className="text-muted">Joined</dt>
        <dd className="num text-right">{day(t.created_at)}</dd>
      </dl>
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
      {t.status === "waiting" && (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="primary" disabled={busy} onClick={() => void run(() => setTrainer(t.username, true))}>
            Approve
          </Button>
          <Button disabled={busy} onClick={() => void run(() => setTrainer(t.username, false))}>
            Turn down
          </Button>
        </div>
      )}
      {t.status === "paused" && (
        <Button variant="primary" disabled={busy} onClick={() => void run(() => setTrainer(t.username, true))}>
          End the pause
        </Button>
      )}
      {t.status === "active" && (
        <>
          {password ? (
            <div role="status" className="rounded-xl border border-line bg-surface-2 p-4">
              <p className="text-sm text-muted">New password for {t.username}. Send it to them now; it isn&apos;t shown again.</p>
              <p className="num mt-2 select-all text-xl font-bold">{password}</p>
            </div>
          ) : (
            <ConfirmButton
              label="Reset password"
              confirmLabel="Tap again: the old one stops working"
              onConfirm={() => {
                const p = easyPassword();
                void run(async () => {
                  await setTrainerPassword(t.username, p);
                  setPassword(p);
                }, false);
              }}
            />
          )}
          <ConfirmButton label="Pause trainer" confirmLabel="Tap again to pause" onConfirm={() => void run(() => setTrainer(t.username, false))} />
          <p className="text-xs text-dim">While paused they can&apos;t open Trainer mode or see their clients. Their clients keep their plans, and everything is back when you end the pause.</p>
        </>
      )}
    </div>
  );
}

function AddTrainer({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await setTrainer(username, true);
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pb-2">
      <Field label="Username" hint="They need an account first. Trainers can also ask for access themselves in Settings.">
        <input className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </Field>
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={busy || !username.trim()}>
        {busy ? "Saving…" : "Make trainer"}
      </Button>
    </form>
  );
}
