#!/usr/bin/env node
/**
 * build-body-models.mjs — builds public/models/body-male.glb and body-female.glb
 *
 * SOURCE: BodyParts3D 4.3 (male anatomy, OBJ, millimetres, Z-up, faces -Y),
 *   © The Database Center for Life Science (DBCLS), licensed CC BY-SA 2.1 Japan
 *   https://creativecommons.org/licenses/by-sa/2.1/jp/
 *   OBJ files are fetched from the mirror
 *   https://media.githubusercontent.com/media/olivercase/body_parts_3d_api/main/meshes/<file>
 *   using the file list in that repo's MANIFEST.csv / meshes/ dir.
 *   The output GLBs are a derivative work and stay CC BY-SA 2.1 JP
 *   (see public/models/ATTRIBUTION.txt).
 *
 * WHAT IT DOES
 *   - Picks superficial muscles by MANIFEST name and merges them (left+right) into one
 *     mesh per heat-map region (mesh.name = region slug, see REGIONS below), plus
 *     "muscle" (untracked fill muscles) and "skin" (decimated body surface).
 *   - BodyParts3D 4.3 has no rectus abdominis or latissimus dorsi, so those two are
 *     synthesised from the skin surface (an inset, tapered slab; abs get the
 *     linea alba + tendinous intersections carved in). The front-medial
 *     aponeurosis part of the external oblique is cut away so the abs are visible.
 *   - Converts to metres, Y up, facing +Z, feet at y=0, pelvis centred on x=z=0
 *     (anatomical right side at -X).
 *   - Female: the same meshes through a smooth spatial warp (scale, shoulders,
 *     waist, hips, limb bulk, bust volume on the skin).
 *   - Welds, simplifies (meshoptimizer), smooth normals, quantizes and
 *     compresses with EXT_meshopt_compression (load with three's MeshoptDecoder).
 *
 * HOW TO RUN (dependencies are intentionally NOT in the app's package.json)
 *   mkdir -p /tmp/glbtool && cd /tmp/glbtool && npm init -y && \
 *     npm i @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions meshoptimizer
 *   git clone --depth 1 https://github.com/olivercase/body_parts_3d_api /tmp/bp   # GIT_LFS_SKIP_SMUDGE=1 is fine
 *   GLB_TOOL_DIR=/tmp/glbtool BP_MANIFEST_DIR=/tmp/bp BP_RAW_DIR=/tmp/bp-raw \
 *     node scripts/build-body-models.mjs
 *   Missing OBJ files are downloaded into BP_RAW_DIR (only the ~135 files needed).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const TOOL_DIR = process.env.GLB_TOOL_DIR || '/tmp/glbtool';
const MANIFEST_DIR = process.env.BP_MANIFEST_DIR || '/home/user/ext/bp';
const RAW_DIR = process.env.BP_RAW_DIR || '/tmp/bp-raw';
const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/models');
const MIRROR = 'https://media.githubusercontent.com/media/olivercase/body_parts_3d_api/main/meshes/';

const req = createRequire(path.join(TOOL_DIR, 'package.json'));
const imp = (m) => import(pathToFileURL(req.resolve(m)).href);
const { Document, NodeIO } = await imp('@gltf-transform/core');
const { meshopt, dedup, prune } = await imp('@gltf-transform/functions');
const { EXTMeshoptCompression, KHRMeshQuantization } = await imp('@gltf-transform/extensions');
const { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } = await imp('meshoptimizer');
await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;

// ---------------------------------------------------------------------------
// Regions: slug -> [name regexes matched against MANIFEST "name"], triangle budget
// ---------------------------------------------------------------------------
const REGIONS = [
  ['chest', [/pectoralis major$/], 14000],
  ['deltoids', [/ deltoid$/], 10000],
  ['biceps', [/biceps brachii$/, /^(Left|Right) brachialis$/], 8000],
  ['triceps', [/triceps brachii$/], 8000],
  ['forearm', [/brachioradialis$/, /flexor carpi radialis$/, /flexor carpi ulnaris$/, /palmaris longus$/,
    /pronator teres$/, /extensor carpi radialis (longus|brevis)$/, /extensor carpi ulnaris$/,
    /extensor digitorum$/, /flexor digitorum superficialis$/], 18000],
  ['abs', [], 10000], // synthesised (see synthAbs)
  ['obliques', [/external oblique$/], 12000],
  ['trapezius', [/trapezius$/], 12000],
  ['upper-back', [/rhomboid (major|minor)$/, /teres (major|minor)$/, /infraspinatus$/], 10000],
  ['lower-back', [/iliocostalis lumborum$/, /longissimus thoracis$/], 8000],
  ['gluteal', [/gluteus (maximus|medius)$/], 10000],
  ['quadriceps', [/rectus femoris$/, /vastus (lateralis|medialis)$/], 16000],
  ['hamstring', [/biceps femoris$/, /semitendinosus$/, /semimembranosus$/], 14000],
  ['adductors', [/adductor (longus|magnus)$/, /gracilis$/, /pectineus$/], 12000],
  ['calves', [/gastrocnemius$/, /soleus$/], 12000],
  ['muscle', [/serratus anterior$/, /sartorius$/, /tensor fasciae latae$/, /tibialis anterior$/,
    /fibularis (longus|brevis)$/, /^(Left|Right) sternocleidomastoid$/, /splenius capitis$/,
    /supraspinatus$/, /iliotibial tract$/, /levator scapulae$/, /extensor digitorum longus$/,
    /anconeus$/, /abductor pollicis longus$/], 32000],
  ['skin', [/^Skin$/], 30000],
];
const LATS_BUDGET = 6000; // latissimus (synthesised) is added into upper-back

// ---------------------------------------------------------------------------
// Source files
// ---------------------------------------------------------------------------
function readManifest() {
  const lines = fs.readFileSync(path.join(MANIFEST_DIR, 'MANIFEST.csv'), 'utf8').trim().split('\n');
  const files = new Map(fs.readdirSync(path.join(MANIFEST_DIR, 'meshes')).map((f) => [f.split('_')[0], f]));
  return lines.slice(1).map((l) => {
    const c = l.split(',');
    const fj = c[0];
    const name = c.slice(3, c.length - 4).join(',');
    return { fj, name, file: files.get(fj) };
  }).filter((r) => r.file);
}

async function ensureFile(file) {
  const p = path.join(RAW_DIR, file);
  if (fs.existsSync(p) && fs.statSync(p).size > 1000) return p;
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const res = await fetch(MIRROR + encodeURIComponent(file));
  if (!res.ok) throw new Error(`download failed ${res.status} ${file}`);
  fs.writeFileSync(p, Buffer.from(await res.arrayBuffer()));
  return p;
}

// Parse OBJ -> { pos: Float32Array (metres, Y-up, +Z front), idx: Uint32Array } with
// winding made consistent with the file's vertex normals, vertices welded.
function loadObj(p) {
  const txt = fs.readFileSync(p, 'utf8');
  const v = [], vn = [], f = [];
  for (const line of txt.split('\n')) {
    if (line.startsWith('v ')) { const a = line.split(/\s+/); v.push(+a[1], +a[2], +a[3]); }
    else if (line.startsWith('vn ')) { const a = line.split(/\s+/); vn.push(+a[1], +a[2], +a[3]); }
    else if (line.startsWith('f ')) {
      const a = line.trim().split(/\s+/).slice(1).map((t) => t.split('/'));
      for (let i = 1; i + 1 < a.length; i++) f.push(a[0], a[i], a[i + 1]);
    }
  }
  // winding vote against vertex normals
  let vote = 0;
  const idx = new Uint32Array(f.length);
  for (let i = 0; i < f.length; i += 3) {
    const ia = +f[i][0] - 1, ib = +f[i + 1][0] - 1, ic = +f[i + 2][0] - 1;
    idx[i] = ia; idx[i + 1] = ib; idx[i + 2] = ic;
    if (!vn.length || f[i][2] === undefined) continue;
    const na = +f[i][2] - 1;
    const ux = v[ib * 3] - v[ia * 3], uy = v[ib * 3 + 1] - v[ia * 3 + 1], uz = v[ib * 3 + 2] - v[ia * 3 + 2];
    const wx = v[ic * 3] - v[ia * 3], wy = v[ic * 3 + 1] - v[ia * 3 + 1], wz = v[ic * 3 + 2] - v[ia * 3 + 2];
    const cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx;
    vote += Math.sign(cx * vn[na * 3] + cy * vn[na * 3 + 1] + cz * vn[na * 3 + 2]);
  }
  if (vote < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  // mm Z-up facing -Y  ->  m Y-up facing +Z  (x, z, -y): proper rotation, keeps handedness
  const pos = new Float32Array(v.length);
  for (let i = 0; i < v.length; i += 3) {
    pos[i] = v[i] / 1000; pos[i + 1] = v[i + 2] / 1000; pos[i + 2] = -v[i + 1] / 1000;
  }
  return weldMesh({ pos, idx });
}

function weldMesh({ pos, idx }) {
  const map = new Map(), remap = new Uint32Array(pos.length / 3), out = [];
  for (let i = 0; i < pos.length / 3; i++) {
    const k = `${Math.round(pos[i * 3] * 1e5)},${Math.round(pos[i * 3 + 1] * 1e5)},${Math.round(pos[i * 3 + 2] * 1e5)}`;
    let j = map.get(k);
    if (j === undefined) { j = out.length / 3; map.set(k, j); out.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); }
    remap[i] = j;
  }
  const nidx = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = remap[idx[i]], b = remap[idx[i + 1]], c = remap[idx[i + 2]];
    if (a !== b && b !== c && a !== c) nidx.push(a, b, c);
  }
  return { pos: new Float32Array(out), idx: new Uint32Array(nidx) };
}

function merge(meshes) {
  let nv = 0, ni = 0;
  for (const m of meshes) { nv += m.pos.length; ni += m.idx.length; }
  const pos = new Float32Array(nv), idx = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const m of meshes) {
    pos.set(m.pos, ov);
    for (let i = 0; i < m.idx.length; i++) idx[oi + i] = m.idx[i] + ov / 3;
    ov += m.pos.length; oi += m.idx.length;
  }
  return { pos, idx };
}

function filterFaces(m, keep) {
  const out = [];
  for (let i = 0; i < m.idx.length; i += 3) {
    const a = m.idx[i] * 3, b = m.idx[i + 1] * 3, c = m.idx[i + 2] * 3;
    const cx = (m.pos[a] + m.pos[b] + m.pos[c]) / 3, cy = (m.pos[a + 1] + m.pos[b + 1] + m.pos[c + 1]) / 3,
      cz = (m.pos[a + 2] + m.pos[b + 2] + m.pos[c + 2]) / 3;
    if (keep(cx, cy, cz)) out.push(m.idx[i], m.idx[i + 1], m.idx[i + 2]);
  }
  return { pos: m.pos, idx: new Uint32Array(out) };
}

function vertexNormals(m) {
  const n = new Float32Array(m.pos.length);
  const p = m.pos;
  for (let i = 0; i < m.idx.length; i += 3) {
    const a = m.idx[i] * 3, b = m.idx[i + 1] * 3, c = m.idx[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const wx = p[c] - p[a], wy = p[c + 1] - p[a + 1], wz = p[c + 2] - p[a + 2];
    const cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx;
    for (const k of [a, b, c]) { n[k] += cx; n[k + 1] += cy; n[k + 2] += cz; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

// The BodyParts3D skin is a thin closed shell (outer + inner surface ~2 mm apart).
// Keep only the outer surface: a face is outer when a point 1 cm along its normal is
// outside the body. Inside test = parity of ray hits along +-Z, where hits closer
// than 6 mm are merged (so the double layer counts once).
function outerSkin(m) {
  const p = m.pos, I = m.idx, C = 0.01; // grid cell size
  // one ray grid per axis: rays along axis `ax` use the other two coordinates (u, v)
  const makeGrid = (ax) => {
    const u = (ax + 1) % 3, v = (ax + 2) % 3;
    let mu = Infinity, mv = Infinity;
    for (let i = 0; i < p.length; i += 3) { mu = Math.min(mu, p[i + u]); mv = Math.min(mv, p[i + v]); }
    const cells = new Map();
    for (let f = 0; f < I.length; f += 3) {
      const us = [p[I[f] * 3 + u], p[I[f + 1] * 3 + u], p[I[f + 2] * 3 + u]], vs = [p[I[f] * 3 + v], p[I[f + 1] * 3 + v], p[I[f + 2] * 3 + v]];
      for (let gu = Math.floor((Math.min(...us) - mu) / C); gu <= Math.floor((Math.max(...us) - mu) / C); gu++)
        for (let gv = Math.floor((Math.min(...vs) - mv) / C); gv <= Math.floor((Math.max(...vs) - mv) / C); gv++) {
          const k = gu * 100000 + gv; let arr = cells.get(k); if (!arr) cells.set(k, arr = []); arr.push(f);
        }
    }
    return { ax, u, v, mu, mv, cells };
  };
  const grids = [makeGrid(0), makeGrid(1), makeGrid(2)];
  // number of (merged) surface crossings of a ray from q along +-axis -> parity = inside
  const inside = (q, g, dir) => {
    const { ax, u, v, mu, mv, cells } = g;
    const x = q[u], y = q[v], z = q[ax];
    const cell = cells.get(Math.floor((x - mu) / C) * 100000 + Math.floor((y - mv) / C)) || [];
    const ts = [];
    for (const f of cell) {
      const a = I[f] * 3, b = I[f + 1] * 3, c = I[f + 2] * 3;
      const x0 = p[a + u], y0 = p[a + v], x1 = p[b + u], y1 = p[b + v], x2 = p[c + u], y2 = p[c + v];
      const d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(d) < 1e-14) continue;
      const l0 = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / d;
      const l1 = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / d;
      const l2 = 1 - l0 - l1;
      if (l0 < 0 || l1 < 0 || l2 < 0) continue;
      const t = (l0 * p[a + ax] + l1 * p[b + ax] + l2 * p[c + ax] - z) * dir;
      if (t > 0) ts.push(t);
    }
    ts.sort((s1, s2) => s1 - s2);
    let n = 0, last = -1;
    for (const t of ts) { if (t - last > 0.006) n++; last = t; }
    return n % 2 === 1;
  };
  const N = vertexNormals(m);
  const isOuter = (f) => {
    let cx = 0, cy = 0, cz = 0, nx = 0, ny = 0, nz = 0;
    for (let k = 0; k < 3; k++) { const vv = I[f + k] * 3; cx += p[vv] / 3; cy += p[vv + 1] / 3; cz += p[vv + 2] / 3; nx += N[vv]; ny += N[vv + 1]; nz += N[vv + 2]; }
    const l = Math.hypot(nx, ny, nz) || 1, O = 0.0025;
    const n = [nx / l, ny / l, nz / l];
    const q = [cx + n[0] * O, cy + n[1] * O, cz + n[2] * O];
    // majority over the six axis directions (a ray grazing a surface can miscount;
    // ties keep the face, because keeping a stray inner face is harmless)
    let votes = 0;
    for (const g of grids) {
      const q2 = q.slice(); q2[g.u] += 0.00037; q2[g.v] += 0.00053;
      votes += inside(q2, g, 1) + inside(q2, g, -1);
    }
    return votes <= 3;
  };
  // classify, then flip small connected islands of either label (stray misses)
  const nf = I.length / 3, label = new Uint8Array(nf);
  for (let f = 0; f < nf; f++) label[f] = isOuter(f * 3) ? 1 : 0;
  const edgeFaces = new Map();
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) {
    const a = I[f * 3 + k], b = I[f * 3 + (k + 1) % 3];
    const key = a < b ? a * 1e6 + b : b * 1e6 + a;
    let arr = edgeFaces.get(key); if (!arr) edgeFaces.set(key, arr = []); arr.push(f);
  }
  const adj = Array.from({ length: nf }, () => []);
  for (const arr of edgeFaces.values()) if (arr.length === 2) { adj[arr[0]].push(arr[1]); adj[arr[1]].push(arr[0]); }
  for (let pass = 0; pass < 2; pass++) {
    const comp = new Int32Array(nf).fill(-1);
    for (let f = 0; f < nf; f++) {
      if (comp[f] >= 0) continue;
      const stack = [f], members = []; comp[f] = f;
      while (stack.length) { const g = stack.pop(); members.push(g); for (const h of adj[g]) if (comp[h] < 0 && label[h] === label[f]) { comp[h] = f; stack.push(h); } }
      if (members.length < 400) for (const g of members) label[g] ^= 1;
    }
  }
  return filterFacesIdx(m, (f) => label[f / 3] === 1);
}

function filterFacesIdx(m, keep) {
  const out = [];
  for (let f = 0; f < m.idx.length; f += 3) if (keep(f)) out.push(m.idx[f], m.idx[f + 1], m.idx[f + 2]);
  return { pos: m.pos, idx: new Uint32Array(out) };
}

// ---------------------------------------------------------------------------
// Synthesised muscles from the skin surface: a slab between two inward offsets
// of a skin patch; outer offset = -(inset) + bulge * w, inner = -(inset + 3mm).
// w in [0,1] is a smooth mask that is 0 at the patch border (so it tapers shut).
// ---------------------------------------------------------------------------
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

function slabFromSkin(skin, skinN, maskFn, inset, bulge) {
  // vertices with w>0
  const nv = skin.pos.length / 3;
  const w = new Float32Array(nv);
  for (let i = 0; i < nv; i++) w[i] = maskFn(skin.pos[i * 3], skin.pos[i * 3 + 1], skin.pos[i * 3 + 2], skinN[i * 3], skinN[i * 3 + 1], skinN[i * 3 + 2]);
  const faces = [];
  for (let i = 0; i < skin.idx.length; i += 3) {
    const a = skin.idx[i], b = skin.idx[i + 1], c = skin.idx[i + 2];
    if (w[a] > 0 || w[b] > 0 || w[c] > 0) faces.push(a, b, c);
  }
  const used = new Map(); const verts = [];
  for (const v of faces) if (!used.has(v)) { used.set(v, verts.length); verts.push(v); }
  const n = verts.length;
  const pos = new Float32Array(n * 6);
  verts.forEach((v, j) => {
    const px = skin.pos[v * 3], py = skin.pos[v * 3 + 1], pz = skin.pos[v * 3 + 2];
    const nx = skinN[v * 3], ny = skinN[v * 3 + 1], nz = skinN[v * 3 + 2];
    const ii = -inset - 0.002, o = ii + (bulge + 0.002) * w[v];
    pos[j * 3] = px + nx * o; pos[j * 3 + 1] = py + ny * o; pos[j * 3 + 2] = pz + nz * o;
    pos[(n + j) * 3] = px + nx * ii; pos[(n + j) * 3 + 1] = py + ny * ii; pos[(n + j) * 3 + 2] = pz + nz * ii;
  });
  const idx = [];
  const edges = new Map();
  for (let i = 0; i < faces.length; i += 3) {
    const a = used.get(faces[i]), b = used.get(faces[i + 1]), c = used.get(faces[i + 2]);
    idx.push(a, b, c, n + a, n + c, n + b);
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = x < y ? `${x},${y}` : `${y},${x}`;
      const e = edges.get(k);
      if (e) e.count++; else edges.set(k, { x, y, count: 1 });
    }
  }
  for (const { x, y, count } of edges.values()) if (count === 1) idx.push(x, n + x, y, y, n + x, n + y);
  return { pos, idx: new Uint32Array(idx) };
}

const absHalf = (t) => 0.034 + 0.042 * smooth(0, 0.75, t);
function synthAbs(skin, skinN, L) {
  const { pubisY, xiphY } = L;
  const H = xiphY - pubisY;
  const mask = (x, y, z, nx, ny, nz) => {
    if (nz < 0.35 || z < 0) return 0;
    const t = (y - pubisY) / H; // 0 pubis .. 1 xiphoid
    if (t < -0.02 || t > 1.04) return 0;
    const half = absHalf(t); // half-width of the pair of recti
    const ax = Math.abs(x);
    let wv = smooth(-0.02, 0.08, t) * (1 - smooth(0.9, 1.04, t)) * (1 - smooth(half - 0.025, half, ax));
    if (wv <= 0) return 0;
    // linea alba
    wv *= 0.25 + 0.75 * smooth(0.004, 0.012, ax);
    // tendinous intersections (umbilicus ~ t=0.42, then 0.62, 0.82)
    for (const ti of [0.43, 0.64, 0.84]) {
      const d = Math.abs(t - ti) * H;
      wv *= 0.35 + 0.65 * smooth(0.003, 0.012, d);
    }
    return Math.max(wv, 1e-4);
  };
  return slabFromSkin(skin, skinN, mask, 0.0095, 0.0065);
}

// signed distance to a polygon (negative inside)
function sdPoly(px, py, P) {
  let d = Infinity, inside = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [ax, ay] = P[j], [bx, by] = P[i];
    const ex = bx - ax, ey = by - ay, wx = px - ax, wy = py - ay;
    const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey)));
    d = Math.min(d, Math.hypot(wx - ex * t, wy - ey * t));
    if ((ay > py) !== (by > py) && px < ax + (py - ay) / (by - ay) * ex) inside = !inside;
  }
  return inside ? -d : d;
}

function synthLats(skin, skinN, L) {
  const { crestY: c, axillaY: a } = L;
  const h = a - c;
  // fleshy part of latissimus dorsi in (|x|, y) as seen from behind; lateral side runs
  // past the silhouette and is clipped by the normal / torso-width tests below
  const P = [[0.02, c + 0.62 * h], [0.10, c + 0.78 * h], [0.16, a + 0.01], [0.30, a + 0.01],
    [0.30, c + 0.02], [0.115, c], [0.05, c + 0.3 * h]];
  const mask = (x, y, z, nx, ny, nz) => {
    const ax = Math.abs(x);
    if (z > 0.06 || nz > 0.45 || ax > L.torsoHalf(y)) return 0;
    const d = -sdPoly(ax, y, P);
    const wv = smooth(0, 0.025, d) * (1 - smooth(0.15, 0.45, nz)) * (1 - smooth(L.torsoHalf(y) - 0.015, L.torsoHalf(y), ax));
    return wv;
  };
  return slabFromSkin(skin, skinN, mask, 0.0095, 0.005);
}

// Female skin: replace the male genitals by a membrane (iterated Laplacian with the
// region's border fixed -> near-minimal surface spanning the base), then a soft mons.
function neutralizeGroin(m, L) {
  const nv = m.pos.length / 3, P = new Float32Array(m.pos);
  const sel = new Uint8Array(nv);
  const inBox = (x, y, z) => Math.abs(x) < 0.05 && y > L.pubisY - 0.125 && y < L.pubisY + 0.02 && z > -0.03;
  for (let v = 0; v < nv; v++) if (inBox(P[v * 3], P[v * 3 + 1], P[v * 3 + 2])) sel[v] = 1;
  const nb = Array.from({ length: nv }, () => []);
  for (let i = 0; i < m.idx.length; i += 3) {
    const a = m.idx[i], b = m.idx[i + 1], c = m.idx[i + 2];
    if (sel[a] || sel[b] || sel[c]) { nb[a].push(b, c); nb[b].push(a, c); nb[c].push(a, b); }
  }
  const ids = []; for (let v = 0; v < nv; v++) if (sel[v]) ids.push(v);
  for (let it = 0; it < 600; it++) {
    for (const v of ids) {
      let sx = 0, sy = 0, sz = 0; const k = nb[v].length; if (!k) continue;
      for (const u of nb[v]) { sx += P[u * 3]; sy += P[u * 3 + 1]; sz += P[u * 3 + 2]; }
      P[v * 3] = sx / k; P[v * 3 + 1] = sy / k; P[v * 3 + 2] = sz / k;
    }
  }
  // blend the seam, and soften the male chest (pec ridge, nipples) before the bust is added
  smoothRegion(P, m.idx, (x, y, z) => Math.abs(x) < 0.07 && y > L.pubisY - 0.14 && y < L.pubisY + 0.035 && z > -0.04, 40);
  smoothRegion(P, m.idx, (x, y, z) => (z > 0.02 ? 1 : 0) * (1 - smooth(0.1, 0.17, Math.abs(x)))
    * smooth(L.xiphY - 0.08, L.xiphY - 0.02, y) * (1 - smooth(L.xiphY + 0.1, L.xiphY + 0.17, y)), 40, true);
  return { pos: P, idx: m.idx };
}

function smoothRegion(P, idx, pred, iters, shrink = false) {
  const nv = P.length / 3, nb = new Map();
  const ring = [];
  const wt = new Map();
  for (let v = 0; v < nv; v++) {
    const w = +pred(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
    if (w > 0) { ring.push(v); nb.set(v, new Set()); wt.set(v, w); }
  }
  for (let i = 0; i < idx.length; i += 3) for (let k = 0; k < 3; k++) {
    const s0 = nb.get(idx[i + k]); if (s0) { s0.add(idx[i + (k + 1) % 3]); s0.add(idx[i + (k + 2) % 3]); }
  }
  for (let it = 0; it < iters; it++) {
    const f0 = shrink ? 0.5 : it % 2 ? -0.53 : 0.5, Q = new Float32Array(P);
    for (const v of ring) {
      const f = f0 * wt.get(v);
      let sx = 0, sy = 0, sz = 0; const n = nb.get(v), k = n.size; if (!k) continue;
      for (const u of n) { sx += P[u * 3]; sy += P[u * 3 + 1]; sz += P[u * 3 + 2]; }
      Q[v * 3] += f * (sx / k - P[v * 3]); Q[v * 3 + 1] += f * (sy / k - P[v * 3 + 1]); Q[v * 3 + 2] += f * (sz / k - P[v * 3 + 2]);
    }
    P.set(Q);
  }
}

// Taubin smoothing (shrink-free) of a welded mesh
function taubin(m, iters = 6) {
  const nv = m.pos.length / 3;
  const nb = Array.from({ length: nv }, () => new Set());
  for (let i = 0; i < m.idx.length; i += 3) {
    const a = m.idx[i], b = m.idx[i + 1], c = m.idx[i + 2];
    nb[a].add(b).add(c); nb[b].add(a).add(c); nb[c].add(a).add(b);
  }
  let p = m.pos;
  for (let it = 0; it < iters * 2; it++) {
    const f = it % 2 ? -0.53 : 0.5, q = new Float32Array(p);
    for (let v = 0; v < nv; v++) {
      if (!nb[v].size) continue;
      let sx = 0, sy = 0, sz = 0;
      for (const u of nb[v]) { sx += p[u * 3]; sy += p[u * 3 + 1]; sz += p[u * 3 + 2]; }
      const k = nb[v].size;
      q[v * 3] += f * (sx / k - p[v * 3]); q[v * 3 + 1] += f * (sy / k - p[v * 3 + 1]); q[v * 3 + 2] += f * (sz / k - p[v * 3 + 2]);
    }
    p = q;
  }
  return { pos: p, idx: m.idx };
}

// ---------------------------------------------------------------------------
// Female warp (applied to positions already centred, metres, Y up, +Z front)
// ---------------------------------------------------------------------------
const gauss = (d2, s) => Math.exp(-d2 / (2 * s * s));
function femaleWarp(pos, isSkin, H) {
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    let x = pos[i], y = pos[i + 1], z = pos[i + 2];
    const h = y / H; // 0 feet .. 1 crown
    // lateral width profile by height (torso)
    const sxAt = (hh) => 1 - 0.12 * gauss((hh - 0.80) ** 2, 0.06) - 0.07 * gauss((hh - 0.62) ** 2, 0.04)
      + 0.07 * gauss((hh - 0.52) ** 2, 0.045);
    const hip = gauss((h - 0.52) ** 2, 0.045);
    const sz = 1 - 0.06 * gauss((h - 0.74) ** 2, 0.07) + 0.03 * hip;
    const ax = Math.abs(x), sg = Math.sign(x) || 1;
    // arms hang beside the torso: move them rigidly inward with the shoulder, slim about their axis
    const armW = smooth(0.15, 0.19, ax) * smooth(0.35, 0.39, h) * (1 - smooth(0.8, 0.85, h));
    const armAxis = sg * (0.19 + 0.11 * Math.min(1, Math.max(0, (0.8 - h) / 0.33)));
    const xArm = armAxis + (x - armAxis) * 0.92 - sg * 0.19 * (1 - sxAt(0.8));
    const zArm = z * 0.93;
    // legs slim about their own axis
    const legW = (1 - smooth(0.44, 0.5, h)) * smooth(0, 0.03, ax);
    const legAxis = sg * (0.065 + 0.03 * smooth(0.05, 0.48, h));
    let xT = (legAxis + (x - legAxis) * (1 - 0.05 * legW)) * sxAt(h);
    const zT = z * (1 - 0.04 * legW) * sz;
    x = xT + (xArm - xT) * armW;
    z = zT + (zArm - zT) * armW;
    // bust (skin only): forward gaussian bumps centred under the nipples
    if (isSkin && z > 0) {
      for (const side of [-1, 1]) {
        const cx = side * 0.088, cy = 0.718 * H;
        const d2 = ((x - cx) * 0.95) ** 2 + ((y - cy) * (y > cy ? 0.85 : 1.05)) ** 2;
        const b = smooth(0, 1, 1 - d2 / (0.085 * 0.085)) ** 0.7; // rounded dome, soft edge
        z += 0.05 * b * smooth(0.02, 0.09, z);
        y -= 0.01 * b;
      }
    }
    // overall scale
    out[i] = x * 0.93; out[i + 1] = y * 0.93; out[i + 2] = z * 0.93;
  }
  return out;
}

// ---------------------------------------------------------------------------
function simplify(m, targetTris, error = 0.02) {
  if (m.idx.length / 3 <= targetTris) return m;
  const [idx] = MeshoptSimplifier.simplify(m.idx, m.pos, 3, targetTris * 3, error, []);
  // compact vertices
  const map = new Map(); const pos = [];
  const nidx = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) {
    let j = map.get(idx[i]);
    if (j === undefined) { j = pos.length / 3; map.set(idx[i], j); pos.push(m.pos[idx[i] * 3], m.pos[idx[i] * 3 + 1], m.pos[idx[i] * 3 + 2]); }
    nidx[i] = j;
  }
  return { pos: new Float32Array(pos), idx: nidx };
}

async function writeGlb(regions, file) {
  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene('body');
  const mat = doc.createMaterial('default').setBaseColorFactor([0.8, 0.8, 0.8, 1]);
  const root = doc.createNode('body');
  scene.addChild(root);
  for (const [slug, m] of regions) {
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(m.pos))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(vertexNormals(m)))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(m.idx))
      .setMaterial(mat);
    const mesh = doc.createMesh(slug).addPrimitive(prim);
    root.addChild(doc.createNode(slug).setMesh(mesh));
  }
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await doc.transform(
    dedup(), prune(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 14, quantizeNormal: 8 }),
  );
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await io.write(file, doc);
  return fs.statSync(file).size;
}

// ---------------------------------------------------------------------------
async function main() {
  const manifest = readManifest();
  const raw = new Map(); // slug -> [mesh]
  for (const [slug, pats] of REGIONS) {
    const rows = manifest.filter((r) => pats.some((p) => p.test(r.name)));
    const meshes = [];
    for (const r of rows) meshes.push(loadObj(await ensureFile(r.file)));
    raw.set(slug, meshes);
    if (pats.length && !rows.length) console.warn('no source for', slug);
  }
  // frame: feet at y=0, pelvis centre at x=z=0 (from the skin)
  const skin0 = merge(raw.get('skin'));
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < skin0.pos.length; i += 3) { minY = Math.min(minY, skin0.pos[i]); maxY = Math.max(maxY, skin0.pos[i]); }
  const pelvisY = minY + 0.53 * (maxY - minY);
  let sx = 0, sz = 0, cnt = 0, zmin = Infinity, zmax = -Infinity;
  for (let i = 0; i < skin0.pos.length; i += 3) {
    if (Math.abs(skin0.pos[i + 1] - pelvisY) < 0.03) { zmin = Math.min(zmin, skin0.pos[i + 2]); zmax = Math.max(zmax, skin0.pos[i + 2]); sx += skin0.pos[i]; cnt++; }
  }
  const off = [-sx / cnt, -minY, -(zmin + zmax) / 2];
  const H = maxY - minY;
  console.log('height', H.toFixed(3), 'offset', off.map((v) => v.toFixed(4)));
  for (const meshes of raw.values()) for (const m of meshes) for (let i = 0; i < m.pos.length; i += 3) {
    m.pos[i] += off[0]; m.pos[i + 1] += off[1]; m.pos[i + 2] += off[2];
  }
  const merged = new Map([...raw].map(([k, v]) => [k, v.length ? merge(v) : null]));
  const skinOuter = outerSkin(merged.get('skin'));
  console.log('skin outer faces', skinOuter.idx.length / 3, 'of', merged.get('skin').idx.length / 3);
  const skin = taubin(skinOuter, 8);
  merged.set('skin', skin);
  const skinN = vertexNormals(skin);
  // landmarks (metres above floor) from source muscles
  const bounds = (m) => { const b = [Infinity, -Infinity]; for (let i = 1; i < m.pos.length; i += 3) { b[0] = Math.min(b[0], m.pos[i]); b[1] = Math.max(b[1], m.pos[i]); } return b; };
  const pect = bounds(merge(raw.get('adductors')));
  const chest = bounds(merged.get('chest'));
  const L = {
    pubisY: pect[1] - 0.01,
    xiphY: chest[0] + 0.07,
    crestY: bounds(merged.get('gluteal'))[1] - 0.01,
    axillaY: chest[0] + 0.21,
  };
  // torso half-width per height (gap between torso and arm) from skin
  L.torsoHalf = (y) => 0.135 + 0.04 * smooth(L.crestY, L.axillaY, y);
  console.log('landmarks', JSON.stringify(L));
  merged.set('abs', synthAbs(skin, skinN, L));
  const lats = synthLats(skin, skinN, L);
  merged.set('upper-back', merge([merged.get('upper-back'), lats]));
  // drop finger / toe tendons (forearm extensors & flexors, foot extensors) below wrist / ankle
  const wristY = 0.875, ankleY = 0.085;
  for (const k of ['forearm', 'muscle', 'calves']) merged.set(k, filterFaces(merged.get(k), (x, y) => y > ankleY && !(Math.abs(x) > 0.19 && y < wristY)));
  // remove the front-medial aponeurosis of the external oblique so the abs show
  merged.set('obliques', filterFaces(merged.get('obliques'), (x, y, z) => !(z > 0.0 && y > L.pubisY - 0.02 && Math.abs(x) < absHalf((y - L.pubisY) / (L.xiphY - L.pubisY)) - 0.012)));

  for (const variant of ['male', 'female']) {
    const regions = [];
    let tris = 0;
    for (const [slug, , budget] of REGIONS) {
      let m = merged.get(slug);
      if (!m) continue;
      if (variant === 'female' && slug === 'skin') m = neutralizeGroin(m, L);
      if (variant === 'female') m = { pos: femaleWarp(m.pos, slug === 'skin', H), idx: m.idx };
      const s = simplify(m, slug === 'upper-back' ? budget + LATS_BUDGET : budget, slug === 'skin' ? 0.05 : 0.02);
      regions.push([slug, s]);
      tris += s.idx.length / 3;
      console.log(variant, slug.padEnd(11), String(m.idx.length / 3).padStart(7), '->', s.idx.length / 3);
    }
    const size = await writeGlb(regions, path.join(OUT_DIR, `body-${variant}.glb`));
    console.log(variant, 'tris', tris, 'bytes', size);
  }
}
await main();
