"use client";
import { tr } from "@/lib/i18n";
import { BrandCard } from "@/components/Brand";
import { ChatView } from "@/components/ChatView";
import { CoachingBar } from "@/components/CoachingBar";
import { EmptyState, PageHeader, Spinner } from "@/components/ui";
import { getBrand, NO_BRAND } from "@/lib/brand";
import { usePicture } from "@/lib/avatars";
import { useChatThreads } from "@/lib/trainer";
import { useLoad } from "@/lib/useLoad";

/** Client's Trainer tab: coaching shortcuts pinned at the top, chat with the trainer below. */
export default function TrainerPage() {
  const threads = useChatThreads();
  const trainer = threads?.find((t) => t.role === "trainer");
  const trainerId = trainer?.other_id ?? "";
  const { data: brand } = useLoad(() => (trainerId ? getBrand(trainerId) : Promise.resolve(NO_BRAND)), [trainerId]);
  const photo = usePicture(trainerId, trainerId ? "trainer" : undefined);
  if (threads === null) return <Spinner />;
  if (!trainer)
    return (
      <>
        <PageHeader title={tr`Trainer`} />
        <EmptyState title={tr`No trainer yet`} body={tr`When a trainer adds you as a client, you can message them here.`} />
      </>
    );
  return (
    <>
      <PageHeader title={tr`Trainer`} subtitle={brand?.name || trainer.username} />
      <CoachingBar />
      <div className="mt-4 border-b border-line pb-3">
        <BrandCard brand={brand ?? NO_BRAND} username={trainer.username} photo={photo} />
      </div>
      <ChatView id={trainer.other_id} username={trainer.username} embedded />
    </>
  );
}
