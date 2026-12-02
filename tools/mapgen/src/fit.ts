// Phase B fixes that make OSM geometry sit naturally in the city:
//  - fitWidths: narrow lanes / drop footpaths where buildings leave less room than the class default
//    (Dhaka gullies are 3–4 m between walls; defaults of 6 m + footpaths made roads run through houses).
//  - filletCorners: round single-vertex corners so wide ribbons don't pinch/fold.
import type { RoadKind } from '../../../packages/map/src/types.ts';
import { SegmentGrid, type RoadWay } from './network.ts';

/** Minimum believable carriageway per class when squeezed by buildings. */
const MIN_W: Partial<Record<RoadKind, number>> = {
  tertiary: 5.0, unclassified: 3.2, residential: 3.2, living_street: 3.0, service: 2.8, track: 2.6, other: 3.0,
};
const RAY = 16; // metres we look sideways for walls

export interface FitStats { shifted: number; shiftSum: number; open: number; fits: number; asym: number; checked: number; narrowed: number; walksDropped: number; widthBefore: number; widthAfter: number }

/** Distance along a ray (p + n·t, 0 < t ≤ RAY) to the first building edge, or Infinity. */
function rayHit(grid: SegmentGrid<number>, px: number, pz: number, nx: number, nz: number): number {
  let best = Infinity;
  for (const s of grid.query(px + nx * RAY / 2, pz + nz * RAY / 2, RAY / 2 + 1)) {
    const ex = s.b[0] - s.a[0], ez = s.b[1] - s.a[1];
    const den = nx * ez - nz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const wx = s.a[0] - px, wz = s.a[1] - pz;
    const t = (wx * ez - wz * ex) / den; // along ray
    const u = (wx * nz - wz * nx) / den; // along edge
    if (t > 0.05 && t <= RAY && u >= 0 && u <= 1 && t < best) best = t;
  }
  return best;
}

function inAnyRing(rings: [number, number][][], ringGrid: SegmentGrid<number>, x: number, z: number) {
  const ids = new Set<number>();
  for (const s of ringGrid.query(x, z, 1)) ids.add(s.item);
  for (const id of ids) {
    const r = rings[id];
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if ((r[i][1] > z) !== (r[j][1] > z) && x < ((r[j][0] - r[i][0]) * (z - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}

const pct = (a: number[], q: number) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length * q)]; };

/**
 * Per-side fit. For each side (renderer convention: left = (dz, −dx), the walkL side) take a robust wall clearance.
 * 1) squeezed between walls → drop footpaths, then narrow to the class minimum;
 * 2) off-centre (one side hugs walls, the other has room) → shift the centreline toward the open side (≤ 2.5 m,
 *    tapered to 0 at nodes shared with other ways so junctions stay put);
 * 3) leftover deficit on a side → drop that side's footpath / narrow.
 */
export function fitWidths(roads: RoadWay[], buildingRings: [number, number][][], locked: Set<number>): FitStats {
  const grid = new SegmentGrid<number>(24);
  buildingRings.forEach((r, id) => { for (let i = 0; i < r.length; i++) grid.add(r[i], r[(i + 1) % r.length], id); });
  const st: FitStats = { open: 0, fits: 0, asym: 0, checked: 0, narrowed: 0, walksDropped: 0, widthBefore: 0, widthAfter: 0, shifted: 0, shiftSum: 0 };
  // Nodes shared by several ways (junctions, way joins) must not move.
  const use = new Map<number, number>();
  for (const r of roads) for (const id of r.ids) use.set(id, (use.get(id) ?? 0) + 1);
  for (const r of roads) {
    const minW = MIN_W[r.kind];
    if (minW === undefined || r.bridge || r.layer >= 1 || r.tunnel || r.tags.width || locked.has(r.id)) continue;
    st.checked++;
    const left: number[] = [], right: number[] = [];
    let samples = 0;
    for (let i = 1; i < r.xz.length; i++) {
      const [ax, az] = r.xz[i - 1], [bx, bz] = r.xz[i];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 0.5) continue;
      const lx = (bz - az) / L, lz = -(bx - ax) / L;
      for (let s = Math.min(1.5, L / 2); s < L; s += 3) {
        const px = ax + (bx - ax) * (s / L), pz = az + (bz - az) * (s / L);
        samples++;
        if (inAnyRing(buildingRings, grid, px, pz)) continue;
        const cl = rayHit(grid, px, pz, lx, lz), cr = rayHit(grid, px, pz, -lx, -lz);
        if (cl < Infinity) left.push(cl);
        if (cr < Infinity) right.push(cr);
      }
    }
    if (samples < 2) continue;
    // A side counts as walled if ≥ 35 % of samples hit; clearance = 25th percentile of hits.
    const cL = left.length >= Math.max(2, samples * 0.35) ? pct(left, 0.25) - 0.3 : Infinity;
    const cR = right.length >= Math.max(2, samples * 0.35) ? pct(right, 0.25) - 0.3 : Infinity;
    if (cL === Infinity && cR === Infinity) { st.open++; continue; }
    const before = { w: r.width, wl: r.walkL, wr: r.walkR };
    const needL = () => r.width / 2 + r.walkL, needR = () => r.width / 2 + r.walkR;
    if (needL() <= cL && needR() <= cR) { st.fits++; continue; }
    // 1) both sides walled and corridor too small
    if (cL < Infinity && cR < Infinity && cL + cR < r.width + r.walkL + r.walkR) {
      const room = Math.max(0, cL + cR - r.width);
      const k = r.walkL + r.walkR > 0 ? Math.min(1, room / (r.walkL + r.walkR)) : 0;
      r.walkL = r.walkL * k < 0.9 ? 0 : Math.round(r.walkL * k * 10) / 10;
      r.walkR = r.walkR * k < 0.9 ? 0 : Math.round(r.walkR * k * 10) / 10;
      r.width = Math.max(minW, Math.min(r.width, cL + cR - r.walkL - r.walkR));
    }
    // 2) shift toward the side with slack (positive = toward left)
    let shift = 0;
    const defL = needL() - cL, defR = needR() - cR;
    if (defL > 0 && defR < 0) shift = -Math.min(defL, -defR, 2.5);
    else if (defR > 0 && defL < 0) shift = Math.min(defR, -defL, 2.5);
    if (Math.abs(shift) > 0.15) {
      applyShift(r, shift, use);
      st.shifted++; st.shiftSum += Math.abs(shift);
    } else shift = 0;
    // 3) whatever is still missing on a side
    const effL = cL + shift, effR = cR - shift; // shifting left gives the left side less room
    for (const side of ['L', 'R'] as const) {
      const c = side === 'L' ? effL : effR;
      const walk = side === 'L' ? r.walkL : r.walkR;
      let def = r.width / 2 + walk - c;
      if (def <= 0) continue;
      if (walk > 0) { const nw = Math.max(0, walk - def); const v = nw < 0.9 ? 0 : Math.round(nw * 10) / 10; def -= walk - v; if (side === 'L') r.walkL = v; else r.walkR = v; }
      if (def > 0) r.width = Math.max(minW, r.width - 2 * def);
    }
    r.width = Math.round(r.width * 10) / 10;
    if (r.width < 4.8 && !r.oneway) r.lanes = 1;
    if (r.width < before.w - 0.05) { st.narrowed++; st.widthBefore += before.w; st.widthAfter += r.width; }
    if ((before.wl || before.wr) && !r.walkL && !r.walkR) st.walksDropped++;
    if (Math.max(Math.abs(defL), Math.abs(defR)) > 0 && (cL === Infinity || cR === Infinity)) st.asym++;
  }
  return st;
}

/** Move a way's free nodes sideways by `shift` (+ = left), tapering to 0 within 10 m of fixed (shared/end) nodes. */
function applyShift(r: RoadWay, shift: number, use: Map<number, number>) {
  const n = r.xz.length;
  const fixed = r.ids.map((id, k) => k === 0 || k === n - 1 || (use.get(id) ?? 0) > 1);
  const cum = [0];
  for (let k = 1; k < n; k++) cum.push(cum[k - 1] + Math.hypot(r.xz[k][0] - r.xz[k - 1][0], r.xz[k][1] - r.xz[k - 1][1]));
  const fixedAt = cum.filter((_, k) => fixed[k]);
  const out = r.xz.map((p, k) => {
    if (fixed[k]) return p;
    const d = Math.min(...fixedAt.map((c) => Math.abs(c - cum[k])));
    const f = Math.min(1, d / 10) * shift;
    const a = r.xz[Math.max(0, k - 1)], b = r.xz[Math.min(n - 1, k + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    return [p[0] + (dz / L) * f, p[1] + (-dx / L) * f] as [number, number];
  });
  r.xz = out;
}

/**
 * Replace sharp interior vertices of a 3D polyline with short circular-ish arcs (radius from road width),
 * limited to 45 % of each neighbouring segment so successive corners never overlap. Endpoints are untouched
 * (they meet junctions / tile borders).
 */
export function filletCorners(pts: [number, number, number][], width: number): [number, number, number][] {
  if (pts.length < 3) return pts;
  const out: [number, number, number][] = [pts[0]];
  const R = Math.max(4, width * 1.1);
  for (let k = 1; k < pts.length - 1; k++) {
    const a = pts[k - 1], b = pts[k], c = pts[k + 1];
    const d1x = b[0] - a[0], d1z = b[2] - a[2], d2x = c[0] - b[0], d2z = c[2] - b[2];
    const L1 = Math.hypot(d1x, d1z), L2 = Math.hypot(d2x, d2z);
    if (L1 < 0.3 || L2 < 0.3) { out.push(b); continue; }
    const cos = (d1x * d2x + d1z * d2z) / (L1 * L2);
    const turn = Math.acos(Math.max(-1, Math.min(1, cos)));
    if (turn < (20 * Math.PI) / 180) { out.push(b); continue; }
    // Tangent length for radius R; clamp to what the segments allow.
    const tl = Math.min(R * Math.tan(turn / 2), L1 * 0.45, L2 * 0.45);
    if (tl < 0.6) { out.push(b); continue; } // too tight to round without sub-step slivers
    const p0: [number, number, number] = [b[0] - (d1x / L1) * tl, b[1] - ((b[1] - a[1]) / L1) * tl, b[2] - (d1z / L1) * tl];
    const p1: [number, number, number] = [b[0] + (d2x / L2) * tl, b[1] + ((c[1] - b[1]) / L2) * tl, b[2] + (d2z / L2) * tl];
    const n = Math.max(2, Math.min(Math.ceil(turn / (12 * Math.PI / 180)), Math.floor(tl / 0.5))); // ~12°/step, ≥ ~0.5 m chords
    for (let s = 0; s <= n; s++) { // quadratic Bézier p0 → b → p1 (close to an arc for these angles)
      const t = s / n, u = 1 - t;
      out.push([u * u * p0[0] + 2 * u * t * b[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * b[1] + t * t * p1[1], u * u * p0[2] + 2 * u * t * b[2] + t * t * p1[2]]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
