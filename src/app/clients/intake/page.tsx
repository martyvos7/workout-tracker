"use client";
import { tr } from "@/lib/i18n";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { IntakeSummary } from "@/components/Intake";
import { EmptyState, ErrorState, LinkButton, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { latestConsents } from "@/lib/intake";
import { getConsentRows, getIntake } from "@/lib/onboarding-api";
import { listClients } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

export default function ClientIntakePage() {
  return (
    <Suspense fallback={<Spinner />}>
      <ClientIntake />
    </Suspense>
  );
}

/** Trainer: a client's intake answers and consent choices (read-only). */
function ClientIntake() {
  const id = useSearchParams().get("id");
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(async () => {
    if (!id) return null;
    const [clients, intake, history] = await Promise.all([listClients(), getIntake(id), getConsentRows(id)]);
    const client = clients.find((c) => c.client_id === id) ?? null;
    return { client, intake, consents: latestConsents(history) };
  }, [id, user?.id]);

  const back = id ? `/clients/view?id=${id}` : "/clients";
  if (loading && !data) return <Spinner />;
  if (error && !data) {
    return (
      <>
        <PageHeader title={tr`Intake`} back={back} />
        <ErrorState error={error} onRetry={reload} />
      </>
    );
  }
  if (!data?.client) return <EmptyState title={tr`Client not found`} action={<LinkButton href="/clients">{tr`Back to Clients`}</LinkButton>} />;
  const name = data.client.username;
  return (
    <>
      <PageHeader title={tr`Intake`} subtitle={name} back={back} />
      {data.intake ? (
        <IntakeSummary intake={data.intake} consents={data.consents} />
      ) : (
        <EmptyState title={tr`Not filled in yet`} body={tr`${name} hasn't sent their intake form. They can find it on their Trainer tab.`} />
      )}
    </>
  );
}
