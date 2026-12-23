"use client";
import { tr } from "@/lib/i18n";
import { PersonAvatar } from "@/components/PersonAvatar";
import { ChatView } from "@/components/ChatView";
import { CoachingBar } from "@/components/CoachingBar";
import { EmptyState, PageHeader, Spinner } from "@/components/ui";
import { useChatThreads } from "@/lib/trainer";

/** Client's Trainer tab: coaching shortcuts pinned at the top, chat with the trainer below. */
export default function TrainerPage() {
  const threads = useChatThreads();
  const trainer = threads?.find((t) => t.role === "trainer");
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
      <PageHeader title={tr`Trainer`} subtitle={trainer.username} />
      <CoachingBar />
      <div className="mt-4 flex items-center gap-3 border-b border-line pb-3">
        <PersonAvatar id={trainer.other_id} role="trainer" name={trainer.username} size={36} />
        <div className="min-w-0 leading-tight">
          <p className="truncate font-semibold text-ink">{trainer.username}</p>
          <p className="text-[12.5px] text-muted">{tr`Your trainer`}</p>
        </div>
      </div>
      <ChatView id={trainer.other_id} username={trainer.username} embedded />
    </>
  );
}
