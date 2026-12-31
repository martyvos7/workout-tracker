"use client";
import { tr, trText } from "@/lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconClose, IconEye, IconImage, IconOnce, IconPlay } from "@/components/LineIcons";
import { SwitchRow } from "@/components/settings/rows";
import { Button, cx, Sheet } from "@/components/ui";
import { clock } from "@/lib/voice";
import { dropVideo, openOnceVideo, prepareVideo, sendVideo, type VideoDraft, videoUrl } from "@/lib/chat-videos";
import { dropPhoto, loadPhotoUrl, openOncePhoto, type PhotoDraft, preparePhoto, readyPhotoUrl, sendPhoto } from "@/lib/chat-photos";
import { isNetworkError } from "@/lib/supabase";
import { uid } from "@/lib/uid";

const DOUBLE_TAP_MS = 350;

// ---------------------------------------------------------------- sending

type Draft = { photo: PhotoDraft; video?: undefined } | { video: VideoDraft; photo?: undefined };
const dropDraft = (d: Draft) => (d.video ? dropVideo(d.video) : dropPhoto(d.photo));

/** Picks a photo or video, then asks for a caption and whether it's view once. `text`: what's typed in the chat already. */
export function PhotoButton({ me, to, username, text, onSent, onError }: { me: string | undefined; to: string; username: string; text: string; onSent: () => Promise<void>; onError: (message: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** How far a picked video is with being made smaller (0 to 1), and the way to stop it. */
  const [progress, setProgress] = useState<number | null>(null);
  const preparing = useRef<AbortController | null>(null);
  useEffect(() => () => preparing.current?.abort(), []);
  const [caption, setCaption] = useState("");
  const [once, setOnce] = useState(false);
  const [busy, setBusy] = useState<"reading" | "sending" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    onError(null);
    setBusy("reading");
    const stop = (preparing.current = new AbortController());
    try {
      let d: Draft;
      if (file.type.startsWith("video/")) {
        setProgress(0);
        d = { video: await prepareVideo(file, setProgress, stop.signal) };
      } else d = { photo: await preparePhoto(file) };
      if (stop.signal.aborted) return dropDraft(d);
      setCaption(text.trim());
      setOnce(false);
      setError(null);
      setDraft(d);
    } catch (e) {
      if (!stop.signal.aborted) onError(trText((e as Error).message));
    } finally {
      setProgress(null);
      setBusy(null);
    }
  };

  const close = useCallback(() => {
    if (busy === "reading") preparing.current?.abort();
    if (busy) return;
    if (draft) dropDraft(draft);
    setDraft(null);
  }, [busy, draft]);

  const send = async () => {
    if (!draft || !me || busy) return;
    setBusy("sending");
    setError(null);
    try {
      if (draft.video) await sendVideo(me, to, draft.video, caption.trim(), once);
      else await sendPhoto(me, to, draft.photo, caption.trim(), once);
    } catch (e) {
      // The photo stays here so it can be sent again.
      setError(trText((e as Error).message));
      setBusy(null);
      return;
    }
    // Also removes what was uploaded for a normal message but then sent as view once. The server keeps sent files.
    dropDraft(draft);
    setDraft(null);
    setBusy(null);
    await onSent();
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*,video/*"
        hidden
        data-testid="chat-photo-input"
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <button type="button" onClick={() => input.current?.click()} disabled={!!busy} aria-label={tr`Send a photo or video`} className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-muted disabled:opacity-40">
        {busy === "reading" ? <span aria-hidden className="size-5 animate-spin rounded-full border-2 border-line border-t-accent" /> : <IconImage className="size-5" />}
      </button>
      <Sheet open={!!draft || progress !== null} onClose={close} title={progress !== null || draft?.video ? tr`Send a video` : tr`Send a photo`}>
        {progress !== null && (
          <div role="status" className="pb-6 pt-2">
            <p className="num mb-3 text-[15px] text-muted">{tr`Getting your video ready… ${Math.round(progress * 100)}%`}</p>
            <div className="h-1.5 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${progress * 100}%` }} />
            </div>
            <p className="mt-3 text-[13px] text-muted">{tr`Keep the app open. Making it smaller helps it send faster.`}</p>
          </div>
        )}
        {draft && (
          <>
            {draft.video ? (
              <video src={draft.video.url} poster={draft.video.poster.url} controls playsInline preload="metadata" aria-label={tr`Your video`} className="mx-auto max-h-[32dvh] rounded-2xl object-contain" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- a local preview, nothing to optimise
              <img src={draft.photo.url} alt={tr`Your photo`} className="mx-auto max-h-[32dvh] rounded-2xl object-contain" />
            )}
            <input
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              maxLength={1000}
              placeholder={tr`Add a caption`}
              aria-label={tr`Add a caption`}
              className="mt-3 min-h-11 w-full rounded-2xl border border-line bg-surface-2 px-4 text-base text-ink outline-none placeholder:text-dim focus:border-accent"
            />
            <SwitchRow label={tr`View once`} hint={tr`${username} can open it one time, then it's deleted.`} on={once} onChange={setOnce} />
            {once && <p className="mb-3 text-[13px] leading-snug text-muted">{tr`It only shows while they hold the screen, with their name across it. That makes screenshots harder, but can't fully stop them.`}</p>}
            {error && (
              <p role="alert" className="mb-3 text-sm text-danger">
                {error}
              </p>
            )}
            <Button variant="primary" size="lg" className="mt-1 w-full" disabled={!!busy} onClick={() => void send()}>
              {busy === "sending" ? tr`Sending…` : once ? tr`Send as view once` : tr`Send`}
            </Button>
          </>
        )}
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------- normal photos

/** Black full-screen layer on top of everything, with a close button. Taps in it don't reach the chat bubble it was opened from. */
function FullScreen({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const scroll = document.body.style.overflow;
    ref.current?.focus({ preventScroll: true });
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = scroll;
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()} className="fixed inset-0 z-[60] bg-black text-white outline-none">
      {children}
      <button type="button" onClick={onClose} aria-label={tr`Close`} className="absolute right-3 top-[calc(0.75rem+env(safe-area-inset-top))] grid size-11 place-items-center rounded-full bg-black/60 text-white">
        <IconClose className="size-5" />
      </button>
    </div>,
    document.body,
  );
}

/** A photo in a chat bubble, or the first frame of a video. One tap opens it full screen; a double tap hearts the message (the bubble handles that). */
export function PhotoBubble({ path, w, h, caption, video }: { path: string; w: number; h: number; caption: string | null; video?: { path: string; seconds: number } }) {
  const [url, setUrl] = useState(() => readyPhotoUrl(path));
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const tap = useRef<ReturnType<typeof setTimeout> | null>(null);
  const label = caption || (video ? tr`Video` : tr`Photo`);

  const load = useCallback(async () => {
    try {
      const u = await loadPhotoUrl(path);
      setUrl(u);
      setFailed(!u);
    } catch {
      setFailed(true);
    }
  }, [path]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only sets state once the link has arrived
    void load();
  }, [load]);
  useEffect(() => () => void (tap.current && clearTimeout(tap.current)), []);
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (failed) {
            setFailed(false);
            return void load();
          }
          if (tap.current) {
            clearTimeout(tap.current);
            tap.current = null;
            return;
          }
          tap.current = setTimeout(() => {
            tap.current = null;
            // The link may have expired while the chat stayed open.
            void load().then(() => setOpen(true));
          }, DOUBLE_TAP_MS);
        }}
        aria-label={video ? tr`Play video` : tr`Open photo`}
        style={{ aspectRatio: `${w} / ${h}`, width: `min(16rem, 66vw, ${((20 * w) / h).toFixed(2)}rem)` }}
        className={cx("relative block min-w-24 overflow-hidden rounded-xl bg-black/20", caption && "mb-1.5")}
      >
        {failed ? (
          <span className="absolute inset-0 grid place-items-center p-2 text-center text-[12.5px]">{tr`Couldn't load the photo.`}</span>
        ) : (
          url && (
            // eslint-disable-next-line @next/next/no-img-element -- private link that expires, can't go through the image optimiser
            <img src={url} alt="" draggable={false} onError={() => setFailed(true)} className="size-full object-cover" />
          )
        )}
        {video && !failed && (
          <>
            <span className="absolute inset-0 m-auto grid size-12 place-items-center rounded-full bg-black/60 text-white">
              <IconPlay className="size-6" />
            </span>
            <span className="num absolute bottom-1.5 right-1.5 rounded-md bg-black/60 px-1.5 py-0.5 text-[11.5px] font-semibold text-white">{clock(video.seconds)}</span>
          </>
        )}
      </button>
      {open && (video || url) && (
        <FullScreen label={label} onClose={close}>
          {video ? (
            <VideoPlayer path={video.path} poster={url} label={label} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url!} alt={label} className="size-full object-contain" />
          )}
        </FullScreen>
      )}
    </>
  );
}

function VideoPlayer({ path, poster, label }: { path: string; poster: string | null; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    videoUrl(path).then(
      (u) => !gone && setUrl(u),
      () => !gone && setFailed(true),
    );
    return () => void (gone = true);
  }, [path]);
  return (
    <>
      {/* Room at the top so the player's own buttons don't sit under the close button. */}
      <video src={url ?? undefined} poster={poster ?? undefined} controls autoPlay playsInline onError={() => url && setFailed(true)} aria-label={label} className="absolute inset-x-0 bottom-0 top-[calc(4rem+env(safe-area-inset-top))] h-[calc(100%-4rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full object-contain" />
      {failed && (
        <p role="alert" className="absolute inset-x-8 top-1/2 rounded-xl bg-black/80 p-4 text-center text-[15px]">
          {tr`Couldn't play this. Check your connection and try again.`}
        </p>
      )}
    </>
  );
}

// ---------------------------------------------------------------- view-once photos and videos

/** View-once photo or video in a bubble: never a preview. `opened` is null when we may not say (a client's photo to their trainer). */
export function OnceBubble({ id, mine, opened, caption, viewer, video, onOpened }: { id: string; video: boolean; mine: boolean; opened: boolean | null; caption: string | null; viewer: string; onOpened: () => void }) {
  const [open, setOpen] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const canOpen = !mine && !opened;
  const row = (
    <>
      <span className={cx("grid size-10 shrink-0 place-items-center rounded-full", mine ? "bg-black/15" : canOpen ? "bg-accent text-accent-ink" : "bg-surface text-dim")}>
        <IconOnce className="size-5" />
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block text-[15px] font-bold">{video ? tr`View-once video` : tr`View-once photo`}</span>
        {(canOpen || opened) && <span className={cx("block text-[12.5px]", mine ? "text-accent-ink/80" : "text-muted")}>{opened ? tr`Opened` : tr`Tap to open`}</span>}
      </span>
    </>
  );
  const cls = cx("-mx-1.5 flex min-w-48 items-center gap-3 py-0.5 pr-2 text-left", caption && "mb-1.5");
  return (
    <>
      {canOpen ? (
        <button
          type="button"
          className={cls}
          onClick={(e) => {
            e.stopPropagation();
            if (video) player.current = makePlayer();
            setOpen(true);
          }}
        >
          {row}
        </button>
      ) : (
        <span className={cls}>{row}</span>
      )}
      {open && <OnceViewer id={id} viewer={viewer} video={video} playerRef={player} onClose={close} onOpened={onOpened} />}
    </>
  );
}

/**
 * The element a view-once video plays in. Made during the tap that opens the viewer: phones only allow sound on a
 * video that was started by a tap, and holding the screen doesn't count as one.
 */
function makePlayer(): HTMLVideoElement {
  const v = document.createElement("video");
  v.playsInline = true;
  v.loop = true;
  v.disablePictureInPicture = true;
  v.disableRemotePlayback = true;
  v.className = "pointer-events-none absolute inset-0 size-full object-contain";
  v.style.visibility = "hidden";
  v.play().catch(() => {});
  return v;
}

/** Draw the viewer's name all over the canvas, on top of the photo if there is one, so a screenshot shows who took it. */
function paint(canvas: HTMLCanvasElement, bmp: { width: number; height: number }, name: string, photo?: ImageBitmap) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  if (photo) ctx.drawImage(photo, 0, 0);
  const size = Math.max(16, Math.round(Math.max(bmp.width, bmp.height) / 32));
  ctx.font = `700 ${size}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.lineWidth = size / 10;
  ctx.translate(bmp.width / 2, bmp.height / 2);
  ctx.rotate(-Math.PI / 7);
  const reach = Math.hypot(bmp.width, bmp.height) / 2;
  const stepX = ctx.measureText(name).width + size * 4;
  const stepY = size * 6;
  for (let row = 0, y = -reach; y <= reach; y += stepY, row++) {
    for (let x = -reach + (row % 2 ? stepX / 2 : 0); x <= reach + stepX; x += stepX) {
      ctx.strokeStyle = "rgba(0,0,0,0.22)";
      ctx.strokeText(name, x, y);
      ctx.fillStyle = "rgba(255,255,255,0.32)";
      ctx.fillText(name, x, y);
    }
  }
}

/**
 * A web app can't block screenshots, and phones don't tell it when one is taken. So this makes them harder and
 * traceable: the photo or video is only on screen while it's held, a second finger or leaving the app hides it, it carries
 * the viewer's name, and there is no image or link to save. The photo is used up at the first hold, not before.
 */
function OnceViewer({ id, viewer, video, playerRef, onClose, onOpened }: { id: string; video: boolean; playerRef: React.RefObject<HTMLVideoElement | null>; viewer: string; onClose: () => void; onOpened: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  /** What there is to look at, once it has arrived. The player has its video in it then. */
  const media = useRef<ImageBitmap | HTMLVideoElement | null>(null);
  const [part, setPart] = useState(0);
  const [key] = useState(uid);
  const alive = useRef(true);
  const fetching = useRef(false);
  const holding = useRef(false);
  const used = useRef(false);
  const pointers = useRef(new Set<number>());
  const [state, setState] = useState<"new" | "loading" | "ready" | "error">("new");
  const [showing, setShowing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hide = useCallback(() => {
    holding.current = false;
    // Wipe the pixels right away instead of waiting for React, so the app switcher can't catch them.
    if (canvas.current) canvas.current.width = canvas.current.height = 0;
    const player = playerRef.current;
    if (player) {
      player.style.visibility = "hidden";
      player.pause();
    }
    setShowing(false);
  }, [playerRef]);
  const show = useCallback(() => {
    const m = media.current;
    if (!m || !canvas.current || !holding.current) return;
    if (m instanceof HTMLVideoElement) {
      paint(canvas.current, { width: m.videoWidth || 720, height: m.videoHeight || 1280 }, viewer);
      m.style.visibility = "visible";
      m.play().catch((e: Error) => {
        if (e.name !== "NotAllowedError" || !holding.current) return;
        // This phone wants a tap before it allows sound: play without for now, letting go counts as the tap.
        m.muted = true;
        m.play().catch(() => {});
      });
    } else paint(canvas.current, m, viewer, m);
    setShowing(true);
  }, [viewer]);
  const finish = useCallback(() => {
    hide();
    onClose();
  }, [hide, onClose]);

  const press = useCallback(async () => {
    holding.current = true;
    if (media.current) return show();
    if (fetching.current) return;
    fetching.current = true;
    setState("loading");
    setError(null);
    used.current = true;
    const player = playerRef.current;
    try {
      if (player) {
        const url = URL.createObjectURL(await openOnceVideo(id, key, setPart));
        if (!alive.current) return URL.revokeObjectURL(url);
        player.src = url;
        await new Promise<void>((ok, fail) => {
          player.onloadedmetadata = () => ok();
          player.onerror = () => fail(new Error(tr`This phone can't play that video.`));
          player.load();
        });
        if (!alive.current) return;
        media.current = player;
      } else {
        const bmp = await openOncePhoto(id, key);
        if (!alive.current) return bmp.close();
        media.current = bmp;
      }
      setState("ready");
      show();
    } catch (e) {
      if (!alive.current) return;
      setError(isNetworkError(e) ? (video ? tr`Couldn't load the video. Hold to try again.` : tr`Couldn't load the photo. Hold to try again.`) : trText((e as Error).message));
      setState("error");
    } finally {
      fetching.current = false;
    }
  }, [id, key, playerRef, show, video]);

  const opened = useRef(onOpened);
  useEffect(() => {
    opened.current = onOpened;
  }, [onOpened]);
  useEffect(() => {
    alive.current = true;
    const player = playerRef.current;
    if (player) stage.current?.prepend(player);
    return () => {
      alive.current = false;
      if (media.current instanceof ImageBitmap) media.current.close();
      media.current = null;
      if (player) {
        player.pause();
        URL.revokeObjectURL(player.src);
        player.removeAttribute("src");
        player.remove();
      }
      if (used.current) opened.current();
    };
  }, [playerRef]);

  useEffect(() => {
    // Leaving the app ends the viewing once the photo has been opened.
    const onVisibility = () => {
      if (document.visibilityState === "visible") return;
      if (media.current) finish();
      else hide();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // Screenshot keys on a computer, where the browser reports them.
      if (e.key === "PrintScreen" || ((e.metaKey || e.ctrlKey) && (e.shiftKey || e.key.toLowerCase() === "p" || e.key.toLowerCase() === "s"))) {
        e.preventDefault();
        hide();
      } else if (e.key === " " && !e.repeat && !(e.target as HTMLElement).closest("button")) {
        e.preventDefault();
        void press();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => (e.key === " " || e.key === "PrintScreen") && hide();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", hide);
    window.addEventListener("pagehide", hide);
    window.addEventListener("beforeprint", hide);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", hide);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("beforeprint", hide);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [finish, hide, press]);

  const release = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    hide();
    const player = playerRef.current;
    if (player?.muted && media.current) {
      player.muted = false;
      player.play().then(() => !holding.current && player.pause(), () => {});
    }
  };

  return (
    <FullScreen label={video ? tr`View-once video` : tr`View-once photo`} onClose={finish}>
      <div
        ref={stage}
        className="absolute inset-0 select-none"
        style={{ touchAction: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          pointers.current.add(e.pointerId);
          // A second finger is how Android's three-finger screenshot starts.
          if (pointers.current.size > 1) return hide();
          e.currentTarget.setPointerCapture(e.pointerId);
          void press();
        }}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <canvas ref={canvas} width={0} height={0} aria-hidden className={cx("pointer-events-none absolute inset-0 size-full object-contain", !showing && "invisible")} />
        {!showing && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center p-8 text-center">
            <div className="max-w-72">
              {state === "loading" ? (
                <span role="status" aria-label={tr`Loading…`} className="mx-auto block size-9 animate-spin rounded-full border-2 border-white/25 border-t-white" />
              ) : video ? (
                <IconPlay className="mx-auto size-10" />
              ) : (
                <IconEye className="mx-auto size-10" />
              )}
              <p className="mt-4 text-xl font-bold">{error ?? (video ? (state === "loading" ? tr`Loading… ${Math.round(part * 100)}%` : tr`Hold to play`) : tr`Hold to view`)}</p>
              {!error && <p className="mt-2 text-[15px] leading-snug text-white/70">{state === "ready" ? tr`It's gone for good when you close this or leave the app.` : video ? tr`You can open this video once. Your name is shown across it.` : tr`You can open this photo once. Your name is shown across it.`}</p>}
            </div>
          </div>
        )}
      </div>
    </FullScreen>
  );
}
