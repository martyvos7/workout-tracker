"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { IconChevronRight } from "@/components/LineIcons";
import { EmptyState, ErrorState, LinkButton, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { fmtDate } from "@/lib/dates";
import { listTemplates } from "@/lib/templates-api";
import { templateSummary } from "@/lib/templates";
import { listClients } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

export default function TemplatesPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Templates />
    </Suspense>
  );
}

function Templates() {
  // ?client=<id>: picking a template for that client (from the client's page).
  const clientId = useSearchParams().get("client");
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(async () => (user ? listTemplates(user.id) : []), [user?.id]);
  const { data: clients } = useLoad(async () => (clientId ? listClients() : []), [user?.id, clientId]);
  const client = clientId ? clients?.find((c) => c.client_id === clientId) : null;
  const list = data ?? [];
  if (!user) return <Spinner />;

  return (
    <>
      <PageHeader
        title="Templates"
        subtitle={client ? `Pick one for ${client.username}` : data ? `${list.length} template${list.length === 1 ? "" : "s"}` : undefined}
        back={clientId ? `/clients/view?id=${clientId}` : "/clients"}
      />
      {loading && !data ? (
        <Spinner />
      ) : error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : list.length === 0 ? (
        <EmptyState
          title="No templates yet"
          body="Open a client's plan (or your own), pick a split and tap “Save as template”. You can then give it to any client as a fresh copy."
          action={<LinkButton href="/plan">Go to Plan</LinkButton>}
        />
      ) : (
        <ul className="border-t border-line">
          {list.map((t) => (
            <li key={t.id} className="border-b border-line">
              <Link href={`/clients/templates/view?id=${t.id}${clientId ? `&client=${clientId}` : ""}`} className="flex min-h-[68px] items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold text-ink">{t.name}</span>
                  <span className="num mt-0.5 block truncate text-[12.5px] text-muted">
                    {templateSummary(t.data)} · <span className="text-dim">edited {fmtDate(t.updated_at)}</span>
                  </span>
                </span>
                <IconChevronRight className="size-4 text-dim" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-6 text-xs text-dim">Giving a template to a client copies it into their plan as a new split. Changing their copy never changes the template.</p>
    </>
  );
}
