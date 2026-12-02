// Map QA (Phase A1): geometric sanity checks over built tiles. Finds the things that look glitchy or cheap in game.
// Usage (repo root): node tools/mapgen/src/qa.ts            (REGION env, default dhaka-core)
// Output: map-src/qa/<region>.qa.json (all issues) + map-src/qa/<region>.qa.md (summary, worst spots first)
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { LocalProjection } from '../../../packages/map/src/project.ts';
import type { Area, Building, Junction, RegionManifest, Road, RoadKind, TileData } from '../../../packages/map/src/types.ts';

const REGION = process.env.REGION ?? 'dhaka-core';
const ROOT = new URL('../../../', import.meta.url);
const path = (p: string) => new URL(p, ROOT);
const REGIONS = JSON.parse(readFileSync(path('tools/mapgen/regions.json'), 'utf8')) as Record<string, { bbox: { south: number; west: number; north: number; east: number } }>;
const mapDir = path(`apps/game/public/maps/${REGION}/`);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', mapDir), 'utf8')) as RegionManifest;
const proj = new LocalProjection(manifest.origin);

// ---------- load ----------
const tiles: TileData[] = readdirSync(new URL('tiles/', mapDir)).map((f) => JSON.parse(readFileSync(new URL(`tiles/${f}`, mapDir), 'utf8')));
const roads: (Road & { tile: string })[] = [];
const junctions: (Junction & { tile: string })[] = [];
const buildings: (Building & { tile: string })[] = [];
const areas: (Area & { tile: string })[] = [];
for (const t of tiles) {
  for (const r of t.roads) roads.push({ ...r, tile: t.id });
  for (const j of t.junctions) junctions.push({ ...j, tile: t.id });
  for (const b of t.buildings) buildings.push({ ...b, tile: t.id });
  for (const a of t.areas) areas.push({ ...a, tile: t.id });
}
const MOTOR = new Set<RoadKind>(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'track', 'other']);
const MAJOR = new Set<RoadKind>(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

// ---------- helpers ----------
type Issue = { type: string; sev: number; x: number; z: number; tile: string; msg: string; ids?: number[] };
const issues: Issue[] = [];
const add = (type: string, sev: number, x: number, z: number, msg: string, ids?: number[]) => {
  const tile = `${Math.floor(x / manifest.tileSize)}_${Math.floor(z / manifest.tileSize)}`;
  issues.push({ type, sev, x: Math.round(x), z: Math.round(z), tile, msg, ids });
};
const P = (r: Road, k: number): [number, number, number] => [r.pts[k * 3], r.pts[k * 3 + 1], r.pts[k * 3 + 2]];
const nPts = (r: Road) => r.pts.length / 3;
function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2)) : 0;
  return { d: Math.hypot(px - (ax + dx * t), pz - (az + dz * t)), t };
}
function pip(x: number, z: number, ring: number[]) {
  let inside = false;
  for (let i = 0, j = ring.length / 2 - 1; i < ring.length / 2; j = i++) {
    const xi = ring[i * 2], zi = ring[i * 2 + 1], xj = ring[j * 2], zj = ring[j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function ringArea(ring: number[]) {
  let a = 0;
  for (let i = 0, j = ring.length / 2 - 1; i < ring.length / 2; j = i++) a += ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
  return a / 2;
}
const bbox = (ring: number[]) => {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); z0 = Math.min(z0, ring[i + 1]); z1 = Math.max(z1, ring[i + 1]); }
  return { x0, z0, x1, z1 };
};

/** Uniform hash grid of items by bbox. */
class Grid<T> {
  cell: number;
  map = new Map<string, T[]>();
  constructor(cell: number) { this.cell = cell; }
  add(item: T, x0: number, z0: number, x1: number, z1: number) {
    for (let i = Math.floor(x0 / this.cell); i <= Math.floor(x1 / this.cell); i++)
      for (let j = Math.floor(z0 / this.cell); j <= Math.floor(z1 / this.cell); j++) {
        const k = `${i},${j}`;
        let a = this.map.get(k);
        if (!a) this.map.set(k, (a = []));
        a.push(item);
      }
  }
  near(x: number, z: number, r = 0): T[] {
    const out = new Set<T>();
    for (let i = Math.floor((x - r) / this.cell); i <= Math.floor((x + r) / this.cell); i++)
      for (let j = Math.floor((z - r) / this.cell); j <= Math.floor((z + r) / this.cell); j++) for (const it of this.map.get(`${i},${j}`) ?? []) out.add(it);
    return [...out];
  }
}

// Segment index over ground-ish roads.
type Seg = { r: Road & { tile: string }; k: number; ax: number; ay: number; az: number; bx: number; by: number; bz: number };
const segGrid = new Grid<Seg>(20);
for (const r of roads) for (let k = 1; k < nPts(r); k++) {
  const a = P(r, k - 1), b = P(r, k);
  const pad = r.width / 2 + 1;
  segGrid.add({ r, k, ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2] }, Math.min(a[0], b[0]) - pad, Math.min(a[2], b[2]) - pad, Math.max(a[0], b[0]) + pad, Math.max(a[2], b[2]) + pad);
}
const jGrid = new Grid<Junction>(20);
for (const j of junctions) { const b = j.poly.length >= 6 ? bbox(j.poly) : { x0: j.x - 5, z0: j.z - 5, x1: j.x + 5, z1: j.z + 5 }; jGrid.add(j, b.x0, b.z0, b.x1, b.z1); }
const nearJunction = (x: number, z: number, y: number, pad: number) =>
  jGrid.near(x, z, pad + 15).some((j) => Math.abs(j.y - y) < 2 && (Math.hypot(j.x - x, j.z - z) < pad + 4 || (j.poly.length >= 6 && pip(x, z, j.poly))));
const bGrid = new Grid<Building & { tile: string }>(25);
for (const b of buildings) { const bb = bbox(b.outer); bGrid.add(b, bb.x0, bb.z0, bb.x1, bb.z1); }
const nearestRoadName = (x: number, z: number) => {
  let best = { d: Infinity, name: '' };
  for (const s of segGrid.near(x, z, 40)) {
    if (!s.r.name && !s.r.nameBn) continue;
    const { d } = segDist(x, z, s.ax, s.az, s.bx, s.bz);
    if (d < best.d) best = { d, name: s.r.name ?? s.r.nameBn ?? '' };
  }
  return best.d < 80 ? best.name : '';
};

// ---------- 1. overlapping road ribbons (not at a junction, same level) ----------
for (const r of roads) {
  if (!MOTOR.has(r.kind) || r.tunnel) continue;
  for (let k = 1; k < nPts(r); k++) {
    const a = P(r, k - 1), b = P(r, k);
    const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
    for (let s = 1; s < L; s += 3) {
      const t = s / L, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, z = a[2] + (b[2] - a[2]) * t;
      for (const o of segGrid.near(x, z, r.width)) {
        if (o.r.id === r.id || o.r.id < r.id || !MOTOR.has(o.r.kind) || o.r.tunnel) continue;
        const { d, t: ot } = segDist(x, z, o.ax, o.az, o.bx, o.bz);
        const oy = o.ay + (o.by - o.ay) * ot;
        if (Math.abs(oy - y) > 1.5) continue; // different deck level (flyover above)
        const lim = (r.width + o.r.width) / 2 - 0.8;
        if (d >= lim) continue;
        if (nearJunction(x, z, y, Math.max(r.width, o.r.width))) continue;
        // Parallel carriageways that touch at the median are fine if they barely overlap; real overlap = deep.
        const depth = lim - d;
        add('road-overlap', depth > 2 ? 3 : 2, x, z, `${r.kind} ${r.id} ribbon overlaps ${o.r.kind} ${o.r.id} by ${depth.toFixed(1)} m away from any junction`, [r.id, o.r.id]);
      }
    }
  }
}

// ---------- 2. sharp kinks / tiny segments / steep grades ----------
for (const r of roads) {
  if (!MOTOR.has(r.kind)) continue;
  for (let k = 1; k < nPts(r); k++) {
    const a = P(r, k - 1), b = P(r, k);
    const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (L < 0.25) add('tiny-segment', 1, a[0], a[2], `${r.kind} ${r.id} has a ${L.toFixed(2)} m segment`, [r.id]);
    if (L > 1 && !r.elevated && Math.abs(b[1] - a[1]) / L > 0.09) add('steep', 2, a[0], a[2], `${r.kind} ${r.id} grade ${((Math.abs(b[1] - a[1]) / L) * 100).toFixed(0)} %`, [r.id]);
    if (k < nPts(r) - 1) {
      const c = P(r, k + 1);
      const h1 = Math.atan2(b[0] - a[0], b[2] - a[2]), h2 = Math.atan2(c[0] - b[0], c[2] - b[2]);
      let turn = Math.abs(h2 - h1); if (turn > Math.PI) turn = 2 * Math.PI - turn;
      const deg = (turn * 180) / Math.PI;
      const L2 = Math.hypot(c[0] - b[0], c[2] - b[2]);
      // A sharp corner on a wide road without a junction there → ribbon folds/pinches.
      if (deg > 35 && r.width >= 5 && Math.min(L, L2) > 0.5 && !nearJunction(b[0], b[2], b[1], r.width))
        add('sharp-corner', deg > 70 ? 3 : 2, b[0], b[2], `${r.kind} ${r.id} turns ${deg.toFixed(0)}° at a single vertex (width ${r.width} m) — ribbon pinches`, [r.id]);
    }
  }
  // Ground road floating / sunk (not elevated, not a ramp) — y should be 0 at ground.
  if (!r.elevated && !r.link) {
    const ys = r.pts.filter((_, i) => i % 3 === 1);
    const maxY = Math.max(...ys);
    if (maxY > 0.3 && maxY < 3) { const k = ys.indexOf(maxY); add('raised-ground-road', 2, r.pts[k * 3], r.pts[k * 3 + 2], `${r.kind} ${r.id} not elevated but sits at y=${maxY.toFixed(1)} m (half-ramp?)`, [r.id]); }
  }
}


// ---------- 3. buildings on roads / overlapping buildings ----------
for (const r of roads) {
  if (!MOTOR.has(r.kind) || r.elevated || r.tunnel) continue;
  for (let k = 1; k < nPts(r); k++) {
    const a = P(r, k - 1), b = P(r, k);
    const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (L < 0.01) continue;
    const nx = -(b[2] - a[2]) / L, nz = (b[0] - a[0]) / L;
    for (let s = 0; s < L; s += 4) {
      const t = s / L, x = a[0] + (b[0] - a[0]) * t, z = a[2] + (b[2] - a[2]) * t;
      for (const off of [0, r.width * 0.35, -r.width * 0.35]) {
        const px = x + nx * off, pz = z + nz * off;
        for (const bd of bGrid.near(px, pz)) {
          if (bd.minHeight > 3) continue; // overhanging upper floors are fine
          if (pip(px, pz, bd.outer)) { add('building-on-road', off === 0 ? 3 : 2, px, pz, `${r.kind} ${r.id} runs through building ${bd.id} (${bd.kind}, ${bd.height} m)`, [r.id, bd.id]); s += 20; break; }
        }
      }
    }
  }
}
{
  const seen = new Set<string>();
  for (const b of buildings) {
    const c = centroidOf(b.outer);
    for (const o of bGrid.near(c[0], c[1])) {
      if (o.id === b.id || seen.has(`${o.id}-${b.id}`)) continue;
      if (pip(c[0], c[1], o.outer) && Math.abs(Math.abs(ringArea(o.outer)) - Math.abs(ringArea(b.outer))) > 1 && o.minHeight === b.minHeight) {
        seen.add(`${b.id}-${o.id}`);
        add('building-overlap', 1, c[0], c[1], `building ${b.id} sits inside building ${o.id} (z-fighting walls/roofs)`, [b.id, o.id]);
      }
    }
  }
}
function centroidOf(ring: number[]): [number, number] {
  let x = 0, z = 0; const n = ring.length / 2;
  for (let i = 0; i < ring.length; i += 2) { x += ring[i]; z += ring[i + 1]; }
  return [x / n, z / n];
}

// ---------- 4. junction shapes ----------
for (const j of junctions) {
  if (j.poly.length < 6) { add('junction-no-poly', 2, j.x, j.z, `junction ${j.id} (${j.kind}) has no surface polygon — gap/hole likely`, [j.id]); continue; }
  const A = Math.abs(ringArea(j.poly));
  const b = bbox(j.poly);
  const span = Math.max(b.x1 - b.x0, b.z1 - b.z0);
  if (A > 3000 || span > 90) add('junction-huge', 2, j.x, j.z, `junction ${j.id} polygon ${A.toFixed(0)} m² / span ${span.toFixed(0)} m`, [j.id]);
  if (A < 4 && MOTOR.has(j.kind)) add('junction-tiny', 1, j.x, j.z, `junction ${j.id} polygon only ${A.toFixed(1)} m²`, [j.id]);
}
{ // junction clusters: separate polys close together overlap → flicker, odd kerbs
  for (const j of junctions) for (const o of jGrid.near(j.x, j.z, 8)) {
    if (o.id <= j.id || Math.abs(o.y - j.y) > 1) continue;
    const d = Math.hypot(o.x - j.x, o.z - j.z);
    if (d < 7 && MAJOR.has(j.kind)) add('junction-cluster', 2, (j.x + o.x) / 2, (j.z + o.z) / 2, `junctions ${j.id} & ${o.id} only ${d.toFixed(1)} m apart (should merge into one intersection)`, [j.id, o.id]);
  }
}

// ---------- 5. tile seams ----------
{
  const S = manifest.tileSize;
  const ends = new Map<number, [number, number, number][]>();
  for (const r of roads) {
    const e = ends.get(r.id) ?? []; e.push(P(r, 0), P(r, nPts(r) - 1)); ends.set(r.id, e);
  }
  for (const r of roads) for (const p of [P(r, 0), P(r, nPts(r) - 1)]) {
    const onBorder = Math.abs(p[0] / S - Math.round(p[0] / S)) * S < 0.05 || Math.abs(p[2] / S - Math.round(p[2] / S)) * S < 0.05;
    if (!onBorder) continue;
    const matches = ends.get(r.id)!.filter((q) => Math.hypot(q[0] - p[0], q[2] - p[2]) < 0.3).length;
    if (matches < 2) {
      const inBounds = p[0] > manifest.bounds[0] + 1 && p[0] < manifest.bounds[2] - 1 && p[2] > manifest.bounds[1] + 1 && p[2] < manifest.bounds[3] - 1;
      if (inBounds) add('tile-seam', 3, p[0], p[2], `${r.kind} ${r.id} ends at a tile border with no continuation in the next tile`, [r.id]);
    } else {
      const other = ends.get(r.id)!.find((q) => q !== p && Math.hypot(q[0] - p[0], q[2] - p[2]) < 0.3);
      if (other && Math.abs(other[1] - p[1]) > 0.05) add('tile-seam', 2, p[0], p[2], `${r.kind} ${r.id} height jumps ${Math.abs(other[1] - p[1]).toFixed(2)} m at tile border`, [r.id]);
    }
  }
}

// ---------- 6. dangling stubs ----------
{
  const endCount = new Map<string, number>();
  const key = (p: [number, number, number]) => `${Math.round(p[0] * 2)},${Math.round(p[2] * 2)}`;
  for (const r of roads) for (let k = 0; k < nPts(r); k++) { const kk = key(P(r, k)); endCount.set(kk, (endCount.get(kk) ?? 0) + 1); }
  for (const r of roads) {
    if (!MOTOR.has(r.kind) || r.kind === 'service' || r.kind === 'track') continue;
    let len = 0; for (let k = 1; k < nPts(r); k++) len += Math.hypot(r.pts[k * 3] - r.pts[k * 3 - 3], r.pts[k * 3 + 2] - r.pts[k * 3 - 1]);
    if (len < 12 && nPts(r) >= 2) { const p = P(r, 0); add('stub-road', 1, p[0], p[2], `${r.kind} ${r.id} piece only ${len.toFixed(1)} m long`, [r.id]); }
  }
}

// ---------- 7. driveways / service roads drawn as full roads ----------
const service = roads.filter((r) => r.kind === 'service');
let serviceLen = 0;
for (const r of service) for (let k = 1; k < nPts(r); k++) serviceLen += Math.hypot(r.pts[k * 3] - r.pts[k * 3 - 3], r.pts[k * 3 + 2] - r.pts[k * 3 - 1]);
for (const r of service) {
  // service road meeting a major road: a driveway mouth — currently a full junction with kerb gaps.
  for (const p of [P(r, 0), P(r, nPts(r) - 1)]) {
    const maj = segGrid.near(p[0], p[2], 15).find((s) => MAJOR.has(s.r.kind) && segDist(p[0], p[2], s.ax, s.az, s.bx, s.bz).d < s.r.width / 2 + 2);
    if (maj) { add('driveway-mouth', 1, p[0], p[2], `service road ${r.id} meets ${maj.r.kind} ${maj.r.id} as a full junction (should be a kerb-dip driveway)`, [r.id, maj.r.id]); break; }
  }
}

// ---------- 8. barren ground (the "cheap" look) ----------
// Rasterise at 4 m: what covers each cell? Roads/sidewalks, buildings, real surfaces (park/water/pitch…).
// Landuse polygons (residential/commercial/…) do NOT count — they are just flat colour in game.
const box = REGIONS[REGION].bbox;
const [cx0, cz1] = proj.toLocal(box.south, box.west);
const [cx1, cz0] = proj.toLocal(box.north, box.east);
const RES = 4;
const W = Math.ceil((cx1 - cx0) / RES), H = Math.ceil((cz1 - cz0) / RES);
const cover = new Uint8Array(W * H);
const mark = (x: number, z: number) => { const i = Math.floor((x - cx0) / RES), j = Math.floor((z - cz0) / RES); if (i >= 0 && j >= 0 && i < W && j < H) cover[j * W + i] = 1; };
for (const r of roads) for (let k = 1; k < nPts(r); k++) {
  const a = P(r, k - 1), b = P(r, k);
  const L = Math.hypot(b[0] - a[0], b[2] - a[2]); if (L < 0.01) continue;
  const nx = -(b[2] - a[2]) / L, nz = (b[0] - a[0]) / L;
  const half = r.width / 2 + Math.max(r.walkL, r.walkR);
  for (let s = 0; s <= L; s += RES / 2) for (let o = -half; o <= half; o += RES / 2) mark(a[0] + (b[0] - a[0]) * (s / L) + nx * o, a[2] + (b[2] - a[2]) * (s / L) + nz * o);
}
const fillRing = (ring: number[], holes?: number[][]) => {
  const b = bbox(ring);
  for (let x = Math.max(b.x0, cx0); x <= Math.min(b.x1, cx1); x += RES) for (let z = Math.max(b.z0, cz0); z <= Math.min(b.z1, cz1); z += RES)
    if (pip(x + RES / 2, z + RES / 2, ring) && !(holes ?? []).some((h) => pip(x + RES / 2, z + RES / 2, h))) mark(x + RES / 2, z + RES / 2);
};
for (const b of buildings) fillRing(b.outer, b.holes);
const SURF = new Set(['park', 'grass', 'water', 'wood', 'scrub', 'sand', 'pitch', 'playground', 'parking', 'plaza', 'cemetery', 'railway', 'farmland']);
for (const a of areas) if (SURF.has(a.kind)) fillRing(a.outer, a.holes);
// Aggregate into 50 m blocks.
const BLK = Math.round(50 / RES);
const barrenBlocks: { x: number; z: number; frac: number }[] = [];
let barrenCells = 0;
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (!cover[j * W + i]) barrenCells++;
for (let bj = 0; bj < H; bj += BLK) for (let bi = 0; bi < W; bi += BLK) {
  let empty = 0, n = 0;
  for (let j = bj; j < Math.min(H, bj + BLK); j++) for (let i = bi; i < Math.min(W, bi + BLK); i++) { n++; if (!cover[j * W + i]) empty++; }
  const frac = empty / n;
  if (frac > 0.7) barrenBlocks.push({ x: cx0 + (bi + BLK / 2) * RES, z: cz0 + (bj + BLK / 2) * RES, frac });
}
for (const b of barrenBlocks) add('barren', b.frac > 0.9 ? 2 : 1, b.x, b.z, `50 m block ${(b.frac * 100).toFixed(0)} % empty ground (no buildings/roads/surfaces)`);

// ---------- report ----------
// Merge duplicates: same type within 15 m → keep highest severity, count occurrences.
issues.sort((a, b) => b.sev - a.sev);
const merged: (Issue & { count: number; lat: number; lon: number; near: string })[] = [];
const mGrid = new Grid<(typeof merged)[number]>(30);
for (const it of issues) {
  const dup = mGrid.near(it.x, it.z, 15).find((m) => m.type === it.type && Math.hypot(m.x - it.x, m.z - it.z) < 15);
  if (dup) { dup.count++; continue; }
  const g = proj.toGeo(it.x, it.z);
  const m = { ...it, count: 1, lat: +g.lat.toFixed(6), lon: +g.lon.toFixed(6), near: nearestRoadName(it.x, it.z) };
  merged.push(m); mGrid.add(m, it.x, it.z, it.x, it.z);
}
const byType: Record<string, { spots: number; raw: number; sev3: number }> = {};
for (const m of merged) { const t = (byType[m.type] ??= { spots: 0, raw: 0, sev3: 0 }); t.spots++; t.raw += m.count; if (m.sev === 3) t.sev3++; }
const byTile: Record<string, number> = {};
for (const m of merged) if (m.type !== 'barren') byTile[m.tile] = (byTile[m.tile] ?? 0) + m.sev;

const outDir = path('map-src/qa/');
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
const summary = {
  region: REGION, generatedAt: new Date().toISOString(), tiles: tiles.length,
  counts: { roads: roads.length, junctions: junctions.length, buildings: buildings.length, areas: areas.length, serviceRoads: service.length, serviceKm: +(serviceLen / 1000).toFixed(1) },
  barrenPct: +((barrenCells / (W * H)) * 100).toFixed(1), byType, worstTiles: Object.entries(byTile).sort((a, b) => b[1] - a[1]).slice(0, 15),
};
writeFileSync(new URL(`${REGION}.qa.json`, outDir), JSON.stringify({ summary, issues: merged }, null, 1));

const lines: string[] = [`# Map QA — ${REGION}`, '', `Generated ${summary.generatedAt}. ${tiles.length} tiles, ${roads.length} road pieces, ${junctions.length} junctions, ${buildings.length} buildings.`, '',
  `**Barren ground inside the core box: ${summary.barrenPct} %** (no building, road/footpath or real surface — only flat landuse colour).`, `Service roads: ${service.length} pieces, ${summary.counts.serviceKm} km (all drawn as full roads today).`, '',
  '## Issues by type', '', '| type | spots | raw hits | severe |', '|---|---|---|---|',
  ...Object.entries(byType).sort((a, b) => b[1].spots - a[1].spots).map(([t, v]) => `| ${t} | ${v.spots} | ${v.raw} | ${v.sev3} |`), '',
  '## Worst tiles (severity sum, excluding barren)', '', ...summary.worstTiles.map(([t, s]) => `- ${t}: ${s}`), '',
  '## Top severe spots', '', '| type | where | lat,lon | note |', '|---|---|---|---|',
  ...merged.filter((m) => m.sev >= 3).slice(0, 60).map((m) => `| ${m.type}${m.count > 1 ? ` ×${m.count}` : ''} | ${m.near || '—'} (${m.x}, ${m.z}) | ${m.lat},${m.lon} | ${m.msg} |`)];
writeFileSync(new URL(`${REGION}.qa.md`, outDir), lines.join('\n') + '\n');
console.log(lines.slice(0, 40).join('\n'));
