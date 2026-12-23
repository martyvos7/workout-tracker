"use client";
import { ClientList } from "@/components/clients/ClientList";
import { EmptyState } from "@/components/ui";
import { tr } from "@/lib/i18n";
import { useWide } from "@/lib/useWide";

/** Trainer: the client list. On a wide screen AppShell shows the list beside every client screen, so here is only a hint. */
export default function ClientsPage() {
  return useWide() ? (
    <div className="pt-24">
      <EmptyState title={tr`Pick a client`} body={tr`Their plan, progress, check-ins and chat open here.`} />
    </div>
  ) : (
    <ClientList />
  );
}
