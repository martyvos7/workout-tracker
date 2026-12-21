"use client";
import { tr, trText } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Button, cx, Field, inputCls, Segmented, Sheet, Spinner } from "@/components/ui";
import { cleanBarcode, labelToPer100, parseGrams, scale, type Food, type FoodDraft } from "@/lib/nutrition";
import { createCustomFood, ensureFood, lookupBarcode, recentCustomFoods, searchOff, searchSavedFoods } from "@/lib/nutrition-data";
import { MacroLine } from "./MacroBars";

type Mode = "search" | "scan" | "label";
type Picked = Food | FoodDraft;

export const OFF_ATTRIBUTION = tr`Food data from Open Food Facts (ODbL)`;

/**
 * Bottom sheet to pick a food and an amount: search (saved foods + Open Food Facts), scan a barcode,
 * or type a label. `ownerId` owns new custom foods; `owners` limits which custom foods are listed.
 */
export function FoodPicker({
  open,
  onClose,
  title = tr`Add food`,
  ownerId,
  owners,
  onPick,
  header,
  confirmLabel = tr`Add`,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  ownerId: string;
  owners?: string[];
  onPick: (food: Food, grams: number) => Promise<void>;
  header?: React.ReactNode;
  confirmLabel?: string;
}) {
  const [mode, setMode] = useState<Mode>("search");
  const [picked, setPicked] = useState<Picked | null>(null);
  const close = () => {
    setPicked(null);
    setMode("search");
    onClose();
  };
  return (
    <Sheet open={open} onClose={close} title={picked ? tr`How much?` : title}>
      {picked ? (
        <AmountStep
          food={picked}
          confirmLabel={confirmLabel}
          onBack={() => setPicked(null)}
          onConfirm={async (grams) => {
            const food = await ensureFood(picked);
            await onPick(food, grams);
            setPicked(null);
          }}
          header={header}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <Segmented
            label={tr`How to add`}
            value={mode}
            onChange={setMode}
            options={[
              { value: "search", label: tr`Search` },
              { value: "scan", label: tr`Barcode` },
              { value: "label", label: tr`Label` },
            ]}
          />
          {mode === "search" && <SearchStep owners={owners} onPick={setPicked} />}
          {mode === "scan" && <ScanStep onPick={setPicked} />}
          {mode === "label" && <LabelStep onSaved={setPicked} ownerId={ownerId} />}
        </div>
      )}
    </Sheet>
  );
}

function FoodRow({ f, onClick }: { f: Picked; onClick: () => void }) {
  return (
    <li className="border-b border-line">
      <button type="button" onClick={onClick} className="flex min-h-[60px] w-full flex-col justify-center py-2 text-left">
        <span className="block truncate text-[15px] font-semibold text-ink">
          {f.name}
          {f.brand && <span className="font-normal text-muted"> · {f.brand}</span>}
        </span>
        <span className="flex items-center gap-2">
          <MacroLine m={f} />
          <span className="text-[11px] text-dim">{tr`per 100 g`}</span>
          {"source" in f && f.source === "custom" && <span className="label !text-[10px]">{tr`Custom`}</span>}
        </span>
      </button>
    </li>
  );
}

function SearchStep({ owners, onPick }: { owners?: string[]; onPick: (f: Picked) => void }) {
  const [q, setQ] = useState("");
  const [saved, setSaved] = useState<Food[] | null>(null);
  const [off, setOff] = useState<FoodDraft[] | null>(null);
  const [offErr, setOffErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ownersKey = owners?.join(",") ?? "";

  useEffect(() => {
    const term = q.trim();
    const ctl = new AbortController();
    const ownerList = ownersKey ? ownersKey.split(",") : undefined;
    const t = setTimeout(
      async () => {
        setErr(null);
        setOffErr(null);
        if (term.length < 2) {
          setOff(null);
          recentCustomFoods(ownerList).then(setSaved, (e) => setErr(trText((e as Error).message)));
          return;
        }
        setBusy(true);
        const [s, o] = await Promise.allSettled([searchSavedFoods(term, ownerList), searchOff(term, ctl.signal)]);
        if (ctl.signal.aborted) return;
        if (s.status === "fulfilled") setSaved(s.value);
        else setErr((s.reason as Error).message);
        if (o.status === "fulfilled") setOff(o.value);
        else {
          setOff([]);
          setOffErr(navigator.onLine ? tr`Open Food Facts didn't answer. Try again, scan, or add from the label.` : tr`Offline: Open Food Facts search needs a connection.`);
        }
        setBusy(false);
      },
      term.length < 2 ? 0 : 450,
    );
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, ownersKey]);

  const savedCodes = new Set((saved ?? []).map((f) => f.barcode).filter(Boolean));
  const offList = (off ?? []).filter((f) => !savedCodes.has(f.barcode));

  return (
    <div className="flex flex-col gap-3">
      <input className={inputCls} type="search" placeholder={tr`Search foods`} value={q} onChange={(e) => setQ(e.target.value)} autoFocus enterKeyHint="search" />
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
      {saved && saved.length > 0 && (
        <section>
          <h3 className="label border-b border-line pb-2">{q.trim().length < 2 ? tr`Recent custom foods` : tr`Saved`}</h3>
          <ul>
            {saved.map((f) => (
              <FoodRow key={f.id} f={f} onClick={() => onPick(f)} />
            ))}
          </ul>
        </section>
      )}
      {busy && <Spinner label={tr`Searching`} />}
      {!busy && off && (
        <section>
          <h3 className="label border-b border-line pb-2">{tr`Open Food Facts`}</h3>
          {offList.length === 0 && !offErr && <p className="py-4 text-sm text-muted">{tr`No products found. Try other words, scan the barcode, or add it from the label.`}</p>}
          {offErr && <p className="py-4 text-sm text-muted">{offErr}</p>}
          <ul>
            {offList.map((f) => (
              <FoodRow key={f.barcode ?? f.name} f={f} onClick={() => onPick(f)} />
            ))}
          </ul>
        </section>
      )}
      {!busy && q.trim().length < 2 && saved?.length === 0 && <p className="py-4 text-center text-sm text-muted">{tr`Type at least 2 letters to search.`}</p>}
      <p className="text-[11px] text-dim">
        <a href="https://world.openfoodfacts.org" target="_blank" rel="noreferrer" className="underline underline-offset-2">
          {OFF_ATTRIBUTION}
        </a>
      </p>
    </div>
  );
}

// Minimal typing for the browser BarcodeDetector API (not in TypeScript's DOM lib yet).
interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
interface BarcodeDetectorCtor {
  new (opts?: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}
const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"];

function getDetectorCtor(): BarcodeDetectorCtor | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector as BarcodeDetectorCtor | undefined) ?? null;
}

function ScanStep({ onPick }: { onPick: (f: Picked) => void }) {
  const [camera, setCamera] = useState<"idle" | "starting" | "on" | "unsupported" | "error">(() => (getDetectorCtor() && typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" ? "idle" : "unsupported"));
  const [camErr, setCamErr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };
  useEffect(() => stop, []);

  const lookup = async (raw: string) => {
    const c = cleanBarcode(raw);
    if (!c) return setMsg(tr`Enter the 8 to 14 digits under the barcode.`);
    setBusy(true);
    setMsg(null);
    try {
      const f = await lookupBarcode(c);
      if (f) onPick(f);
      else setMsg(tr`No usable product for ${c}. Add it from the label instead.`);
    } catch (e) {
      setMsg(trText((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    const Ctor = getDetectorCtor();
    if (!Ctor) return setCamera("unsupported");
    setCamera("starting");
    setCamErr(null);
    try {
      const supported = Ctor.getSupportedFormats ? await Ctor.getSupportedFormats() : FORMATS;
      const formats = FORMATS.filter((f) => supported.includes(f));
      if (!formats.length) return setCamera("unsupported");
      const detector = new Ctor({ formats });
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      stream.current = s;
      if (video.current) {
        video.current.srcObject = s;
        await video.current.play();
      }
      setCamera("on");
      let busyDetect = false;
      timer.current = setInterval(async () => {
        if (busyDetect || !video.current || video.current.readyState < 2) return;
        busyDetect = true;
        try {
          const found = await detector.detect(video.current);
          const c = found.map((b) => cleanBarcode(b.rawValue)).find(Boolean);
          if (c) {
            stop();
            setCamera("idle");
            setCode(c);
            void lookup(c);
          }
        } catch {
          // A frame that can't be read; try the next one.
        } finally {
          busyDetect = false;
        }
      }, 250);
    } catch (e) {
      stop();
      setCamera("error");
      setCamErr((e as Error).name === "NotAllowedError" ? tr`Camera access was blocked. Allow it in your browser settings, or type the barcode.` : tr`Couldn't start the camera. Type the barcode instead.`);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className={cx("relative overflow-hidden rounded-2xl border border-line bg-black", camera === "on" || camera === "starting" ? "aspect-[4/3]" : "hidden")}>
        <video ref={video} playsInline muted className="size-full object-cover" />
        <div className="pointer-events-none absolute inset-x-8 top-1/2 h-px bg-accent/80" aria-hidden />
      </div>
      {camera === "on" || camera === "starting" ? (
        <Button
          onClick={() => {
            stop();
            setCamera("idle");
          }}
        >
          {tr`Stop camera`}
        </Button>
      ) : camera === "unsupported" ? (
        <p className="text-sm text-muted">{tr`This browser can't scan barcodes with the camera. Type the number under the barcode instead.`}</p>
      ) : (
        <Button variant="primary" onClick={() => void start()}>
          {tr`Scan with camera`}
        </Button>
      )}
      {camErr && (
        <p role="alert" className="text-sm text-danger">
          {camErr}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void lookup(code);
        }}
        className="flex gap-2"
      >
        <input className={`${inputCls} num`} inputMode="numeric" placeholder={tr`Barcode number`} value={code} onChange={(e) => setCode(e.target.value)} aria-label={tr`Barcode number`} />
        <Button type="submit" disabled={busy || !code.trim()}>
          {tr`Find`}
        </Button>
      </form>
      {busy && <Spinner label={tr`Looking up`} />}
      {msg && <p className="text-sm text-muted">{msg}</p>}
      <p className="text-[11px] text-dim">{OFF_ATTRIBUTION}</p>
    </div>
  );
}

function LabelStep({ ownerId, onSaved }: { ownerId: string; onSaved: (f: Food) => void }) {
  const [basis, setBasis] = useState<"serving" | "100g">("100g");
  const [v, setV] = useState({ name: "", brand: "", serving_g: "", kcal: "", protein_g: "", carbs_g: "", fat_g: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!v.name.trim()) return setErr(tr`Give the food a name.`);
    if (v.kcal.trim() === "") return setErr(tr`Enter the calories.`);
    const r = labelToPer100({ basis, serving_g: v.serving_g, kcal: v.kcal, protein_g: v.protein_g, carbs_g: v.carbs_g, fat_g: v.fat_g });
    if (!r.ok) return setErr(r.error);
    setBusy(true);
    try {
      const f = await createCustomFood(ownerId, { name: v.name.slice(0, 200), brand: v.brand || null, barcode: null, serving_g: r.serving_g, ...r.per100 });
      onSaved(f);
    } catch (x) {
      setErr(trText((x as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const numInput = (k: keyof typeof v, label: string) => (
    <Field label={label}>
      <input className={`${inputCls} num`} inputMode="decimal" value={v[k]} onChange={set(k)} placeholder="0" />
    </Field>
  );

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Field label={tr`Name`}>
        <input className={inputCls} value={v.name} onChange={set("name")} maxLength={200} />
      </Field>
      <Field label={tr`Brand (optional)`}>
        <input className={inputCls} value={v.brand} onChange={set("brand")} maxLength={200} />
      </Field>
      <Field label={tr`Serving size (g)`} hint={basis === "serving" ? tr`Needed to work out values per 100 g.` : tr`Optional. Used as the default amount.`}>
        <input className={`${inputCls} num`} inputMode="decimal" value={v.serving_g} onChange={set("serving_g")} placeholder="–" />
      </Field>
      <Segmented
        label={tr`Values are`}
        value={basis}
        onChange={setBasis}
        options={[
          { value: "100g", label: tr`Per 100 g` },
          { value: "serving", label: tr`Per serving` },
        ]}
      />
      <div className="grid grid-cols-2 gap-3">
        {numInput("kcal", tr`Calories (kcal)`)}
        {numInput("protein_g", tr`Protein (g)`)}
        {numInput("carbs_g", tr`Carbs (g)`)}
        {numInput("fat_g", tr`Fat (g)`)}
      </div>
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={busy}>
        {tr`Save food`}
      </Button>
    </form>
  );
}

function AmountStep({ food, onConfirm, onBack, confirmLabel, header }: { food: Picked; onConfirm: (grams: number) => Promise<void>; onBack: () => void; confirmLabel: string; header?: React.ReactNode }) {
  const [g, setG] = useState(String(food.serving_g ?? 100));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const grams = parseGrams(g);
  const m = scale(food, grams ?? 0);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grams) return setErr(tr`Enter grams between 0 and 5000.`);
    setBusy(true);
    setErr(null);
    try {
      await onConfirm(grams);
    } catch (x) {
      setErr(trText((x as Error).message));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <p className="text-[17px] font-semibold text-ink">{food.name}</p>
        {food.brand && <p className="text-sm text-muted">{food.brand}</p>}
      </div>
      {header}
      <Field label={tr`Grams`}>
        <input className={`${inputCls} num text-2xl font-bold`} inputMode="decimal" value={g} onChange={(e) => setG(e.target.value)} autoFocus />
      </Field>
      <div className="flex flex-wrap gap-2">
        {[food.serving_g, 50, 100, 150, 200]
          .filter((x, i, a): x is number => !!x && a.indexOf(x) === i)
          .map((x) => (
            <button key={x} type="button" onClick={() => setG(String(x))} className={cx("num min-h-11 rounded-xl border px-3 text-sm", grams === x ? "border-accent text-ink" : "border-line text-muted")}>
              {x} g{x === food.serving_g ? tr` (serving)` : ""}
            </button>
          ))}
      </div>
      <div className="border-y border-line py-3">
        <MacroLine m={m} className="text-[15px] text-ink" />
      </div>
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button onClick={onBack}>{tr`Back`}</Button>
        <Button type="submit" variant="primary" disabled={busy || !grams}>
          {confirmLabel}
        </Button>
      </div>
    </form>
  );
}
