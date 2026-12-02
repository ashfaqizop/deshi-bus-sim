// Road network: elevation (flyovers, foot-over-bridges, ramps), junction surfaces and trimming of road pieces.
import type { Junction, RoadKind } from '../../../packages/map/src/types.ts';
import { MOTOR, roadRank } from './classify.ts';
import type { Tags } from './osm.ts';

export interface RoadWay {
  id: number;
  kind: RoadKind;
  tags: Tags;
  ids: number[];
  xz: [number, number][];
  oneway: boolean;
  lanes: number;
  width: number;
  walkL: number;
  walkR: number;
  link: boolean;
  bridge: boolean;
  tunnel: boolean;
  layer: number;
  name?: string;
  nameBn?: string;
  surface?: string;
  /** Driveway / parking aisle / alley: narrow, unmarked, no footpaths. */
  minor?: boolean;
}

/** A trimmed piece of a road way between junctions, with heights. */
export interface RoadPiece {
  way: RoadWay;
  pts: [number, number, number][]; // x, y, z
  d0: number;
  elevated: boolean;
}

const PED = new Set<RoadKind>(['footway', 'path', 'cycleway', 'steps']);
export const isPedestrian = (k: RoadKind) => PED.has(k);

// ---------- spatial hash for segments ----------
export class SegmentGrid<T> {
  private cells = new Map<string, { a: [number, number]; b: [number, number]; item: T }[]>();
  private size: number;
  constructor(size = 50) { this.size = size; }
  private key(i: number, j: number) { return i + ',' + j; }
  add(a: [number, number], b: [number, number], item: T) {
    const s = this.size;
    const i0 = Math.floor(Math.min(a[0], b[0]) / s), i1 = Math.floor(Math.max(a[0], b[0]) / s);
    const j0 = Math.floor(Math.min(a[1], b[1]) / s), j1 = Math.floor(Math.max(a[1], b[1]) / s);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = this.key(i, j);
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = []));
      c.push({ a, b, item });
    }
  }
  query(x: number, z: number, r: number) {
    const s = this.size, out: { a: [number, number]; b: [number, number]; item: T }[] = [];
    const seen = new Set<object>();
    for (let i = Math.floor((x - r) / s); i <= Math.floor((x + r) / s); i++)
      for (let j = Math.floor((z - r) / s); j <= Math.floor((z + r) / s); j++)
        for (const e of this.cells.get(this.key(i, j)) ?? []) if (!seen.has(e)) { seen.add(e); out.push(e); }
    return out;
  }
}

export function closestOnSegment(p: [number, number], a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
  const q: [number, number] = [a[0] + dx * t, a[1] + dz * t];
  return { q, t, dist: Math.hypot(p[0] - q[0], p[1] - q[1]) };
}

function segmentsCross(a: [number, number], b: [number, number], c: [number, number], d: [number, number]) {
  const o = (p: [number, number], q: [number, number], r: [number, number]) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

// ---------- elevation ----------
const FLYOVER_H = 7.2;
const EXPRESSWAY_H = 15;
const FOOTBRIDGE_H = 5.8;
const LOW_BRIDGE_H = 0.7;

/** Height for every road node. Elevated ways ramp up from ground anchors with a maximum slope. */
export function solveHeights(roads: RoadWay[]): Map<number, number> {
  const elevated = roads.filter((r) => r.bridge || r.layer >= 1);
  const ground = roads.filter((r) => !(r.bridge || r.layer >= 1));
  // Ground motor roads, to tell flyovers (cross over a road) from small canal bridges.
  const grid = new SegmentGrid<RoadWay>(60);
  for (const r of ground) if (MOTOR.has(r.kind) || r.kind === 'pedestrian') for (let i = 1; i < r.xz.length; i++) grid.add(r.xz[i - 1], r.xz[i], r);
  const target = new Map<number, number>();
  for (const r of elevated) {
    const nm = `${r.name ?? ''} ${r.nameBn ?? ''}`.toLowerCase();
    let crosses = /flyover|ফ্লাইওভার|expressway|এক্সপ্রেসওয়ে|overpass/.test(nm) || r.kind === 'motorway';
    for (let i = 1; i < r.xz.length && !crosses; i++) {
      const a = r.xz[i - 1], b = r.xz[i];
      const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (const s of grid.query(mid[0], mid[1], len / 2 + 5)) {
        if (s.item.ids.some((id) => r.ids.includes(id))) continue; // connected, not crossing
        if (segmentsCross(a, b, s.a, s.b)) { crosses = true; break; }
      }
    }
    let h: number;
    if (isPedestrian(r.kind) || r.kind === 'pedestrian') h = crosses ? FOOTBRIDGE_H : LOW_BRIDGE_H;
    else if (r.kind === 'motorway' || /expressway|এক্সপ্রেসওয়ে/.test(nm)) h = EXPRESSWAY_H + Math.max(0, r.layer - 2) * 3;
    else h = crosses ? FLYOVER_H * Math.max(1, Math.min(r.layer || 1, 3)) : LOW_BRIDGE_H;
    for (const id of r.ids) target.set(id, Math.max(target.get(id) ?? 0, h));
  }

  // Anchors: nodes on any ground-level (non-steps) way.
  const anchored = new Set<number>();
  for (const r of ground) if (r.kind !== 'steps') for (const id of r.ids) anchored.add(id);
  // Graph over elevated + steps ways.
  const adj = new Map<number, { to: number; cost: number }[]>();
  const link = (a: number, b: number, cost: number) => {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a)!.push({ to: b, cost });
    adj.get(b)!.push({ to: a, cost });
  };
  for (const r of [...elevated, ...ground.filter((g) => g.kind === 'steps')]) {
    const slope = r.kind === 'steps' ? 0.65 : isPedestrian(r.kind) ? 0.14 : 0.055;
    for (let i = 1; i < r.ids.length; i++) {
      const a = r.xz[i - 1], b = r.xz[i];
      link(r.ids[i - 1], r.ids[i], slope * Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
  }
  // Dijkstra from anchors (simple binary heap).
  const dist = new Map<number, number>();
  const heap: [number, number][] = [];
  const push = (n: number, d: number) => {
    heap.push([d, n]);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  for (const n of adj.keys()) if (anchored.has(n)) { dist.set(n, 0); push(n, 0); }
  while (heap.length) {
    const [d, n] = pop();
    if (d > (dist.get(n) ?? Infinity)) continue;
    for (const e of adj.get(n) ?? []) {
      const nd = d + e.cost;
      if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); push(e.to, nd); }
    }
  }
  const h = new Map<number, number>();
  for (const n of adj.keys()) {
    if (anchored.has(n)) { h.set(n, 0); continue; }
    const t = target.get(n);
    const d = dist.get(n);
    if (t === undefined) h.set(n, d !== undefined && Number.isFinite(d) ? Math.min(d, FOOTBRIDGE_H) : 0); // steps-only nodes
    else h.set(n, d !== undefined ? Math.min(t, d) : t);
  }
  return h;
}

// ---------- junctions ----------
interface Arm { way: RoadWay; at: number; dir: 1 | -1; ux: number; uz: number; hw: number }

const angleBetween = (a: Arm, b: Arm) => Math.acos(Math.max(-1, Math.min(1, a.ux * b.ux + a.uz * b.uz)));

/** Unit direction leaving node index `at` along the way in direction `dir`, sampled ~4 m away. */
function armDir(r: RoadWay, at: number, dir: 1 | -1): [number, number] | null {
  const p = r.xz[at];
  let i = at + dir, acc = 0;
  let q = p;
  while (i >= 0 && i < r.xz.length) {
    q = r.xz[i];
    acc = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (acc >= 4) break;
    i += dir;
  }
  if (acc < 0.05) return null;
  return [(q[0] - p[0]) / acc, (q[1] - p[1]) / acc];
}

export interface NetworkResult {
  pieces: RoadPiece[];
  junctions: Junction[];
}

export function buildNetwork(roads: RoadWay[], heights: Map<number, number>, signalNodes: Set<number>): NetworkResult {
  // Arms per node (motor roads + pedestrian streets only; footways just overlap).
  const arms = new Map<number, Arm[]>();
  const wayCount = new Map<number, Set<number>>();
  for (const r of roads) {
    if (isPedestrian(r.kind)) continue;
    r.ids.forEach((id) => {
      if (!wayCount.has(id)) wayCount.set(id, new Set());
      wayCount.get(id)!.add(r.id);
    });
  }
  for (const r of roads) {
    if (isPedestrian(r.kind)) continue;
    r.ids.forEach((id, k) => {
      if ((wayCount.get(id)?.size ?? 0) < 2) return;
      for (const dir of [1, -1] as const) {
        if ((dir === 1 && k === r.ids.length - 1) || (dir === -1 && k === 0)) continue;
        const u = armDir(r, k, dir);
        if (!u) continue;
        if (!arms.has(id)) arms.set(id, []);
        arms.get(id)!.push({ way: r, at: k, dir, ux: u[0], uz: u[1], hw: r.width / 2 });
      }
    });
  }

  // Trim distance per (way, node index, dir) and junction polygons.
  const trim = new Map<string, number>();
  const tkey = (w: number, at: number, dir: number) => `${w}:${at}:${dir}`;
  const junctions: Junction[] = [];
  const junctionNodes = new Set<number>();
  for (const [node, list] of arms) {
    if (list.length < 2) continue;
    // Only arms at (about) the same height meet.
    const y = heights.get(node) ?? 0;
    if (list.length === 2) {
      const bend = Math.PI - angleBetween(list[0], list[1]);
      if (bend < (15 * Math.PI) / 180) continue; // straight continuation: no patch needed
    }
    junctionNodes.add(node);
    const p = list[0].way.xz[list[0].at];
    const corners: [number, number][] = [];
    let best = list[0].way.kind;
    for (const a of list) {
      let t = 0.4;
      for (const b of list) {
        if (a === b) continue;
        const th = angleBetween(a, b);
        if (th > (150 * Math.PI) / 180) continue; // continuing straight on
        t = Math.max(t, b.hw / Math.max(Math.sin(th), 0.4) + 0.6);
      }
      // Never eat more than 45% of the arm (short links) and cap at 28 m.
      const armLen = remainingLength(a.way, a.at, a.dir, (n) => (wayCount.get(n)?.size ?? 0) >= 2);
      t = Math.min(t, armLen * 0.45, 28);
      trim.set(tkey(a.way.id, a.at, a.dir), t);
      const cx = p[0] + a.ux * t, cz = p[1] + a.uz * t;
      corners.push([cx - a.uz * a.hw, cz + a.ux * a.hw], [cx + a.uz * a.hw, cz - a.ux * a.hw]);
      if (roadRank(a.way.kind) < roadRank(best)) best = a.way.kind;
    }
    corners.sort((u, v) => Math.atan2(u[1] - p[1], u[0] - p[0]) - Math.atan2(v[1] - p[1], v[0] - p[0]));
    junctions.push({
      id: node, x: p[0], y, z: p[1],
      poly: corners.flatMap((c) => [r1(c[0]), r1(c[1])]),
      signals: signalNodes.has(node),
      kind: best,
    });
  }

  // Split ways at junction nodes and trim the piece ends.
  const pieces: RoadPiece[] = [];
  for (const r of roads) {
    const cum = [0];
    for (let i = 1; i < r.xz.length; i++) cum.push(cum[i - 1] + Math.hypot(r.xz[i][0] - r.xz[i - 1][0], r.xz[i][1] - r.xz[i - 1][1]));
    const breaks = [0];
    for (let k = 1; k < r.ids.length - 1; k++) if (junctionNodes.has(r.ids[k])) breaks.push(k);
    breaks.push(r.ids.length - 1);
    for (let b = 0; b < breaks.length - 1; b++) {
      const k0 = breaks[b], k1 = breaks[b + 1];
      if (k1 <= k0) continue;
      const tStart = junctionNodes.has(r.ids[k0]) ? trim.get(tkey(r.id, k0, 1)) ?? 0 : 0;
      const tEnd = junctionNodes.has(r.ids[k1]) ? trim.get(tkey(r.id, k1, -1)) ?? 0 : 0;
      const s0 = cum[k0] + tStart, s1 = cum[k1] - tEnd;
      if (s1 - s0 < 0.3) continue;
      const pts: [number, number, number][] = [];
      const at = (s: number): [number, number, number] => {
        let i = k0;
        while (i < k1 - 1 && cum[i + 1] < s) i++;
        const seg = cum[i + 1] - cum[i] || 1e-9;
        const t = Math.max(0, Math.min(1, (s - cum[i]) / seg));
        const ha = heights.get(r.ids[i]) ?? 0, hb = heights.get(r.ids[i + 1]) ?? 0;
        return [r.xz[i][0] + (r.xz[i + 1][0] - r.xz[i][0]) * t, ha + (hb - ha) * t, r.xz[i][1] + (r.xz[i + 1][1] - r.xz[i][1]) * t];
      };
      pts.push(at(s0));
      for (let k = k0 + 1; k < k1; k++) if (cum[k] > s0 && cum[k] < s1) pts.push([r.xz[k][0], heights.get(r.ids[k]) ?? 0, r.xz[k][1]]);
      pts.push(at(s1));
      const elevated = pts.some((p) => p[1] > 1.5);
      pieces.push({ way: r, pts, d0: s0, elevated });
    }
  }
  return { pieces, junctions };
}

/** Length from node index `at` along `dir` up to the next shared node (next junction) or the way end. */
function remainingLength(r: RoadWay, at: number, dir: 1 | -1, shared: (node: number) => boolean) {
  let len = 0;
  for (let i = at; i + dir >= 0 && i + dir < r.xz.length; i += dir) {
    len += Math.hypot(r.xz[i + dir][0] - r.xz[i][0], r.xz[i + dir][1] - r.xz[i][1]);
    if (shared(r.ids[i + dir])) break;
  }
  return len;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
