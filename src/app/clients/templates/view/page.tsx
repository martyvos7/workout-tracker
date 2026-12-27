"use client";
import { tr, trText, trExercise } from "@/lib/i18n";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { MoreRows, SearchInput } from "@/components/LongList";
import { PersonAvatar } from "@/components/PersonAvatar";
import { NameSheet } from "@/components/RowActions";
import { Button, ConfirmButton, EmptyState, ErrorState, LinkButton, PageHeader, Sheet, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { assignTemplate, deleteTemplate, getTemplate, renameTemplate } from "@/lib/templates-api";
import { focusLabel, focusOf } from "@/lib/focus";
import { schemeText, templateSummary } from "@/lib/templates";
import { listClients, setActiveClient, type ClientOverview } from "@/lib/trainer";
import { useListView } from "@/lib/useListView";
import { useLoad } from "@/lib/useLoad";

export default function TemplateViewPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <TemplateView />
    </Suspense>
  );
}

function TemplateView() {
  const params = useSearchParams();
  const id = params.get("id");
  const clientId = params.get("client");
  const { user } = useAuth();
  const router = useRouter();
  const { data: t, error, loading, reload } = useLoad(async () => (id ? getTemplate(id) : null), [id, user?.id]);
  const { data: clients, error: clientsErr, reload: reloadClients } = useLoad((mode) => listClients(mode), [user?.id], { savedFirst: true });
  const view = useListView(null, "all", !!clients);
  const [renaming, setRenaming] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; splitId?: string; client?: ClientOverview } | null>(null);

  if (loading && t === null && !error) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!t) return <EmptyState title={tr`Template not found`} action={<LinkButton href="/clients/templates">{tr`Back to Templates`}</LinkButton>} />;

  const preset = clientId ? clients?.find((c) => c.client_id === clientId) : undefined;
  const back = `/clients/templates${clientId ? `?client=${clientId}` : ""}`;

  const q = view.query.trim().toLowerCase();
  const matches = (clients ?? []).filter((c) => !q || c.username.toLowerCase().includes(q));

  const assign = async (c: ClientOverview) => {
    setPicking(false);
    setMsg(null);
    setBusy(c.client_id);
    try {
      const splitId = await assignTemplate(t.id, c.client_id);
      setMsg({ ok: true, text: tr`Added to ${c.username}'s plan as “${t.data.split_name || t.name}”.`, splitId, client: c });
    } catch (e) {
      setMsg({ ok: false, text: trText((e as Error).message) });
    } finally {
      setBusy(null);
    }
  };

  const openPlan = (c: ClientOverview, splitId: string) => {
    setActiveClient({ id: c.client_id, username: c.username, gender: c.gender });
    router.push(`/plan/split?id=${splitId}`);
  };

  const remove = async () => {
    setMsg(null);
    try {
      await deleteTemplate(t.id);
      router.replace(back);
    } catch (e) {
      setMsg({ ok: false, text: trText((e as Error).message) });
    }
  };

  return (
    <>
      <PageHeader title={t.name} subtitle={templateSummary(t.data)} back={back} />
      <div className="flex flex-col gap-7">
        <div className="flex flex-col gap-2">
          {preset ? (
            <Button variant="primary" size="lg" onClick={() => void assign(preset)} disabled={!!busy}>
              {busy ? tr`Adding…` : tr`Give to ${preset.username}`}
            </Button>
          ) : (
            <Button variant="primary" size="lg" onClick={() => setPicking(true)} disabled={!!busy}>
              {busy ? tr`Adding…` : tr`Give to a client`}
            </Button>
          )}
          {msg && (
            <div role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-ink" : "text-sm text-danger"}>
              {msg.text}{" "}
              {msg.ok && msg.splitId && msg.client && (
                <button type="button" onClick={() => openPlan(msg.client!, msg.splitId!)} className="font-semibold text-accent underline underline-offset-2">
                  {tr`Open it`}
                </button>
              )}
            </div>
          )}
        </div>

        {t.data.days.length === 0 ? (
          <p className="text-sm text-muted">{tr`This template has no workout days.`}</p>
        ) : (
          t.data.days.map((d, i) => (
            <section key={i}>
              <h2 className="label mb-2">{d.name}</h2>
              {d.exercises.length === 0 ? (
                <p className="border-y border-line py-3 text-sm text-dim">{tr`No exercises`}</p>
              ) : (
                <ul className="border-t border-line">
                  {d.exercises.map((x, j) => (
                    <li key={j} className="flex min-h-12 flex-col justify-center border-b border-line py-2">
                      <span className="flex items-baseline gap-3">
                        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{trExercise(x.exercise_name)}</span>
                        <span className="num shrink-0 text-[14px] font-semibold text-ink">
                          {focusOf(x) === "strength" && <span className="text-accent">{focusLabel("strength")} · </span>}
                          {schemeText(x)}
                        </span>
                      </span>
                      {x.coach_cue && <span className="mt-0.5 text-[13px] text-dim">“{x.coach_cue}”</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))
        )}

        <section className="flex flex-col gap-2">
          <h2 className="label mb-1 border-b border-line pb-2">{tr`Template`}</h2>
          <Button onClick={() => setRenaming(true)}>{tr`Rename`}</Button>
          <ConfirmButton label={tr`Delete template`} onConfirm={() => void remove()} />
          <p className="text-xs text-dim">{tr`Deleting the template doesn't touch the plans you already gave out.`}</p>
        </section>
      </div>

      <NameSheet
        open={renaming}
        title={tr`Rename template`}
        initial={t.name}
        cta={tr`Save`}
        onClose={() => setRenaming(false)}
        onSubmit={async (name) => {
          await renameTemplate(t.id, name);
          setRenaming(false);
          reload();
        }}
      />
      <Sheet open={picking} onClose={() => setPicking(false)} title={tr`Give to a client`}>
        {clientsErr && !clients ? (
          <ErrorState error={clientsErr} onRetry={reloadClients} />
        ) : !clients ? (
          <Spinner />
        ) : clients.length === 0 ? (
          <EmptyState title={tr`No clients yet`} body={tr`Add a client first.`} action={<LinkButton href="/clients">{tr`Go to Clients`}</LinkButton>} />
        ) : (
          <>
            <p className="mb-3 text-sm text-muted">{tr`They get a new split with these days. Their current plan stays as it is.`}</p>
            {clients.length > 3 && <SearchInput value={view.query} onChange={view.setQuery} label={tr`Search clients`} className="mb-3" />}
            {matches.length === 0 && <p className="py-6 text-center text-sm text-muted">{tr`No clients match.`}</p>}
            <ul className="border-t border-line">
              {matches.slice(0, view.shown).map((c) => (
                <li key={c.client_id} className="border-b border-line">
                  <button type="button" onClick={() => void assign(c)} className="flex min-h-14 w-full items-center gap-3 text-left">
                    <PersonAvatar id={c.client_id} name={c.username} size={36} />
                    <span className="min-w-0 flex-1 truncate font-semibold">{c.username}</span>
                  </button>
                </li>
              ))}
            </ul>
            <MoreRows shown={view.shown} total={matches.length} more={view.more} />
          </>
        )}
      </Sheet>
    </>
  );
}
