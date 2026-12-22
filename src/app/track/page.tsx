"use client";
import { tr } from "@/lib/i18n";
import Link from "next/link";
import { IconChevronRight } from "@/components/LineIcons";
import { BodyTrend } from "@/components/tracking/BodyTrend";
import { PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";

/** Your body numbers: weight trend, 7-day averages, past days. */
export default function TrackPage() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader title={tr`Body`} back="/" />
      {!user ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-6">
          <Link href="/track/photos" className="flex min-h-[60px] items-center gap-3 border-y border-line">
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-semibold text-ink">{tr`Progress photos`}</span>
              <span className="mt-0.5 block truncate text-[12.5px] text-muted">{tr`Front, side and back. Compare two dates.`}</span>
            </span>
            <IconChevronRight className="size-4 text-dim" />
          </Link>
          <BodyTrend userId={user.id} editable />
        </div>
      )}
    </>
  );
}
