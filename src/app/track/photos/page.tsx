"use client";
import { tr, trText } from "@/lib/i18n";
import { useRef, useState } from "react";
import { PhotoCompare } from "@/components/tracking/PhotoCompare";
import { PhotoTimeline } from "@/components/tracking/PhotoTimeline";
import { cx, EmptyState, ErrorState, Field, inputCls, PageHeader, Segmented, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { addPhoto, dayKey, deletePhoto, fetchPhotos, POSES, poseLabel, type Pose, type ProgressPhoto } from "@/lib/tracking";
import { useLoad } from "@/lib/useLoad";

/** Progress photos: add front/side/back, see them by date, compare two dates. Only you and your trainer can see them. */
export default function PhotosPage() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader title={tr`Photos`} subtitle={tr`Only you and your trainer see these`} back="/track" />
      {!user ? <Spinner /> : <Photos userId={user.id} />}
    </>
  );
}

function Photos({ userId }: { userId: string }) {
  const today = dayKey();
  const { data, error, loading, reload, setData } = useLoad(() => fetchPhotos(userId), [userId]);
  const [pose, setPose] = useState<Pose>("front");
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setMsg(null);
    setBusy(true);
    try {
      const p = await addPhoto(userId, file, pose, day);
      setData((cur) => [p, ...(cur ?? [])]);
      setMsg({ ok: true, text: tr`Photo saved.` });
    } catch (e) {
      setMsg({ ok: false, text: tr`Couldn't save the photo: ${trText((e as Error).message)}` });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const remove = async (p: ProgressPhoto) => {
    await deletePhoto(p);
    setData((cur) => (cur ?? []).filter((x) => x.id !== p.id));
  };

  return (
    <div className="flex flex-col gap-7">
      <section className="flex flex-col gap-3">
        <h2 className="label border-b border-line pb-2">{tr`Add a photo`}</h2>
        <Segmented label={tr`Pose`} value={pose} onChange={setPose} options={POSES} />
        <Field label={tr`Date`}>
          <input className={inputCls} type="date" max={today} value={day} onChange={(e) => e.target.value && e.target.value <= today && setDay(e.target.value)} />
        </Field>
        <label
          className={cx(
            "flex min-h-12 cursor-pointer items-center justify-center rounded-xl bg-accent px-5 font-semibold text-accent-ink active:scale-[0.98]",
            busy && "pointer-events-none opacity-60",
          )}
        >
          {busy ? tr`Saving…` : tr`Take or choose photo: ${poseLabel(pose)}`}
          <input ref={input} type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy} onChange={(e) => void upload(e.target.files?.[0])} />
        </label>
        {msg && (
          <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-muted" : "text-sm text-danger"}>
            {msg.text}
          </p>
        )}
      </section>

      {loading && !data ? (
        <Spinner />
      ) : error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data?.length ? (
        <EmptyState title={tr`No photos yet`} body={tr`Take a front, side and back photo in the same light every few weeks. Changes are easier to see than on the scale.`} />
      ) : (
        <>
          <PhotoCompare photos={data} />
          <PhotoTimeline photos={data} onDelete={remove} />
        </>
      )}
    </div>
  );
}
