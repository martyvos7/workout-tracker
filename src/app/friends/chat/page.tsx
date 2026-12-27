"use client";
import { tr } from "@/lib/i18n";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ChatView } from "@/components/ChatView";
import { Spinner } from "@/components/ui";

/** Trainer <-> client chat (friends can't message any more, martyn 2026-12-21). */
export default function ChatPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Chat />
    </Suspense>
  );
}

function Chat() {
  const params = useSearchParams();
  return <ChatView id={params.get("id") ?? ""} username={params.get("u") || tr`Friend`} workoutId={params.get("workout")} />;
}
