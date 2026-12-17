"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Local phone preview: renders the app inside an iPhone-sized frame so you can
 * edit code and watch changes live (Fast Refresh) without deploying.
 * Open http://localhost:3000/preview while `npm run dev` is running.
 */
const DEVICES = [
  { name: "iPhone 16 / 15", w: 393, h: 852 },
  { name: "iPhone 16 Pro Max", w: 440, h: 956 },
  { name: "iPhone SE", w: 375, h: 667 },
  { name: "Android (Pixel 8)", w: 412, h: 915 },
];
const ROUTES = ["/", "/workout", "/plan", "/exercises", "/progress", "/history", "/settings", "/login"];

export default function PreviewPage() {
  const [device, setDevice] = useState(0);
  const [route, setRoute] = useState("/");
  const [zoom, setZoom] = useState(1);
  const [key, setKey] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const d = DEVICES[device];

  // Fit the phone in the window height.
  useEffect(() => {
    const fit = () => setZoom(Math.min(1, (window.innerHeight - 140) / (d.h + 40)));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [d.h]);

  const sel = "h-10 rounded-xl border border-line bg-surface-2 px-3 text-sm text-ink";
  return (
    <div className="flex min-h-dvh flex-col items-center gap-4 bg-[#050506] p-4 text-ink">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <strong className="label mr-2">Phone preview</strong>
        <select className={sel} value={device} onChange={(e) => setDevice(Number(e.target.value))} aria-label="Device">
          {DEVICES.map((x, i) => (
            <option key={x.name} value={i}>
              {x.name} ({x.w}×{x.h})
            </option>
          ))}
        </select>
        <select
          className={sel}
          value={route}
          onChange={(e) => {
            setRoute(e.target.value);
            if (frame.current) frame.current.src = e.target.value;
          }}
          aria-label="Screen"
        >
          {ROUTES.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <button className={sel} onClick={() => setKey((k) => k + 1)}>
          Reload
        </button>
        <a className={sel + " leading-10"} href={route} target="_blank" rel="noreferrer">
          Open full page
        </a>
      </div>
      <div style={{ width: (d.w + 24) * zoom, height: (d.h + 24) * zoom }}>
        <div
          className="origin-top-left rounded-[56px] border border-[#2a2a2f] bg-black p-3 shadow-2xl"
          style={{ width: d.w + 24, height: d.h + 24, transform: `scale(${zoom})` }}
        >
          <div className="relative h-full w-full overflow-hidden rounded-[44px] bg-bg">
            {d.name.startsWith("iPhone 16") && <div className="pointer-events-none absolute left-1/2 top-2.5 z-10 h-8 w-32 -translate-x-1/2 rounded-full bg-black" aria-hidden />}
            <iframe key={key} ref={frame} src={route} title="App preview" className="h-full w-full border-0" />
          </div>
        </div>
      </div>
      <p className="max-w-md text-center text-xs text-dim">
        Edits to files in <code>src/</code> show up here instantly. For true iPhone behaviour (safe areas, install to Home Screen), open your computer&apos;s network address on your phone, e.g. http://192.168.x.x:3000.
      </p>
    </div>
  );
}
