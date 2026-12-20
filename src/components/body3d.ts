import * as THREE from "three";

/**
 * A procedural, fully 3D body for the muscle heat map. The body is built from
 * smooth primitives (a lathed torso, tapered limbs, sculpted ellipsoid muscles)
 * so it has real width and depth when it spins. Each muscle mesh carries its
 * region slug in userData so it can be coloured and tapped.
 *
 * Units are roughly metres, feet at y = 0, facing +z.
 */

export type Gender = "male" | "female";

type V = [number, number, number];
const v = (p: V) => new THREE.Vector3(...p);

const SPHERE = new THREE.SphereGeometry(1, 40, 28);

interface Proportions {
  shoulderX: number; // shoulder joint x
  hipX: number; // hip joint x
  torso: [number, number][]; // lathe profile (radius, y)
  depth: number; // torso z squash
  armR: number;
  legR: number;
}

const MALE: Proportions = {
  shoulderX: 0.205,
  hipX: 0.09,
  torso: [
    [0.001, 0.86], [0.1, 0.865], [0.155, 0.9], [0.168, 0.96], [0.16, 1.02], [0.148, 1.1], [0.152, 1.18],
    [0.168, 1.26], [0.182, 1.34], [0.185, 1.4], [0.165, 1.45], [0.11, 1.49], [0.06, 1.505], [0.001, 1.51],
  ],
  depth: 0.62,
  armR: 1,
  legR: 1,
};

const FEMALE: Proportions = {
  shoulderX: 0.178,
  hipX: 0.095,
  torso: [
    [0.001, 0.86], [0.11, 0.865], [0.168, 0.9], [0.18, 0.96], [0.162, 1.03], [0.128, 1.1], [0.128, 1.16],
    [0.145, 1.24], [0.158, 1.32], [0.16, 1.38], [0.145, 1.43], [0.1, 1.47], [0.055, 1.49], [0.001, 1.495],
  ],
  depth: 0.66,
  armR: 0.84,
  legR: 0.95,
};

export interface BodyModel {
  group: THREE.Group;
  muscles: THREE.Mesh[];
  dispose: () => void;
}

export function buildBody(gender: Gender): BodyModel {
  const P = gender === "female" ? FEMALE : MALE;
  const group = new THREE.Group();
  const muscles: THREE.Mesh[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const skin = new THREE.MeshStandardMaterial({ color: 0x3a3a44, roughness: 0.55, metalness: 0.15 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x26262d, roughness: 0.7, metalness: 0.1 });
  mats.push(skin, dark);

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, m?: THREE.Matrix4) => {
    const mesh = new THREE.Mesh(geo, mat);
    if (m) mesh.applyMatrix4(m);
    group.add(mesh);
    return mesh;
  };

  /** Ellipsoid at pos with radii, optionally aligned so its y axis points along dir. */
  const ellipsoid = (pos: V | THREE.Vector3, r: V, mat: THREE.Material, dir?: THREE.Vector3, tilt = 0) => {
    const q = new THREE.Quaternion();
    if (dir) q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    if (tilt) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), tilt));
    const m = new THREE.Matrix4().compose(
      pos instanceof THREE.Vector3 ? pos : v(pos),
      q,
      new THREE.Vector3(...r),
    );
    return add(SPHERE, mat, m);
  };

  /** Tapered limb segment from a (radius ra) to b (radius rb), with rounded joints. */
  const limb = (a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, mat = skin, squash = 1) => {
    const len = a.distanceTo(b);
    const pts: THREE.Vector2[] = [];
    const n = 14;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      // slight belly in the middle so limbs aren't plain cones
      const r = ra + (rb - ra) * t + Math.sin(Math.PI * t) * 0.12 * Math.min(ra, rb);
      pts.push(new THREE.Vector2(r, t * len));
    }
    const geo = new THREE.LatheGeometry(pts, 36);
    geos.push(geo);
    const dir = b.clone().sub(a).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    add(geo, mat, new THREE.Matrix4().compose(a, q, new THREE.Vector3(1, 1, squash)));
    ellipsoid(a, [ra, ra, ra * squash], mat);
    ellipsoid(b, [rb, rb, rb * squash], mat);
  };

  const muscle = (slug: string, pos: THREE.Vector3 | V, r: V, dir?: THREE.Vector3, tilt = 0) => {
    const mat = new THREE.MeshStandardMaterial({ color: 0x2a2a31, roughness: 0.42, metalness: 0.12 });
    mats.push(mat);
    const mesh = ellipsoid(pos, r, mat, dir, tilt);
    mesh.userData.slug = slug;
    muscles.push(mesh);
    return mesh;
  };

  const along = (a: THREE.Vector3, b: THREE.Vector3, t: number, off: V = [0, 0, 0]) =>
    a.clone().lerp(b, t).add(v(off));

  // ---- Torso (lathed, squashed front-to-back) ----
  const torsoGeo = new THREE.LatheGeometry(P.torso.map(([r, y]) => new THREE.Vector2(r, y)), 48);
  geos.push(torsoGeo);
  add(torsoGeo, skin, new THREE.Matrix4().makeScale(1, 1, P.depth));

  // ---- Neck + head ----
  const f = gender === "female";
  limb(v([0, 1.46, -0.005]), v([0, 1.58, 0.005]), f ? 0.045 : 0.056, f ? 0.042 : 0.05);
  ellipsoid([0, 1.67, 0.01], f ? [0.083, 0.108, 0.098] : [0.09, 0.115, 0.104], skin);
  ellipsoid([0, 1.615, 0.035], f ? [0.055, 0.05, 0.055] : [0.065, 0.055, 0.062], skin); // jaw
  // hair
  ellipsoid([0, 1.705, -0.012], f ? [0.09, 0.09, 0.1] : [0.093, 0.08, 0.1], dark);
  if (f) ellipsoid([0, 1.66, -0.1], [0.05, 0.06, 0.05], dark); // bun

  // ---- Arms ----
  const r = P.armR;
  for (const s of [-1, 1]) {
    const sh = v([s * P.shoulderX, 1.405, 0]);
    const el = v([s * (P.shoulderX + 0.06), 1.12, -0.01]);
    const wr = v([s * (P.shoulderX + 0.1), 0.86, 0.03]);
    limb(sh, el, 0.05 * r, 0.04 * r);
    limb(el, wr, 0.042 * r, 0.03 * r);
    ellipsoid(along(el, wr, 1, [s * 0.005, -0.075, 0.005]), [0.03 * r, 0.065, 0.018], skin, wr.clone().sub(el)); // hand

    const up = el.clone().sub(sh);
    const fa = wr.clone().sub(el);
    muscle("deltoids", along(sh, el, 0.08, [s * 0.012, 0.01, 0]), [0.062 * r, 0.078, 0.062 * r], up, s * 0.3);
    muscle("biceps", along(sh, el, 0.5, [0, 0, 0.028 * r]), [0.036 * r, 0.085, 0.032 * r], up);
    muscle("triceps", along(sh, el, 0.45, [s * 0.004, 0, -0.03 * r]), [0.038 * r, 0.095, 0.034 * r], up);
    muscle("forearm", along(el, wr, 0.32, [s * 0.004, 0, 0.006]), [0.04 * r, 0.09, 0.036 * r], fa);
  }

  // ---- Legs ----
  const lr = P.legR;
  for (const s of [-1, 1]) {
    const hp = v([s * P.hipX, 0.9, 0]);
    const kn = v([s * (P.hipX + 0.01), 0.5, 0.01]);
    const an = v([s * (P.hipX + 0.015), 0.09, -0.01]);
    limb(hp, kn, 0.088 * lr, 0.054 * lr);
    limb(kn, an, 0.054 * lr, 0.033 * lr);
    ellipsoid([s * (P.hipX + 0.02), 0.035, 0.05], [0.042, 0.035, 0.11], skin); // foot

    const th = kn.clone().sub(hp);
    const sn = an.clone().sub(kn);
    muscle("quadriceps", along(hp, kn, 0.5, [s * 0.006, 0, 0.026 * lr]), [0.078 * lr, 0.2, 0.058 * lr], th);
    muscle("hamstring", along(hp, kn, 0.52, [s * 0.004, 0, -0.028 * lr]), [0.072 * lr, 0.19, 0.055 * lr], th);
    muscle("adductors", along(hp, kn, 0.3, [-s * 0.045, 0, 0.004]), [0.04 * lr, 0.12, 0.05 * lr], th);
    muscle("calves", along(kn, an, 0.3, [0, 0, -0.018 * lr]), [0.054 * lr, 0.12, 0.045 * lr], sn);
    muscle("gluteal", [s * (P.hipX * 0.85), f ? 0.93 : 0.94, -0.08 * (f ? 1.15 : 1)], [f ? 0.095 : 0.085, 0.085, f ? 0.055 : 0.045]);
  }

  // ---- Torso muscles ----
  const d = P.depth;
  for (const s of [-1, 1]) {
    // chest
    if (f) {
      muscle("chest", [s * 0.068, 1.3, 0.155 * d + 0.005], [0.07, 0.06, 0.05], undefined, s * 0.15);
    } else {
      muscle("chest", [s * 0.083, 1.335, 0.168 * d], [0.09, 0.065, 0.03], undefined, s * 0.18);
    }
    muscle("obliques", [s * (f ? 0.105 : 0.122), 1.13, 0.085 * d], [0.035, 0.085, 0.04], undefined, -s * 0.12);
    muscle("upper-back", [s * (f ? 0.088 : 0.105), 1.25, -0.155 * d], [f ? 0.065 : 0.075, 0.14, 0.024], undefined, s * 0.32);
    muscle("lower-back", [s * 0.035, 1.06, -0.145 * d], [0.035, 0.075, 0.025]);
    // six-pack
    for (let i = 0; i < 3; i++) {
      muscle("abs", [s * 0.034, 1.225 - i * 0.065, 0.152 * d - i * 0.003], [0.03, 0.03, 0.018]);
    }
  }
  muscle("abs", [0, 1.025, 0.15 * d], [0.05, 0.045, 0.018]);
  muscle("trapezius", [0, 1.41, -0.12 * d], [f ? 0.1 : 0.12, 0.075, 0.03]);
  for (const s of [-1, 1]) muscle("trapezius", [s * 0.065, 1.46, -0.02], [0.06, 0.03, 0.035], undefined, -s * 0.5);

  return {
    group,
    muscles,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}
