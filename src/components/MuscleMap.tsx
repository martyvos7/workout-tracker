"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Body, { type ExtendedBodyPart, type Slug } from "react-muscle-highlighter";
import { cx } from "@/components/ui";
import { fmtNumber } from "@/lib/units";

/** Exercise muscle-group tags -> body-model regions. */
const REGIONS: Record<string, Slug[]> = {
  chest: ["chest"],
  shoulders: ["deltoids"],
  triceps: ["triceps"],
  biceps: ["biceps"],
  forearms: ["forearm"],
  back: ["upper-back"],
  "upper back": ["upper-back", "trapezius"],
  "lower back": ["lower-back"],
  traps: ["trapezius"],
  core: ["abs", "obliques"],
  abs: ["abs"],
  glutes: ["gluteal"],
  quads: ["quadriceps"],
  hamstrings: ["hamstring"],
  calves: ["calves"],
  adductors: ["adductors"],
};

const LABEL: Partial<Record<Slug, string>> = {
  chest: "Chest", deltoids: "Shoulders", triceps: "Triceps", biceps: "Biceps", forearm: "Forearms",
  "upper-back": "Back", trapezius: "Traps", "lower-back": "Lower back", abs: "Abs", obliques: "Obliques",
  gluteal: "Glutes", quadriceps: "Quads", hamstring: "Hamstrings", calves: "Calves", adductors: "Adductors",
};

/** Dim ember to bright SCARSPLIT red. Weekly working-set bands: 1–3, 4–7, 8–11, 12–15, 16+. */
const HEAT = ["#4a1219", "#7a1622", "#b01b2e", "#e2263d", "#ff5a6b"];
const NEUTRAL: Slug[] = ["head", "hair", "neck", "hands", "feet", "knees", "ankles"];
const UNTRAINED = "#2a2a31";
const BANDS = [1, 4, 8, 12, 16];
const level = (perWeek: number) => BANDS.reduce((l, b, i) => (perWeek >= b ? i + 1 : l), perWeek > 0 ? 1 : 0);


type Three = typeof import("three");
type Scene = {
  T: Three;
  renderer: import("three").WebGLRenderer;
  scene: import("three").Scene;
  camera: import("three").PerspectiveCamera;
  pivot: import("three").Group;
  muscles: import("three").Mesh[];
  dispose: () => void;
};

/** Colour each muscle mesh by its weekly sets; the picked one glows brighter. */
function paint(muscles: import("three").Mesh[], perSlug: Map<Slug, number>, weeks: number, picked: Slug | null) {
  for (const m of muscles) {
    const slug = m.userData.slug as Slug;
    const l = level((perSlug.get(slug) ?? 0) / weeks);
    const mat = m.material as import("three").MeshStandardMaterial;
    const c = l ? HEAT[l - 1] : UNTRAINED;
    mat.color.set(c);
    mat.emissive.set(l ? c : picked === slug ? "#ffffff" : "#000000");
    mat.emissiveIntensity = l ? 0.12 + l * 0.07 + (picked === slug ? 0.45 : 0) : picked === slug ? 0.12 : 0;
  }
}

const norm = (a: number) => ((a % 360) + 360) % 360;

/** A real 3D body (three.js) you can spin; each muscle gets redder the more weekly working sets it got. */
export function MuscleMap({
  totals,
  weeks,
  gender,
  initialAngle = 0,
}: {
  totals: Map<string, number>;
  weeks: number;
  gender: "male" | "female";
  initialAngle?: number;
}) {
  const [picked, setPicked] = useState<Slug | null>(null);
  const [failed, setFailed] = useState(false);
  const [facing, setFacing] = useState<"front" | "back">(norm(initialAngle) < 90 || norm(initialAngle) > 270 ? "front" : "back");

  const perSlug = useMemo(() => {
    const m = new Map<Slug, number>();
    for (const [tag, sets] of totals) for (const slug of REGIONS[tag.toLowerCase()] ?? []) m.set(slug, (m.get(slug) ?? 0) + sets);
    return m;
  }, [totals]);

  const host = useRef<HTMLDivElement>(null);
  const S = useRef<Scene | null>(null);
  const angle = useRef(initialAngle); // current Y rotation, degrees
  const target = useRef(initialAngle);
  const raf = useRef(0);
  const [ready, setReady] = useState(0); // bumps when a scene is built

  const render = useCallback(() => {
    const s = S.current;
    if (!s) return;
    s.pivot.rotation.y = (angle.current * Math.PI) / 180;
    s.renderer.render(s.scene, s.camera);
  }, []);

  /** Ease toward the target angle, rendering only while moving. */
  const animate = useCallback(() => {
    cancelAnimationFrame(raf.current);
    const step = () => {
      const diff = target.current - angle.current;
      angle.current = Math.abs(diff) < 0.2 ? target.current : angle.current + diff * 0.14;
      render();
      if (angle.current !== target.current) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, [render]);

  const syncFacing = () => {
    const n = norm(angle.current);
    setFacing(n < 90 || n > 270 ? "front" : "back");
  };

  // Build the WebGL scene (three.js is loaded on demand to keep the page light).
  useEffect(() => {
    let alive = true;
    let cleanup = () => {};
    (async () => {
      const [T, { buildBody }] = await Promise.all([import("three"), import("@/components/body3d")]);
      const el = host.current;
      if (!alive || !el) return;
      let renderer: import("three").WebGLRenderer;
      try {
        renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
      } catch {
        setFailed(true);
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      el.appendChild(renderer.domElement);
      renderer.domElement.style.display = "block";
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";

      const scene = new T.Scene();
      const camera = new T.PerspectiveCamera(24, 1, 0.1, 20);
      camera.position.set(0, 1.05, 4.6);
      camera.lookAt(0, 0.9, 0);

      // Lights: soft fill, a warm key from the upper front, red rim lights behind for the glow.
      scene.add(new T.HemisphereLight(0xffffff, 0x1a0a0d, 0.9));
      const key = new T.DirectionalLight(0xffffff, 2.2);
      key.position.set(1.5, 3, 3);
      scene.add(key);
      const fill = new T.DirectionalLight(0xbfc6ff, 0.5);
      fill.position.set(-2, 1, 1.5);
      scene.add(fill);
      for (const x of [-1, 1]) {
        const rim = new T.DirectionalLight(0xff2a40, 2.4);
        rim.position.set(x * 2.5, 1.5, -2.5);
        scene.add(rim);
      }

      const pivot = new T.Group();
      pivot.rotation.x = (4 * Math.PI) / 180;
      scene.add(pivot);
      const body = buildBody(gender);
      pivot.add(body.group);

      // Glowing floor ring.
      const ringGeo = new T.RingGeometry(0.3, 0.315, 96);
      const ringMat = new T.MeshBasicMaterial({ color: 0xef233c, transparent: true, opacity: 0.75, side: T.DoubleSide });
      const ring = new T.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      const discGeo = new T.CircleGeometry(0.3, 96);
      const discMat = new T.MeshBasicMaterial({ color: 0xef233c, transparent: true, opacity: 0.12 });
      const disc = new T.Mesh(discGeo, discMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = -0.001;
      scene.add(ring, disc);

      const resize = () => {
        const w = el.clientWidth;
        const h = el.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        if (S.current) render();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);

      S.current = {
        T,
        renderer,
        scene,
        camera,
        pivot,
        muscles: body.muscles,
        dispose: () => {
          ro.disconnect();
          body.dispose();
          ringGeo.dispose();
          ringMat.dispose();
          discGeo.dispose();
          discMat.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        },
      };
      resize();
      setReady((n) => n + 1);
      cleanup = () => {
        cancelAnimationFrame(raf.current);
        S.current?.dispose();
        S.current = null;
      };
    })().catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      cleanup();
    };
  }, [gender, render]);

  // Colour each muscle by its weekly sets; the picked muscle glows brighter.
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    paint(s.muscles, perSlug, weeks, picked);
    render();
  }, [perSlug, weeks, picked, ready, render]);

  // Drag to spin freely; tap a muscle to see its sets.
  const start = useRef<{ x: number; a: number } | null>(null);
  const dragged = useRef(false);
  const onDown = (e: React.PointerEvent) => {
    start.current = { x: e.clientX, a: angle.current };
    dragged.current = false;
  };
  const onMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const dx = e.clientX - start.current.x;
    if (!dragged.current && Math.abs(dx) < 6) return;
    if (!dragged.current) {
      dragged.current = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    cancelAnimationFrame(raf.current);
    angle.current = target.current = start.current.a + dx * 0.9;
    render();
    syncFacing();
  };
  const onUp = (e: React.PointerEvent) => {
    if (!start.current) return;
    start.current = null;
    if (dragged.current) return;
    // A tap: find the muscle under the finger.
    const s = S.current;
    const el = host.current;
    if (!s || !el) return;
    const r = el.getBoundingClientRect();
    const p = new s.T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new s.T.Raycaster();
    ray.setFromCamera(p, s.camera);
    const hit = ray.intersectObjects(s.pivot.children, true)[0];
    const slug = hit?.object.userData.slug as Slug | undefined;
    setPicked(slug && LABEL[slug] ? slug : null);
  };

  const turnTo = (sd: "front" | "back") => {
    const base = Math.round(angle.current / 360) * 360;
    let t = sd === "front" ? base : base + 180;
    if (sd === "back" && Math.abs(base - 180 - angle.current) < Math.abs(t - angle.current)) t = base - 180;
    target.current = t;
    setFacing(sd);
    animate();
  };

  const sel = picked ? { name: LABEL[picked] ?? picked, sets: perSlug.get(picked) ?? 0 } : null;

  return (
    <section aria-label="Muscle heat map">
      <div className="hud relative overflow-hidden rounded-2xl px-3 pb-4 pt-3">
        <div className="relative mb-1 flex justify-center">
          <div role="radiogroup" aria-label="Body side" className="flex gap-1 rounded-full bg-surface-2 p-1 text-[13px] font-semibold">
            {(["front", "back"] as const).map((sd) => (
              <button
                key={sd}
                type="button"
                role="radio"
                aria-checked={facing === sd}
                onClick={() => turnTo(sd)}
                className={cx("min-h-9 rounded-full px-5 capitalize transition", facing === sd ? "bg-surface text-ink shadow" : "text-muted")}
              >
                {sd}
              </button>
            ))}
          </div>
        </div>
        {failed ? (
          <FlatFallback perSlug={perSlug} weeks={weeks} gender={gender} onPick={setPicked} />
        ) : (
          <div
            ref={host}
            role="img"
            aria-label="3D body, drag to rotate"
            className="relative mx-auto aspect-[3/4] w-full max-w-[340px] cursor-grab touch-pan-y select-none active:cursor-grabbing"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={() => (start.current = null)}
          />
        )}
      </div>
      <p aria-live="polite" className="mt-3 min-h-5 text-center text-sm">
        {sel ? (
          <>
            <span className="font-semibold">{sel.name}</span>{" "}
            <span className="num text-muted">
              · {sel.sets} sets · {fmtNumber(Math.round((sel.sets / weeks) * 10) / 10)}/week
            </span>
          </>
        ) : (
          <span className="text-dim">Drag to spin · tap a muscle for its sets</span>
        )}
      </p>
      <div className="mt-3 flex items-center justify-center gap-2 text-[11px] text-dim">
        <span>Less</span>
        {[UNTRAINED, ...HEAT].map((c) => (
          <span key={c} className="h-2.5 w-6 rounded-sm" style={{ background: c }} />
        ))}
        <span>More</span>
      </div>
    </section>
  );
}

/** Flat front/back drawing, only used when the device can't do WebGL. */
function FlatFallback({
  perSlug,
  weeks,
  gender,
  onPick,
}: {
  perSlug: Map<Slug, number>;
  weeks: number;
  gender: "male" | "female";
  onPick: (s: Slug | null) => void;
}) {
  const data: ExtendedBodyPart[] = [
    ...[...perSlug].map(([slug, sets]) => ({ slug, intensity: level(sets / weeks) })).filter((p) => p.intensity > 0),
    ...NEUTRAL.map((slug) => ({ slug, styles: { fill: "#3a3a42" } })),
  ];
  const common = {
    data,
    gender,
    colors: HEAT,
    border: "none" as const,
    defaultFill: UNTRAINED,
    defaultStroke: "#09090b",
    defaultStrokeWidth: 1.5,
    onBodyPartPress: (b: ExtendedBodyPart) => onPick(b.slug && LABEL[b.slug] ? b.slug : null),
  };
  return (
    <div className="grid grid-cols-2 gap-2 [&_svg]:h-auto [&_svg]:w-full">
      <Body {...common} side="front" />
      <Body {...common} side="back" />
    </div>
  );
}
