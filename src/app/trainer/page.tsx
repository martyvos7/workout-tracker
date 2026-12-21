"use client";
import { tr } from "@/lib/i18n";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { CheckinHubRow } from "@/components/CheckinParts";
import { ChatView } from "@/components/ChatView";
import { IntakeLinkRow } from "@/components/Intake";
import { IconChevronRight } from "@/components/LineIcons";
import { EmptyState, PageHeader, Spinner } from "@/components/ui";
import { useChatThreads } from "@/lib/trainer";

/** Client's Trainer tab (martyn): messages for now; later a hub for form videos, nutrition goals and more. */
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
      <div className="mb-4 flex items-center gap-3">
        <Avatar src={trainer.avatar_url} name={trainer.username} size={40} />
        <div className="min-w-0 leading-tight">
          <p className="truncate font-semibold text-ink">{trainer.username}</p>
          <p className="text-[12.5px] text-muted">{tr`Your trainer`}</p>
        </div>
      </div>
      <h2 className="label border-b border-line pb-2">{tr`Coaching`}</h2>
      <ul className="mb-6">
        <IntakeLinkRow />
        <li className="border-b border-line">
          <CheckinHubRow />
        </li>
        <HubRow href="/nutrition" title={tr`Nutrition`} body={tr`Food log, targets and meal plan`} />
        <HubRow href="/track" title={tr`Body & photos`} body={tr`Weight, steps, water and progress photos`} />
      </ul>
      <h2 className="label border-b border-line pb-2">{tr`Messages`}</h2>
      <ChatView id={trainer.other_id} username={trainer.username} embedded />
    </>
  );
}

function HubRow({ href, title, body }: { href: string; title: string; body: string }) {
  return (
    <li className="border-b border-line">
      <Link href={href} className="flex min-h-[60px] items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-semibold text-ink">{title}</span>
          <span className="mt-0.5 block truncate text-[12.5px] text-muted">{body}</span>
        </span>
        <IconChevronRight className="size-4 text-dim" />
      </Link>
    </li>
  );
}
