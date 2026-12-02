// Raw OSM JSON loading, indexing and geometry assembly (ways → coordinate lists, multipolygons → rings).
import type { LocalProjection } from '../../../packages/map/src/project.ts';

export type Tags = Record<string, string>;
export interface OsmNode { type: 'node'; id: number; lat: number; lon: number; tags?: Tags }
export interface OsmWay { type: 'way'; id: number; nodes: number[]; tags?: Tags }
export interface OsmMember { type: 'node' | 'way' | 'relation'; ref: number; role: string }
export interface OsmRelation { type: 'relation'; id: number; members: OsmMember[]; tags?: Tags }
export type OsmElement = OsmNode | OsmWay | OsmRelation;

export interface OsmData {
  nodes: Map<number, OsmNode>;
  ways: Map<number, OsmWay>;
  relations: Map<number, OsmRelation>;
  /** Projected node positions [x, z]. */
  pos: Map<number, [number, number]>;
}

export function indexOsm(elements: OsmElement[], proj: LocalProjection): OsmData {
  const nodes = new Map<number, OsmNode>();
  const ways = new Map<number, OsmWay>();
  const relations = new Map<number, OsmRelation>();
  for (const e of elements) {
    if (e.type === 'node') nodes.set(e.id, e);
    else if (e.type === 'way') ways.set(e.id, e);
    else relations.set(e.id, e);
  }
  const pos = new Map<number, [number, number]>();
  for (const n of nodes.values()) pos.set(n.id, proj.toLocal(n.lat, n.lon));
  return { nodes, ways, relations, pos };
}

/** Way node coordinates (skips nodes missing from the extract). */
export function wayCoords(d: OsmData, w: OsmWay): { ids: number[]; xz: [number, number][] } {
  const ids: number[] = [];
  const xz: [number, number][] = [];
  for (const id of w.nodes) {
    const p = d.pos.get(id);
    if (p) { ids.push(id); xz.push(p); }
  }
  return { ids, xz };
}

export const isClosed = (w: OsmWay) => w.nodes.length > 3 && w.nodes[0] === w.nodes[w.nodes.length - 1];

/** Join member ways of a multipolygon role into closed rings (node-id chains). */
export function assembleRings(d: OsmData, wayIds: number[]): number[][] {
  const pending = wayIds.map((id) => d.ways.get(id)?.nodes.slice()).filter((n): n is number[] => !!n && n.length >= 2);
  const rings: number[][] = [];
  while (pending.length) {
    let ring = pending.shift()!;
    let guard = 0;
    while (ring[0] !== ring[ring.length - 1] && guard++ < 10000) {
      const end = ring[ring.length - 1];
      const k = pending.findIndex((p) => p[0] === end || p[p.length - 1] === end);
      if (k < 0) break;
      const next = pending.splice(k, 1)[0];
      ring = ring.concat(next[0] === end ? next.slice(1) : next.slice().reverse().slice(1));
    }
    if (ring.length >= 4 && ring[0] === ring[ring.length - 1]) rings.push(ring);
  }
  return rings;
}

export function ringXZ(d: OsmData, ids: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const id of ids) { const p = d.pos.get(id); if (p) out.push(p); }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) out.pop();
  }
  return out;
}

/** Signed area in the x/z plane (positive = counter-clockwise seen from above, i.e. with −z up on screen). */
export function signedArea(r: [number, number][]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return -a / 2;
}

export function centroid(r: [number, number][]): [number, number] {
  let x = 0, z = 0;
  for (const p of r) { x += p[0]; z += p[1]; }
  return [x / r.length, z / r.length];
}

export function pointInRing(p: [number, number], r: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Stable pseudo-random 0..1 from an OSM id (for deterministic heights/colours). */
export function hash01(id: number, salt = 0): number {
  let h = (id ^ (salt * 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const r1 = (v: number) => Math.round(v * 10) / 10;
