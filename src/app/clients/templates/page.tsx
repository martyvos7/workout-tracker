"use client";
import { tr } from "@/lib/i18n";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ReadyMade } from "@/components/clients/ReadyMade";
import { IconChevronRight } from "@/components/LineIcons";
import { ErrorState, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { fmtDate } from "@/lib/dates";
import { listTemplates } from "@/lib/templates-api";
import { templateSummary } from "@/lib/templates";
import { getClient } from "@/lib/trainer";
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
  const { data: client } = useLoad((mode) => getClient(clientId, mode), [user?.id, clientId], { savedFirst: true });
  const list = data ?? [];
  if (!user) return <Spinner />;

  return (
    <>
      <PageHeader
        title={tr`Templates`}
        subtitle={client ? tr`Pick one for ${client.username}` : data ? (list.length === 1 ? tr`${list.length} template` : tr`${list.length} templates`) : undefined}
        back={clientId ? `/clients/view?id=${clientId}` : "/clients"}
      />
      {loading && !data ? (
        <Spinner />
      ) : error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : list.length === 0 ? (
        <p className="pb-6 text-sm leading-relaxed text-muted">{tr`A template is a program you can give to any client as a fresh copy. Start with a ready-made one below, or open a client's plan, pick a split and tap “Save as template”.`}</p>
      ) : (
        <ul className="border-t border-line">
          {list.map((t) => (
            <li key={t.id} className="border-b border-line">
              <Link href={`/clients/templates/view?id=${t.id}${clientId ? `&client=${clientId}` : ""}`} className="flex min-h-[68px] items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold text-ink">{t.name}</span>
                  <span className="num mt-0.5 block truncate text-[12.5px] text-muted">
                    {templateSummary(t.data)} · <span className="text-dim">{tr`edited ${fmtDate(t.updated_at)}`}</span>
                  </span>
                </span>
                <IconChevronRight className="size-4 text-dim" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data && <ReadyMade userId={user.id} have={list.map((t) => t.name)} onAdded={reload} />}
      <p className="mt-6 text-xs text-dim">{tr`Giving a template to a client copies it into their plan as a new split. Changing their copy never changes the template.`}</p>
    </>
  );
}
