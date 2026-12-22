"use client";
import { tr } from "@/lib/i18n";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { BodyTrend } from "@/components/tracking/BodyTrend";
import { PhotoCompare } from "@/components/tracking/PhotoCompare";
import { PhotoTimeline } from "@/components/tracking/PhotoTimeline";
import { EmptyState, ErrorState, LinkButton, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { fetchPhotos } from "@/lib/tracking";
import { listClients } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

/** Trainer: a client's body numbers and progress photos, read-only. */
export default function ClientTrackPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <ClientTrack />
    </Suspense>
  );
}

function ClientTrack() {
  const id = useSearchParams().get("id");
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => listClients(), [user?.id]);
  const client = data?.find((c) => c.client_id === id) ?? null;

  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!client) return <EmptyState title={tr`Client not found`} action={<LinkButton href="/clients">{tr`Back to Clients`}</LinkButton>} />;

  return (
    <>
      <PageHeader title={tr`Body & photos`} subtitle={client.username} back={`/clients/view?id=${client.client_id}`} />
      <div className="flex flex-col gap-8">
        <BodyTrend userId={client.client_id} editable={false} />
        <ClientPhotos userId={client.client_id} />
      </div>
    </>
  );
}

function ClientPhotos({ userId }: { userId: string }) {
  const { data, error, loading, reload } = useLoad(() => fetchPhotos(userId), [userId]);
  if (loading && !data) return <Spinner label={tr`Loading photos`} />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data?.length)
    return (
      <section>
        <h2 className="label mb-2 border-b border-line pb-2">{tr`Photos`}</h2>
        <p className="py-8 text-center text-sm text-muted">{tr`No progress photos yet.`}</p>
      </section>
    );
  return (
    <>
      <PhotoCompare photos={data} />
      <PhotoTimeline photos={data} />
    </>
  );
}
