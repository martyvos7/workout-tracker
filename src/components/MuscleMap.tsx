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


type T3 = typeof import("three");
type Scene = {
  T: T3;
  renderer: import("three").WebGLRenderer;
  composer: import("three/addons/postprocessing/EffectComposer.js").EffectComposer;
  camera: import("three").PerspectiveCamera;
  pivot: import("three").Group;
  muscles: import("three").Mesh[];
  dispose: () => void;
};

/** Hologram palette: cool blue shell + untrained muscle; trained muscles burn SCARSPLIT red. */
const HOLO = { shell: 0x7fd4ff, base: 0x12243a, glow: 0x2b8cff, idle: "#173048" };
const PANEL = "#020306";

const norm = (a: number) => ((a % 360) + 360) % 360;

/** Colour each muscle mesh by its weekly sets; the picked one glows brighter. */
function paint(muscles: import("three").Mesh[], perSlug: Map<Slug, number>, weeks: number, picked: Slug | null) {
  for (const m of muscles) {
    const slug = m.userData.slug as Slug;
    const l = level((perSlug.get(slug) ?? 0) / weeks);
    const mat = m.material as import("three").MeshStandardMaterial;
    const on = picked === slug;
    if (l) {
      mat.color.set(HEAT[l - 1]);
      mat.emissive.set(HEAT[l - 1]);
      mat.emissiveIntensity = 0.12 + l * 0.08 + (on ? 0.5 : 0);
      mat.opacity = 1;
    } else {
      mat.color.set(HOLO.idle);
      mat.emissive.setHex(HOLO.glow);
      mat.emissiveIntensity = on ? 0.6 : 0.16;
      mat.opacity = 0.92;
    }
  }
}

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
  const [loading, setLoading] = useState(true);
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
    s.composer.render();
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

  // Build the WebGL scene (three.js + the anatomy model load on demand to keep the page light).
  useEffect(() => {
    let alive = true;
    let cleanup = () => {};
    (async () => {
      const [T, { GLTFLoader }, { MeshoptDecoder }, { EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] =
        await Promise.all([
          import("three"),
          import("three/addons/loaders/GLTFLoader.js"),
          import("three/addons/libs/meshopt_decoder.module.js"),
          import("three/addons/postprocessing/EffectComposer.js"),
          import("three/addons/postprocessing/RenderPass.js"),
          import("three/addons/postprocessing/UnrealBloomPass.js"),
          import("three/addons/postprocessing/OutputPass.js"),
        ]);
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.loadAsync(`/models/body-${gender}.glb`);
      const el = host.current;
      if (!alive || !el) return;
      let renderer: import("three").WebGLRenderer;
      try {
        renderer = new T.WebGLRenderer({ antialias: true });
      } catch {
        setFailed(true);
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      // The composer works in linear space, so hand it the panel colour already linearised.
      renderer.setClearColor(new T.Color(PANEL).convertSRGBToLinear());
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
      Object.assign(renderer.domElement.style, { display: "block", width: "100%", height: "100%" });
      el.appendChild(renderer.domElement);

      const scene = new T.Scene();
      const camera = new T.PerspectiveCamera(22, 3 / 4, 0.1, 30);

      scene.add(new T.HemisphereLight(0xcfe8ff, 0x0a0f1a, 1.0));
      const key = new T.DirectionalLight(0xffffff, 1.8);
      key.position.set(1.2, 2.5, 3);
      scene.add(key);
      for (const x of [-1, 1]) {
        const rim = new T.DirectionalLight(0x4fb0ff, 3.2);
        rim.position.set(x * 2.5, 1.6, -2.5);
        scene.add(rim);
      }

      const pivot = new T.Group();
      pivot.rotation.x = (3 * Math.PI) / 180;
      scene.add(pivot);
      const model = gltf.scene;
      pivot.add(model);

      const owned: { dispose: () => void }[] = [];
      const muscles: import("three").Mesh[] = [];
      // Fresnel hologram shell: transparent in the middle, glowing at the silhouette.
      const shellMat = new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        uniforms: { color: { value: new T.Color(HOLO.shell) } },
        vertexShader: `
          varying vec3 vN; varying vec3 vV;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform vec3 color; varying vec3 vN; varying vec3 vV;
          void main() {
            float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
            float a = 0.03 + pow(f, 2.4) * 1.35;
            gl_FragColor = vec4(color * a, a);
          }`,
      });
      const fillerMat = new T.MeshStandardMaterial({
        color: HOLO.base, emissive: HOLO.glow, emissiveIntensity: 0.1, roughness: 0.5, metalness: 0.2, transparent: true, opacity: 0.75,
      });
      owned.push(shellMat, fillerMat);
      model.traverse((o) => {
        const m = o as import("three").Mesh;
        if (!m.isMesh) return;
        const name = (m.name || m.parent?.name || "").toLowerCase();
        if (name.startsWith("skin")) {
          m.material = shellMat;
          m.renderOrder = 2;
        } else if (LABEL[name as Slug]) {
          const mat = new T.MeshStandardMaterial({ roughness: 0.38, metalness: 0.15, transparent: true });
          owned.push(mat);
          m.material = mat;
          m.userData.slug = name;
          muscles.push(m);
        } else {
          m.material = fillerMat;
        }
      });

      // Glowing floor ring.
      const ringGeo = new T.RingGeometry(0.34, 0.352, 128);
      const ringMat = new T.MeshBasicMaterial({ color: 0x8fd8ff, side: T.DoubleSide });
      const discGeo = new T.CircleGeometry(0.34, 96);
      const discMat = new T.MeshBasicMaterial({ color: 0x1a6dff, transparent: true, opacity: 0.06 });
      owned.push(ringGeo, ringMat, discGeo, discMat);
      const ring = new T.Mesh(ringGeo, ringMat);
      const disc = new T.Mesh(discGeo, discMat);
      ring.rotation.x = disc.rotation.x = -Math.PI / 2;
      disc.position.y = -0.002;
      scene.add(ring, disc);

      // Soft blue aura behind the figure.
      const aura = document.createElement("canvas");
      aura.width = aura.height = 128;
      const ctx = aura.getContext("2d")!;
      const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0, "rgba(60,150,255,0.55)");
      grad.addColorStop(1, "rgba(60,150,255,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
      const auraTex = new T.CanvasTexture(aura);
      const auraMat = new T.SpriteMaterial({ map: auraTex, transparent: true, depthWrite: false, opacity: 0.25 });
      owned.push(auraTex, auraMat);
      const auraSprite = new T.Sprite(auraMat);
      auraSprite.renderOrder = -1;
      scene.add(auraSprite);

      // Frame the whole figure.
      const box = new T.Box3().setFromObject(model);
      const h = box.max.y - box.min.y;
      const midY = (box.max.y + box.min.y) / 2;
      const dist = (h * 0.56) / Math.tan(((camera.fov / 2) * Math.PI) / 180);
      camera.position.set(0, midY + 0.05, dist);
      camera.lookAt(0, midY - 0.01, 0);
      auraSprite.position.set(0, midY, -0.6);
      auraSprite.scale.set(h * 0.9, h * 1.15, 1);

      const composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      const bloom = new UnrealBloomPass(new T.Vector2(256, 256), 0.7, 0.45, 0.3);
      composer.addPass(bloom);
      composer.addPass(new OutputPass());

      const resize = () => {
        const w = el.clientWidth;
        const hh = el.clientHeight;
        if (!w || !hh) return;
        renderer.setSize(w, hh, false);
        composer.setPixelRatio(renderer.getPixelRatio());
        composer.setSize(w, hh);
        camera.aspect = w / hh;
        camera.updateProjectionMatrix();
        if (S.current) render();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);

      S.current = {
        T,
        renderer,
        composer,
        camera,
        pivot,
        muscles,
        dispose: () => {
          ro.disconnect();
          model.traverse((o) => (o as import("three").Mesh).geometry?.dispose());
          owned.forEach((x) => x.dispose());
          bloom.dispose();
          composer.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        },
      };
      resize();
      setLoading(false);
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
    const hit = ray.intersectObjects(s.muscles, false)[0];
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
      <div className="relative">
        <div className="relative mb-2 flex justify-center">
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
            className="relative mx-auto aspect-[3/4] w-full max-w-[360px] cursor-grab touch-pan-y select-none overflow-hidden rounded-2xl active:cursor-grabbing"
            style={{ background: PANEL }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={() => (start.current = null)}
          >
            {loading && <span className="absolute inset-0 grid place-items-center text-xs text-dim">Loading body…</span>}
          </div>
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
        {[HOLO.idle, ...HEAT].map((c) => (
          <span key={c} className="h-2.5 w-6 rounded-sm" style={{ background: c }} />
        ))}
        <span>More</span>
      </div>
      <p className="mt-2 text-center text-[10px] text-dim">
        3D anatomy:{" "}
        <a className="underline" href="/models/ATTRIBUTION.txt" target="_blank" rel="noreferrer">
          BodyParts3D © DBCLS, CC BY-SA
        </a>
      </p>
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
