"use client";
import { tr, trText, locale } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { IconChevronRight } from "@/components/LineIcons";
import { Button, cx } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { answerText, checkinStatus, pickVoiceMime, statusText, type Answer, type CheckinFeedback, type CheckinStatus } from "@/lib/checkins";
import { getSchedule, listCheckins, voiceUrl } from "@/lib/checkins-data";

/** Hairline list of a check-in's answers. */
export function AnswerList({ answers }: { answers: Answer[] }) {
  if (!answers.length) return <p className="text-sm text-muted">{tr`No answers.`}</p>;
  return (
    <ul className="border-t border-line">
      {answers.map((a) => (
        <li key={a.id} className="border-b border-line py-3">
          <p className="text-[12.5px] text-muted">{trText(a.label)}</p>
          <p className={cx("mt-0.5 whitespace-pre-wrap text-ink", a.type === "text" ? "text-[15px]" : "num text-lg font-semibold")}>{answerText(a)}</p>
        </li>
      ))}
    </ul>
  );
}

/** Plays a voice note from the private bucket (signed URL fetched on tap). */
export function VoicePlayer({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (url) return <audio controls autoPlay src={url} className="mt-2 w-full" />;
  return (
    <div className="mt-2">
      <Button
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          try {
            setUrl(await voiceUrl(path));
          } catch (x) {
            setErr(trText((x as Error).message));
          } finally {
            setBusy(false);
          }
        }}
      >
        ▶ {busy ? tr`Loading…` : tr`Play voice note`}
      </Button>
      {err && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {err}
        </p>
      )}
    </div>
  );
}

export function FeedbackList({ items, onDelete }: { items: CheckinFeedback[]; onDelete?: (f: CheckinFeedback) => void }) {
  if (!items.length) return null;
  return (
    <ul className="border-t border-line">
      {items.map((f) => (
        <li key={f.id} className="border-b border-line py-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="label">{new Date(f.created_at).toLocaleDateString(locale(), { day: "numeric", month: "short" })}</span>
            {onDelete && (
              <button type="button" onClick={() => onDelete(f)} className="text-xs text-dim underline underline-offset-2">
                {tr`Delete`}
              </button>
            )}
          </div>
          {f.body && <p className="mt-1 whitespace-pre-wrap text-[15px] text-ink">{f.body}</p>}
          {f.voice_path && <VoicePlayer path={f.voice_path} />}
        </li>
      ))}
    </ul>
  );
}

export type VoiceClip = { blob: Blob; mime: string; ext: "webm" | "mp4"; url: string; seconds: number };

const MAX_SECONDS = 180;

/** Record a short voice note with MediaRecorder (webm, or mp4 on Safari). */
export function VoiceRecorder({ clip, onClip }: { clip: VoiceClip | null; onClip: (c: VoiceClip | null) => void }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const started = useRef(0);

  useEffect(() => {
    if (!rec) return;
    const iv = setInterval(() => {
      const s = Math.floor((Date.now() - started.current) / 1000);
      setSecs(s);
      if (s >= MAX_SECONDS && rec.state === "recording") rec.stop();
    }, 250);
    return () => clearInterval(iv);
  }, [rec]);

  useEffect(() => () => rec?.stream.getTracks().forEach((t) => t.stop()), [rec]);

  const start = async () => {
    setErr(null);
    const type = typeof MediaRecorder !== "undefined" ? pickVoiceMime((t) => MediaRecorder.isTypeSupported(t)) : null;
    if (!type || !navigator.mediaDevices?.getUserMedia) {
      setErr(tr`Voice notes aren't supported in this browser.`);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream, { mimeType: type.mime });
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: type.mime.split(";")[0] });
        onClip({ blob, mime: type.mime, ext: type.ext, url: URL.createObjectURL(blob), seconds: Math.round((Date.now() - started.current) / 1000) });
        setRec(null);
      };
      started.current = Date.now();
      setSecs(0);
      r.start(1000);
      setRec(r);
    } catch {
      setErr(tr`Microphone blocked. Allow it in your browser settings.`);
    }
  };

  if (clip)
    return (
      <div className="flex flex-col gap-2">
        <audio controls src={clip.url} className="w-full" />
        <Button size="sm" variant="ghost" onClick={() => (URL.revokeObjectURL(clip.url), onClip(null))}>
          {tr`Discard voice note`}
        </Button>
      </div>
    );
  return (
    <div>
      {rec ? (
        <Button size="sm" variant="danger" className="w-full" onClick={() => rec.stop()}>
          <span className="size-2 animate-pulse rounded-full bg-accent" aria-hidden />
          {trx`Stop · ${<span className="num">{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span>}`}
        </Button>
      ) : (
        <Button size="sm" className="w-full" onClick={() => void start()}>
          {tr`🎙 Record voice note`}
        </Button>
      )}
      {err && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {err}
        </p>
      )}
    </div>
  );
}

/** Client hub row: Check-in with due/overdue state. */
export function CheckinHubRow() {
  const { user } = useAuth();
  const [st, setSt] = useState<CheckinStatus | null>(null);
  useEffect(() => {
    if (!user) return;
    let alive = true;
    Promise.all([getSchedule(user.id), listCheckins(user.id, 8)])
      .then(([s, list]) => alive && setSt(checkinStatus(s, new Date(), Object.fromEntries(list.map((c) => [c.due_on, c.status])))))
      .catch(() => alive && setSt(null));
    return () => {
      alive = false;
    };
  }, [user]);
  const hot = st?.state === "open" || st?.state === "overdue";
  return (
    <Link href="/trainer/checkin" className="flex min-h-[68px] items-center gap-3">
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[16px] font-semibold text-ink">
          {tr`Check-in`}
          {hot && <span className="rounded-md bg-accent/15 px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-accent">{st.state === "overdue" ? tr`Overdue` : tr`Due`}</span>}
        </span>
        <span className="mt-0.5 block truncate text-[12.5px] text-muted">{st ? statusText(st) : tr`Weekly questions for your trainer`}</span>
      </span>
      <IconChevronRight className="size-4 text-dim" />
    </Link>
  );
}

/** Plain hairline link row. */
export function LinkRow({ href, title, body }: { href: string; title: string; body: string }) {
  return (
    <Link href={href} className="flex min-h-[68px] items-center gap-3">
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold text-ink">{title}</span>
        <span className="mt-0.5 block truncate text-[12.5px] text-muted">{body}</span>
      </span>
      <IconChevronRight className="size-4 text-dim" />
    </Link>
  );
}
