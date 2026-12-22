"use client";
import { tr, trText } from "@/lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { IconMic, IconPause, IconPlay, IconSend, IconTrash } from "@/components/LineIcons";
import { cx } from "@/components/ui";
import { clock, MAX_VOICE_SECONDS, pickMessageMime } from "@/lib/voice";
import { loadVoiceUrls, readyVoiceUrl, removeVoiceFile, sendVoiceMessage, type VoiceClip } from "@/lib/voice-data";

// Only one voice message plays at a time.
let playing: HTMLAudioElement | null = null;
const stopPlaying = () => playing?.pause();

/** Play button, position and length inside a chat bubble. */
export function VoiceBubble({ path, seconds, mine }: { path: string; seconds: number; mine: boolean }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(0);
  const [err, setErr] = useState(false);

  useEffect(
    () => () => {
      audio.current?.pause();
      if (playing === audio.current) playing = null;
    },
    [],
  );

  const toggle = async () => {
    const a = (audio.current ??= new Audio());
    if (!a.paused) return a.pause();
    setErr(false);
    try {
      let url = readyVoiceUrl(path);
      if (!url) {
        setBusy(true);
        await loadVoiceUrls([path]);
        url = readyVoiceUrl(path);
        if (!url) throw new Error("unavailable");
      }
      if (a.src !== url) {
        a.src = url;
        // Carry on from where the bar is (a link that expired halfway, or a bar moved before playing).
        if (at) a.currentTime = at;
      }
      a.onplay = () => setOn(true);
      a.onpause = () => setOn(false);
      a.ontimeupdate = () => setAt(a.currentTime);
      a.onended = () => {
        setOn(false);
        setAt(0);
        a.currentTime = 0;
      };
      if (playing !== a) stopPlaying();
      playing = a;
      await a.play();
    } catch (e) {
      // Paused before it got going, or the phone wants one more tap: the button simply stays on play.
      if (!["AbortError", "NotAllowedError"].includes((e as Error).name)) setErr(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="block">
      <span className="flex min-w-56 items-center gap-3">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void toggle();
          }}
          disabled={busy}
          aria-label={on ? tr`Pause voice message` : tr`Play voice message`}
          className={cx("-ml-1.5 grid size-11 shrink-0 place-items-center rounded-full disabled:opacity-60", mine ? "bg-black/15" : "bg-accent text-accent-ink")}
        >
          {on ? <IconPause className="size-5" /> : <IconPlay className="size-5" />}
        </button>
        <input
          type="range"
          min={0}
          max={seconds}
          step={0.1}
          value={Math.min(at, seconds)}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            const t = Number(e.target.value);
            setAt(t);
            if (audio.current?.src) audio.current.currentTime = t;
          }}
          aria-label={tr`Position in voice message`}
          aria-valuetext={clock(at)}
          style={{ "--at": `${(Math.min(at, seconds) / seconds) * 100}%` } as React.CSSProperties}
          className={cx("voice-range h-11 min-w-0 flex-1 cursor-pointer", mine ? "text-accent-ink" : "text-accent")}
        />
        <span className={cx("num w-9 shrink-0 text-right text-[12.5px]", mine ? "text-accent-ink/80" : "text-muted")}>{clock(on || at ? at : seconds)}</span>
      </span>
      {err && (
        <span role="alert" className="block text-[12.5px] opacity-80">
          {tr`Couldn't play this. Check your connection and try again.`}
        </span>
      )}
    </span>
  );
}

type Phase = "idle" | "starting" | "recording" | "ready" | "sending";

/** Recording state for the composer: start, cancel, and stop + send in one tap. */
export function useVoiceRecorder(me: string | undefined, to: string, onSent: () => Promise<void>) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const clip = useRef<VoiceClip | null>(null);
  const after = useRef<"keep" | "send" | "drop">("keep");
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      after.current = "drop";
      if (rec.current?.state === "recording") rec.current.stop();
    };
  }, []);

  const upload = useCallback(async () => {
    if (!clip.current || !me) return;
    setPhase("sending");
    setError(null);
    try {
      await sendVoiceMessage(me, to, clip.current);
    } catch (e) {
      // Keep the recording so it can be sent again.
      if (!alive.current) return;
      setError(trText((e as Error).message));
      setPhase("ready");
      return;
    }
    clip.current = null;
    if (!alive.current) return;
    setPhase("idle");
    await onSent();
  }, [me, to, onSent]);

  const start = useCallback(async () => {
    setError(null);
    const type = typeof MediaRecorder !== "undefined" ? pickMessageMime((t) => MediaRecorder.isTypeSupported(t)) : null;
    if (!type || !navigator.mediaDevices?.getUserMedia) {
      setError(tr`Voice notes aren't supported in this browser.`);
      return;
    }
    stopPlaying();
    setPhase("starting");
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const tracks = stream.getTracks();
      if (!alive.current) return tracks.forEach((t) => t.stop());
      const r = new MediaRecorder(stream, { mimeType: type.mime, audioBitsPerSecond: 48_000 });
      const chunks: Blob[] = [];
      const began = Date.now();
      const tick = setInterval(() => {
        const s = (Date.now() - began) / 1000;
        setSeconds(s);
        if (s >= MAX_VOICE_SECONDS && r.state === "recording") r.stop();
      }, 200);
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      // Also runs when the phone ends the recording itself (a call, the screen locking): it's kept, ready to send.
      r.onstop = () => {
        clearInterval(tick);
        tracks.forEach((t) => t.stop());
        rec.current = null;
        if (!alive.current) return;
        const secs = (Date.now() - began) / 1000;
        if (after.current === "drop" || !chunks.length) return setPhase("idle");
        clip.current = { blob: new Blob(chunks, { type: type.mime.split(";")[0] }), ext: type.ext, seconds: Math.min(secs, MAX_VOICE_SECONDS) };
        setSeconds(clip.current.seconds);
        if (after.current === "send") void upload();
        else setPhase("ready");
      };
      after.current = "keep";
      rec.current = r;
      setSeconds(0);
      r.start(1000);
      setPhase("recording");
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      if (!alive.current) return;
      setError(tr`Microphone blocked. Allow it in your browser settings.`);
      setPhase("idle");
    }
  }, [upload]);

  const send = useCallback(() => {
    if (rec.current?.state === "recording") {
      after.current = "send";
      setPhase("sending");
      rec.current.stop();
    } else void upload();
  }, [upload]);

  const cancel = useCallback(() => {
    setError(null);
    if (rec.current?.state === "recording") {
      after.current = "drop";
      rec.current.stop();
      return;
    }
    if (clip.current?.path) removeVoiceFile(clip.current.path);
    clip.current = null;
    setPhase("idle");
  }, []);

  return { phase, seconds, error, start, send, cancel };
}

export function MicButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={tr`Record voice message`} className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink disabled:opacity-40">
      <IconMic className="size-5" />
    </button>
  );
}

/** Replaces the composer while recording: discard, running time, send. */
export function RecordingBar({ voice }: { voice: ReturnType<typeof useVoiceRecorder> }) {
  const { phase, seconds } = voice;
  const live = phase === "recording";
  return (
    <div className="flex items-center gap-2 pb-2">
      <button type="button" onClick={voice.cancel} disabled={phase === "sending"} aria-label={tr`Discard recording`} className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-muted disabled:opacity-40">
        <IconTrash className="size-5" />
      </button>
      <div className="flex min-h-11 flex-1 items-center gap-2.5 rounded-2xl border border-line bg-surface-2 px-4">
        <span aria-hidden className={cx("size-2.5 rounded-full bg-accent", live && "animate-pulse")} />
        <span className="flex-1 text-[15px] text-muted">{live ? tr`Recording…` : phase === "sending" ? tr`Sending…` : tr`Ready to send`}</span>
        <span className="num text-[15px] font-semibold text-ink">{clock(seconds)}</span>
      </div>
      <button type="button" onClick={voice.send} disabled={phase === "sending"} aria-label={tr`Send voice message`} className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink disabled:opacity-40">
        <IconSend className="size-5" />
      </button>
    </div>
  );
}
