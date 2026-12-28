"use client";
import { tr, trText } from "@/lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconClose, IconEye, IconImage, IconOnce } from "@/components/LineIcons";
import { SwitchRow } from "@/components/settings/rows";
import { Button, cx, Sheet } from "@/components/ui";
import { dropPhoto, loadPhotoUrl, openOncePhoto, type PhotoDraft, preparePhoto, readyPhotoUrl, sendPhoto } from "@/lib/chat-photos";
import { isNetworkError } from "@/lib/supabase";
import { uid } from "@/lib/uid";

const DOUBLE_TAP_MS = 350;

// ---------------------------------------------------------------- sending

/** Picks a photo, then asks for a caption and whether it's view once. `text`: what's typed in the chat already. */
export function PhotoButton({ me, to, username, text, onSent, onError }: { me: string | undefined; to: string; username: string; text: string; onSent: () => Promise<void>; onError: (message: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<PhotoDraft | null>(null);
  const [caption, setCaption] = useState("");
  const [once, setOnce] = useState(false);
  const [busy, setBusy] = useState<"reading" | "sending" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    onError(null);
    setBusy("reading");
    try {
      const d = await preparePhoto(file);
      setCaption(text.trim());
      setOnce(false);
      setError(null);
      setDraft(d);
    } catch (e) {
      onError(trText((e as Error).message));
    } finally {
      setBusy(null);
    }
  };

  const close = useCallback(() => {
    if (busy) return;
    if (draft) dropPhoto(draft);
    setDraft(null);
  }, [busy, draft]);

  const send = async () => {
    if (!draft || !me || busy) return;
    setBusy("sending");
    setError(null);
    try {
      await sendPhoto(me, to, draft, caption.trim(), once);
    } catch (e) {
      // The photo stays here so it can be sent again.
      setError(trText((e as Error).message));
      setBusy(null);
      return;
    }
    URL.revokeObjectURL(draft.url);
    // Uploaded as a normal photo first, then sent as view once instead: the upload was never sent, so remove it.
    if (once) dropPhoto(draft);
    setDraft(null);
    setBusy(null);
    await onSent();
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        data-testid="chat-photo-input"
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <button type="button" onClick={() => input.current?.click()} disabled={!!busy} aria-label={tr`Send a photo`} className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-muted disabled:opacity-40">
        {busy === "reading" ? <span aria-hidden className="size-5 animate-spin rounded-full border-2 border-line border-t-accent" /> : <IconImage className="size-5" />}
      </button>
      <Sheet open={!!draft} onClose={close} title={tr`Send a photo`}>
        {draft && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- a local preview, nothing to optimise */}
            <img src={draft.url} alt={tr`Your photo`} className="mx-auto max-h-[32dvh] rounded-2xl object-contain" />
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

/** A photo in a chat bubble. One tap opens it full screen; a double tap hearts the message (the bubble handles that). */
export function PhotoBubble({ path, w, h, caption }: { path: string; w: number; h: number; caption: string | null }) {
  const [url, setUrl] = useState(() => readyPhotoUrl(path));
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const tap = useRef<ReturnType<typeof setTimeout> | null>(null);
  const label = caption || tr`Photo`;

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
        aria-label={tr`Open photo`}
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
      </button>
      {open && url && (
        <FullScreen label={label} onClose={close}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={label} className="size-full object-contain" />
        </FullScreen>
      )}
    </>
  );
}

// ---------------------------------------------------------------- view-once photos

/** View-once photo in a bubble: never a preview. `opened` is null when we may not say (a client's photo to their trainer). */
export function OnceBubble({ id, mine, opened, caption, viewer, onOpened }: { id: string; mine: boolean; opened: boolean | null; caption: string | null; viewer: string; onOpened: () => void }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const canOpen = !mine && !opened;
  const row = (
    <>
      <span className={cx("grid size-10 shrink-0 place-items-center rounded-full", mine ? "bg-black/15" : canOpen ? "bg-accent text-accent-ink" : "bg-surface text-dim")}>
        <IconOnce className="size-5" />
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block text-[15px] font-bold">{tr`View-once photo`}</span>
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
            setOpen(true);
          }}
        >
          {row}
        </button>
      ) : (
        <span className={cls}>{row}</span>
      )}
      {open && <OnceViewer id={id} viewer={viewer} onClose={close} onOpened={onOpened} />}
    </>
  );
}

/** Draw the photo with the viewer's name repeated across it, so a screenshot shows who took it. */
function paint(canvas: HTMLCanvasElement, bmp: ImageBitmap, name: string) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  ctx.drawImage(bmp, 0, 0);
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
 * traceable: the photo is only on screen while it's held, a second finger or leaving the app hides it, it carries
 * the viewer's name, and there is no image or link to save. The photo is used up at the first hold, not before.
 */
function OnceViewer({ id, viewer, onClose, onOpened }: { id: string; viewer: string; onClose: () => void; onOpened: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const photo = useRef<ImageBitmap | null>(null);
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
    setShowing(false);
  }, []);
  const show = useCallback(() => {
    if (!photo.current || !canvas.current || !holding.current) return;
    paint(canvas.current, photo.current, viewer);
    setShowing(true);
  }, [viewer]);
  const finish = useCallback(() => {
    hide();
    onClose();
  }, [hide, onClose]);

  const press = useCallback(async () => {
    holding.current = true;
    if (photo.current) return show();
    if (fetching.current) return;
    fetching.current = true;
    setState("loading");
    setError(null);
    used.current = true;
    try {
      const bmp = await openOncePhoto(id, key);
      if (!alive.current) return bmp.close();
      photo.current = bmp;
      setState("ready");
      show();
    } catch (e) {
      if (!alive.current) return;
      setError(isNetworkError(e) ? tr`Couldn't load the photo. Hold to try again.` : trText((e as Error).message));
      setState("error");
    } finally {
      fetching.current = false;
    }
  }, [id, key, show]);

  const opened = useRef(onOpened);
  useEffect(() => {
    opened.current = onOpened;
  }, [onOpened]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      photo.current?.close();
      photo.current = null;
      if (used.current) opened.current();
    };
  }, []);

  useEffect(() => {
    // Leaving the app ends the viewing once the photo has been opened.
    const onVisibility = () => {
      if (document.visibilityState === "visible") return;
      if (photo.current) finish();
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
  };

  return (
    <FullScreen label={tr`View-once photo`} onClose={finish}>
      <div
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
        <canvas ref={canvas} width={0} height={0} aria-hidden className={cx("pointer-events-none size-full object-contain", !showing && "invisible")} />
        {!showing && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center p-8 text-center">
            <div className="max-w-72">
              {state === "loading" ? (
                <span role="status" aria-label={tr`Loading…`} className="mx-auto block size-9 animate-spin rounded-full border-2 border-white/25 border-t-white" />
              ) : (
                <IconEye className="mx-auto size-10" />
              )}
              <p className="mt-4 text-xl font-bold">{error ?? tr`Hold to view`}</p>
              {!error && <p className="mt-2 text-[15px] leading-snug text-white/70">{state === "ready" ? tr`It's gone for good when you close this or leave the app.` : tr`You can open this photo once. Your name is shown across it.`}</p>}
            </div>
          </div>
        )}
      </div>
    </FullScreen>
  );
}
