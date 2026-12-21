"use client";
/** Coach cue + "Watch form" (workout screen) and the trainer's video/cue editor (plan, exercise screens). */
import { tr, trText } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Button, cx, Field, inputCls, Sheet, Spinner } from "@/components/ui";
import { getMyMedia, removeMyVideo, saveMyMedia, signedVideoUrl, uploadMyVideo } from "@/lib/coach";
import { linkSource, VIDEO_TYPES, type ExerciseMedia, type VideoSource } from "@/lib/coaching";

const PlayIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
    <path d="M8 5.5v13l10.5-6.5z" />
  </svg>
);

/** One line under the exercise name: the coach's cue and a small "Watch form" button. */
export function CoachLine({ cue, video, title, className }: { cue: string | null; video: VideoSource | null; title: string; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!cue && !video) return null;
  const external = video?.kind === "link";
  return (
    <div className={cx("mt-1.5 flex items-start gap-2", className)}>
      {cue && <p className="min-w-0 flex-1 text-[13px] leading-snug text-muted">{cue}</p>}
      {video &&
        (external ? (
          <a
            href={video.href}
            target="_blank"
            rel="noopener noreferrer"
            className={cx("-my-1 inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md px-1.5 text-[13px] font-semibold text-accent active:opacity-70", !cue && "-ml-1.5")}
          >
            <PlayIcon className="size-3.5" />
            {tr`Watch form`}
          </a>
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className={cx("-my-1 inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md px-1.5 text-[13px] font-semibold text-accent active:opacity-70", !cue && "-ml-1.5")}
          >
            <PlayIcon className="size-3.5" />
            {tr`Watch form`}
          </button>
        ))}
      {video && !external && <VideoSheet open={open} onClose={() => setOpen(false)} title={title} video={video} />}
    </div>
  );
}

export function VideoSheet({ open, onClose, title, video }: { open: boolean; onClose: () => void; title: string; video: VideoSource }) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {open && <VideoPlayer video={video} />}
    </Sheet>
  );
}

function VideoPlayer({ video }: { video: VideoSource }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const path = video.kind === "upload" ? video.path : null;
  useEffect(() => {
    if (!path) return;
    let alive = true;
    signedVideoUrl(path).then(
      (u) => alive && setUrl(u),
      (e) => alive && setErr(trText((e as Error).message) || tr`Could not load the video`),
    );
    return () => {
      alive = false;
    };
  }, [path]);

  if (video.kind === "youtube")
    return (
      <div className="aspect-video w-full overflow-hidden rounded-xl bg-black">
        <iframe
          src={video.embed}
          title={tr`Form video`}
          className="size-full"
          allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
    );
  if (video.kind === "link")
    return (
      <a href={video.href} target="_blank" rel="noopener noreferrer" className="block break-all text-accent underline">
        {video.href}
      </a>
    );
  if (err)
    return (
      <p role="alert" className="text-sm text-danger">
        {err}
      </p>
    );
  if (!url) return <Spinner label={tr`Loading video`} />;
  return <video src={url} controls playsInline preload="metadata" className="max-h-[70dvh] w-full rounded-xl bg-black" />;
}

/**
 * Trainer: their own form video (link or upload) and cue for an exercise, shown to all their clients.
 */
export function TrainerMediaEditor({ trainerId, exerciseId, exerciseName }: { trainerId: string; exerciseId: string; exerciseName: string }) {
  const [loaded, setLoaded] = useState<ExerciseMedia | null | undefined>(undefined);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getMyMedia(trainerId, exerciseId).then(
      (m) => alive && setLoaded(m),
      (e) => alive && setLoadErr(trText((e as Error).message)),
    );
    return () => {
      alive = false;
    };
  }, [trainerId, exerciseId]);
  if (loadErr)
    return (
      <p role="alert" className="text-sm text-danger">
        {loadErr}
      </p>
    );
  if (loaded === undefined) return <Spinner label={tr`Loading video`} />;
  return <MediaForm key={exerciseId} trainerId={trainerId} exerciseId={exerciseId} exerciseName={exerciseName} initial={loaded} />;
}

function MediaForm({ trainerId, exerciseId, exerciseName, initial }: { trainerId: string; exerciseId: string; exerciseName: string; initial: ExerciseMedia | null }) {
  const [link, setLink] = useState(initial?.video_url ?? "");
  const [cue, setCue] = useState(initial?.cue ?? "");
  const [path, setPath] = useState<string | null>(initial?.video_path ?? null);
  const [busy, setBusy] = useState<null | "save" | "upload" | "remove">(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [preview, setPreview] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const run = async (kind: "save" | "upload" | "remove", fn: () => Promise<void>) => {
    setErr(null);
    setSaved(false);
    setBusy(kind);
    try {
      await fn();
      setSaved(true);
    } catch (e) {
      setErr(trText((e as Error).message) || tr`Could not save`);
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run("save", async () => {
      const m = await saveMyMedia(trainerId, exerciseId, { video_url: link, cue, video_path: path });
      setLink(m?.video_url ?? "");
      setCue(m?.cue ?? "");
    });

  const upload = (f: File) =>
    run("upload", async () => {
      const p = await uploadMyVideo(trainerId, exerciseId, f);
      // Keep the old file only if its name differs (different extension).
      if (path && path !== p) await removeMyVideo(path).catch(() => {});
      await saveMyMedia(trainerId, exerciseId, { video_url: link, cue, video_path: p });
      setPath(p);
    });

  const removeUpload = () =>
    run("remove", async () => {
      if (!path) return;
      await saveMyMedia(trainerId, exerciseId, { video_url: link, cue, video_path: null });
      await removeMyVideo(path).catch(() => {});
      setPath(null);
    });

  const source: VideoSource | null = path ? { kind: "upload", path } : linkSource(link);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-dim">{tr`Your clients see this video and cue whenever ${exerciseName} is in their workout.`}</p>
      <Field label={tr`Video link`} hint={tr`YouTube plays in the app. Other links open in a new tab.`}>
        <input className={inputCls} value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://youtu.be/…" />
      </Field>
      <Field label={tr`Cue for this exercise`}>
        <input className={inputCls} value={cue} onChange={(e) => setCue(e.target.value)} maxLength={280} placeholder={tr`e.g. Ribs down, squeeze at the top`} />
      </Field>
      <div className="border-y border-line py-2">
        <div className="flex min-h-11 items-center gap-2">
          <span className="min-w-0 flex-1 text-sm">
            <span className="block font-medium text-ink">{tr`Uploaded video`}</span>
            <span className="block text-xs text-dim">{path ? tr`Plays instead of the link` : tr`MP4, MOV or WebM, up to 50 MB`}</span>
          </span>
          {path && (
            <Button size="sm" variant="ghost" onClick={removeUpload} disabled={!!busy}>
              {busy === "remove" ? tr`Removing…` : tr`Remove`}
            </Button>
          )}
          <Button size="sm" onClick={() => file.current?.click()} disabled={!!busy}>
            {busy === "upload" ? tr`Uploading…` : path ? tr`Replace` : tr`Upload`}
          </Button>
        </div>
        <input
          ref={file}
          type="file"
          accept={VIDEO_TYPES.join(",")}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
      </div>
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
      {saved && !err && (
        <p role="status" className="text-sm text-muted">
          {tr`Saved.`}
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="primary" className="flex-1" onClick={save} disabled={!!busy}>
          {busy === "save" ? tr`Saving…` : tr`Save video and cue`}
        </Button>
        {source && (
          <Button onClick={() => (source.kind === "link" ? window.open(source.href, "_blank", "noopener,noreferrer") : setPreview(true))}>
            <PlayIcon className="size-4" />
            {tr`Preview`}
          </Button>
        )}
      </div>
      {source && source.kind !== "link" && <VideoSheet open={preview} onClose={() => setPreview(false)} title={exerciseName} video={source} />}
    </div>
  );
}
