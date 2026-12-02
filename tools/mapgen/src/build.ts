// OSM → game tiles.  Usage (repo root): node tools/mapgen/src/build.ts
// Input:  map-src/raw/<region>.osm.json (tools/mapgen/fetch.mjs) + map-src/curation/<region>.json
// Output: apps/game/public/maps/<region>/{manifest.json, tiles/<i>_<j>.json} + map-src/<region>.report.json
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { LocalProjection } from '../../../packages/map/src/project.ts';
import {
  TILE_FORMAT, type Area, type Building, type LineFeature, type PointFeature, type RegionManifest, type RegionOverview, type Road, type TileData,
} from '../../../packages/map/src/types.ts';
import {
  areaKind, areaPriority, buildingHeight, buildingKind, isLink, laneWidth, lineKind, onewayOf, parseNum, pointKind, roadKind,
  sidewalks, tagSummary,
} from './classify.ts';
import { type Curation, loadCuration } from './curation.ts';
import { SegmentGrid, buildNetwork, closestOnSegment, solveHeights, type RoadWay } from './network.ts';
import {
  type OsmData, type OsmElement, type Tags, assembleRings, centroid, indexOsm, isClosed, pointInRing, r1, ringXZ, signedArea, wayCoords,
} from './osm.ts';
import { filletCorners, fitWidths } from './fit.ts';
import { infill } from './infill.ts';
import { clipRing, ringTiles, splitPolyline, tileId, tileOf } from './tiles.ts';

const REGION = process.env.REGION ?? 'dhaka-core';
const TILE = 500;
const ROOT = new URL('../../../', import.meta.url);
const path = (p: string) => new URL(p, ROOT);
const REGIONS = JSON.parse(readFileSync(path('tools/mapgen/regions.json'), 'utf8')) as Record<string, { nameBn: string; origin: { lat: number; lon: number } }>;
const ORIGIN = REGIONS[REGION].origin;

const t0 = Date.now();
const raw = JSON.parse(readFileSync(path(`map-src/raw/${REGION}.osm.json`), 'utf8')) as { elements: OsmElement[]; osm3s?: { timestamp_osm_base?: string } };
const proj = new LocalProjection(ORIGIN);
const d = indexOsm(raw.elements, proj);
const cur: Curation = loadCuration(path(`map-src/curation/${REGION}.json`), proj);
console.log(`loaded ${d.nodes.size} nodes, ${d.ways.size} ways, ${d.relations.size} relations`);

const report = { roads: 0, roadPieces: 0, junctions: 0, buildings: 0, buildingParts: 0, areas: 0, lines: 0, points: 0, skipped: {} as Record<string, number>, unclassified: {} as Record<string, number> };
const skip = (why: string) => { report.skipped[why] = (report.skipped[why] ?? 0) + 1; };
const unclassified = (t: Tags) => { const s = tagSummary(t) || '(untagged)'; report.unclassified[s] = (report.unclassified[s] ?? 0) + 1; };

const tiles = new Map<string, TileData>();
const tile = (i: number, j: number) => {
  const id = tileId(i, j);
  let t = tiles.get(id);
  if (!t) tiles.set(id, (t = { format: TILE_FORMAT, id, i, j, roads: [], junctions: [], buildings: [], areas: [], lines: [], points: [] }));
  return t;
};
const flat2 = (r: [number, number][]) => r.flatMap(([x, z]) => [r1(x), r1(z)]);
const names = (t: Tags) => ({ name: t.name ?? t['name:en'], nameBn: t['name:bn'] ?? (/[ঀ-৿]/.test(t.name ?? '') ? t.name : undefined) });

// Ways used as relation members of multipolygons are handled with their relation.
const usedInMultipolygon = new Set<number>();
for (const rel of d.relations.values()) {
  if (rel.tags?.type === 'multipolygon' || rel.tags?.type === 'building') for (const m of rel.members) if (m.type === 'way') usedInMultipolygon.add(m.ref);
}

// ---------------- roads ----------------
const roads: RoadWay[] = [];
const roadWayIds = new Set<number>();
for (const w of d.ways.values()) {
  const t = w.tags ?? {};
  const kind = roadKind(t);
  if (!kind) continue;
  const ov = cur.ways[w.id] ?? {};
  if (ov.hide) { skip('curation:hidden road'); continue; }
  const { ids, xz } = wayCoords(d, w);
  if (xz.length < 2) { skip('road: missing nodes'); continue; }
  const ow = onewayOf(t);
  if (ow === -1) { ids.reverse(); xz.reverse(); }
  const oneway = ow !== 0;
  const bridge = !!t.bridge && t.bridge !== 'no';
  const layer = parseNum(t.layer) ?? 0;
  const lw = laneWidth(kind, t, oneway);
  const sw = sidewalks(kind, t, oneway, bridge || layer >= 1);
  // service=driveway/parking_aisle/alley…: a minor surface, not a street.
  const MINOR_W: Record<string, number> = { driveway: 3.0, parking_aisle: 4.2, alley: 3.2, 'drive-through': 3.2, emergency_access: 3.2 };
  const minor = kind === 'service' && t.service !== undefined && MINOR_W[t.service] !== undefined;
  if (minor) { if (!t.width) lw.width = MINOR_W[t.service!]; lw.lanes = 1; sw.walkL = sw.walkR = 0; }
  roads.push({
    id: w.id, kind, tags: t, ids, xz, oneway,
    lanes: ov.lanes ?? lw.lanes, width: ov.width ?? lw.width,
    walkL: ov.walkL ?? sw.walkL, walkR: ov.walkR ?? sw.walkR,
    link: isLink(t), bridge: ov.elevated ?? bridge, tunnel: !!t.tunnel && t.tunnel !== 'no', layer,
    ...names(t), surface: t.surface, minor: minor || undefined,
  });
  roadWayIds.add(w.id);
}
report.roads = roads.length;
// Fit lane widths to the space buildings actually leave (needs footprints before the network is built).
{
  const rings: [number, number][][] = [];
  for (const w of d.ways.values()) {
    const t = w.tags ?? {};
    if (!t.building || t.building === 'no' || !isClosed(w) || (parseNum(t['min_height']) ?? 0) > 3 || t['building'] === 'roof') continue;
    const r = ringXZ(d, w.nodes);
    if (r.length >= 3) rings.push(r);
  }
  const locked = new Set(Object.entries(cur.ways).filter(([, o]) => o.width !== undefined || o.walkL !== undefined || o.walkR !== undefined).map(([id]) => Number(id)));
  const fs = fitWidths(roads, rings, locked);
  (report as Record<string, unknown>).widthFit = fs;
  console.log(`width fit: open ${fs.open}, fits ${fs.fits}, shifted ${fs.shifted} (avg ${(fs.shiftSum / Math.max(1, fs.shifted)).toFixed(1)} m); ${fs.narrowed}/${fs.checked} roads narrowed (avg ${(fs.widthBefore / Math.max(1, fs.narrowed)).toFixed(1)} → ${(fs.widthAfter / Math.max(1, fs.narrowed)).toFixed(1)} m), ${fs.walksDropped} lost footpaths`);
}
const signalNodes = new Set<number>();
for (const n of d.nodes.values()) if (n.tags?.highway === 'traffic_signals' || n.tags?.crossing === 'traffic_signals') signalNodes.add(n.id);
const heights = solveHeights(roads);
const net = buildNetwork(roads, heights, signalNodes);
for (const p of net.pieces) {
  const w0 = p.way;
  const smooth = /footway|path|cycleway|steps/.test(w0.kind) ? p.pts : filletCorners(p.pts, w0.width);
  for (const part of splitPolyline(smooth, TILE, p.d0)) {
    const w = p.way;
    const road: Road = {
      id: w.id, kind: w.kind, pts: part.pts.flatMap(([x, y, z]) => [r1(x), r1(y), r1(z)]), d0: r1(part.d0),
      width: w.width, lanes: w.lanes, oneway: w.oneway, walkL: w.walkL, walkR: w.walkR,
      elevated: p.elevated, tunnel: w.tunnel, link: w.link,
    };
    if (w.name) road.name = w.name;
    if (w.nameBn) road.nameBn = w.nameBn;
    if (w.surface) road.surface = w.surface;
    if (w.minor) road.minor = true;
    tile(part.i, part.j).roads.push(road);
    report.roadPieces++;
  }
}
for (const j of net.junctions) {
  const [i, k] = tileOf(j.x, j.z, TILE);
  tile(i, k).junctions.push(j);
  report.junctions++;
}

// Road segment index for snapping points / spawns.
const roadGrid = new SegmentGrid<RoadWay>(50);
for (const r of roads) for (let i = 1; i < r.xz.length; i++) roadGrid.add(r.xz[i - 1], r.xz[i], r);
function nearestRoad(p: [number, number], radius: number, motorOnly = false) {
  let best: { q: [number, number]; dist: number; a: [number, number]; b: [number, number]; road: RoadWay } | null = null;
  for (const s of roadGrid.query(p[0], p[1], radius)) {
    if (motorOnly && /footway|path|cycleway|steps|pedestrian/.test(s.item.kind)) continue;
    const c = closestOnSegment(p, s.a, s.b);
    if (c.dist <= radius && (!best || c.dist < best.dist)) best = { q: c.q, dist: c.dist, a: s.a, b: s.b, road: s.item };
  }
  return best;
}

// ---------------- buildings ----------------
interface PendingBuilding { b: Building; ring: [number, number][]; part: boolean }
const pending: PendingBuilding[] = [];
function addBuilding(id: number, t: Tags, outerIds: number[], holesIds: number[][], part: boolean) {
  let ring = ringXZ(d, outerIds);
  if (ring.length < 3) { skip('building: degenerate'); return; }
  const area = Math.abs(signedArea(ring));
  if (area < 4) { skip('building: tiny (<4 m²)'); return; }
  if (signedArea(ring) < 0) ring = ring.reverse();
  const kind = buildingKind(t);
  const ov = cur.buildings[id] ?? {};
  if (ov.hide) { skip('curation:hidden building'); return; }
  const hgt = buildingHeight(id, t, kind, area);
  const holes = holesIds.map((h) => { let r = ringXZ(d, h); if (signedArea(r) > 0) r = r.reverse(); return r; }).filter((r) => r.length >= 3);
  const b: Building = {
    id, kind, outer: flat2(ring), height: r1(ov.height ?? hgt.height), minHeight: r1(hgt.minHeight), levels: ov.levels ?? hgt.levels,
    ...names(t),
  };
  if (!b.name) delete b.name;
  if (!b.nameBn) delete b.nameBn;
  if (holes.length) b.holes = holes.map(flat2);
  const colour = ov.colour ?? t['building:colour'] ?? t.colour;
  if (colour) b.colour = colour;
  if (t['roof:shape']) b.roof = t['roof:shape'];
  pending.push({ b, ring, part });
}
for (const w of d.ways.values()) {
  const t = w.tags ?? {};
  const isPart = !!t['building:part'] && t['building:part'] !== 'no';
  if ((!t.building || t.building === 'no') && !isPart) continue;
  if (!isClosed(w)) { skip('building: open way'); continue; }
  addBuilding(w.id, t, w.nodes, [], isPart);
}
for (const rel of d.relations.values()) {
  const t = rel.tags ?? {};
  if (!(t.building || t['building:part']) || t.type !== 'multipolygon') continue;
  const outers = assembleRings(d, rel.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => m.ref));
  const inners = assembleRings(d, rel.members.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => m.ref));
  outers.forEach((o, k) => addBuilding(rel.id * 100 + k, t, o, k === 0 ? inners : [], !!t['building:part']));
}
// Outlines that contain building:parts are replaced by their parts (OSM 3D convention).
const partCentroids = pending.filter((p) => p.part).map((p) => centroid(p.ring));
for (const p of pending) {
  if (p.part) { report.buildingParts++; continue; }
  if (partCentroids.length && partCentroids.some((c) => pointInRing(c, p.ring))) { skip('building: outline replaced by parts'); p.b.height = -1; }
}
// Small footprints that a street centreline runs through are mis-traced (OSM imagery offset): a gully does not
// pass through a house. Drop them (< 400 m²); bigger ones may genuinely bridge a road, so they stay.
const ROADISH = /footway|path|cycleway|steps|pedestrian/;
function crossedByRoad(ring: [number, number][]): boolean {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, rad = Math.hypot(x1 - x0, z1 - z0) / 2 + 1;
  for (const s of roadGrid.query(cx, cz, rad)) {
    const r = s.item;
    if (ROADISH.test(r.kind) || r.bridge || r.layer >= 1 || r.tunnel || r.tags.covered === 'yes') continue;
    const L = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    let inside = 0;
    for (let t = 0; t <= L; t += 1) {
      const k = L ? t / L : 0;
      if (pointInRing([s.a[0] + (s.b[0] - s.a[0]) * k, s.a[1] + (s.b[1] - s.a[1]) * k], ring) && ++inside >= 3) return true;
    }
  }
  return false;
}
for (const p of pending) {
  if (p.b.height < 0) continue;
  if (!p.part && p.b.minHeight <= 3 && Math.abs(signedArea(p.ring)) < 400 && !cur.buildings[p.b.id] && crossedByRoad(p.ring)) { skip('building: street runs through it (mis-traced)'); continue; }
  const [cx, cz] = centroid(p.ring);
  const [i, j] = tileOf(cx, cz, TILE);
  tile(i, j).buildings.push(p.b);
  report.buildings++;
}

// ---------------- areas ----------------
function addArea(id: number, t: Tags, outer: number[], holes: number[][]) {
  const kind = areaKind(t);
  if (!kind) return false;
  let ring = ringXZ(d, outer);
  if (ring.length < 3) { skip('area: degenerate'); return true; }
  if (signedArea(ring) < 0) ring = ring.reverse();
  const area = Math.abs(signedArea(ring));
  const holeRings = holes.map((h) => ringXZ(d, h)).filter((r) => r.length >= 3);
  const order = areaPriority(kind) * 1e9 - Math.min(area, 1e9 - 1); // background (big, low priority) first
  for (const [i, j] of ringTiles(ring, TILE)) {
    const x0 = i * TILE, z0 = j * TILE;
    const clipped = clipRing(ring, x0, z0, x0 + TILE, z0 + TILE);
    if (clipped.length < 3 || Math.abs(signedArea(clipped)) < 1) continue;
    const a: Area = { id, kind, outer: flat2(clipped), order: Math.round(order), ...names(t) };
    if (!a.name) delete a.name;
    if (!a.nameBn) delete a.nameBn;
    const hs = holeRings.map((h) => clipRing(h, x0, z0, x0 + TILE, z0 + TILE)).filter((h) => h.length >= 3);
    if (hs.length) a.holes = hs.map(flat2);
    tile(i, j).areas.push(a);
  }
  report.areas++;
  return true;
}

// ---------------- lines ----------------
function addLine(w: { id: number; nodes: number[]; tags?: Tags }) {
  const t = w.tags ?? {};
  const lk = lineKind(t);
  if (!lk) return false;
  const { ids, xz } = wayCoords(d, w as never);
  if (xz.length < 2) { skip('line: missing nodes'); return true; }
  const railY = lk.kind === 'rail' ? ids.map((id) => railHeights.get(id) ?? 0) : null;
  const pts3: [number, number, number][] = xz.map(([x, z], k) => [x, railY ? railY[k] : 0, z]);
  const twin = lk.kind === 'rail' ? railTwin.get(w.id) : undefined;
  const metro = t.railway === 'subway' || /মেট্রো|metro/i.test(`${t.name ?? ''} ${t['name:en'] ?? ''}`);
  for (const part of splitPolyline(pts3, TILE)) {
    const f: LineFeature = { id: w.id, kind: lk.kind, pts: part.pts.flatMap(([x, yy, z]) => [r1(x), r1(yy), r1(z)]) };
    if (twin) f.twin = twin;
    if (metro) f.metro = true;
    if (lk.height) f.height = lk.height;
    if (lk.width) f.width = lk.width;
    const nm = t['name:bn'] ?? t.name;
    if (nm) f.name = nm;
    tile(part.i, part.j).lines.push(f);
  }
  report.lines++;
  return true;
}

// ---------------- rail viaduct heights + twin tracks ----------------
// Elevated rail (Dhaka Metro MRT-6 ≈ 13 m; higher OSM layers climb over other structures) with ≤3 % grades.
const railHeights = new Map<number, number>();
const railTwin = new Map<number, 1 | -1>();
{
  const rails = [...d.ways.values()].filter((w) => /^(rail|subway|light_rail|monorail)$/.test(w.tags?.railway ?? ''));
  const edges: [number, number, number][] = [];
  const elevatedRails: { w: typeof rails[number]; xz: [number, number][] }[] = [];
  for (const w of rails) {
    const t = w.tags ?? {};
    const elevated = (t.bridge && t.bridge !== 'no') || (parseNum(t.layer) ?? 0) >= 1;
    const { ids, xz } = wayCoords(d, w);
    const layer = parseNum(t.layer) ?? 0;
    const target = elevated ? 13 + Math.max(0, layer - 3) * 2.5 : 0;
    for (const id of ids) railHeights.set(id, Math.max(railHeights.get(id) ?? 0, target));
    for (const id of ids) if (!elevated) railHeights.set(id, 0);
    for (let k = 1; k < ids.length; k++) edges.push([ids[k - 1], ids[k], Math.hypot(xz[k][0] - xz[k - 1][0], xz[k][1] - xz[k - 1][1])]);
    if (elevated) elevatedRails.push({ w, xz });
  }
  for (let iter = 0; iter < 200; iter++) {
    let changed = false;
    for (const [a, b, len] of edges) {
      const ha = railHeights.get(a)!, hb = railHeights.get(b)!;
      if (ha > hb + 0.03 * len) { railHeights.set(a, hb + 0.03 * len); changed = true; }
      if (hb > ha + 0.03 * len) { railHeights.set(b, ha + 0.03 * len); changed = true; }
    }
    if (!changed) break;
  }
  // Twin tracks: another elevated track 2–7 m to the side at mid-way.
  for (const { w, xz } of elevatedRails) {
    const m = Math.floor(xz.length / 2);
    const a = xz[Math.max(0, m - 1)], b = xz[Math.min(xz.length - 1, m)];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const left: [number, number] = [dz / l, -dx / l];
    let best: { d: number; side: 1 | -1 } | null = null;
    for (const o of elevatedRails) {
      if (o.w === w) continue;
      for (let k = 1; k < o.xz.length; k++) {
        const c = closestOnSegment(mid, o.xz[k - 1], o.xz[k]);
        if (c.dist < 7 && c.dist > 1.5 && (!best || c.dist < best.d)) {
          const side = (c.q[0] - mid[0]) * left[0] + (c.q[1] - mid[1]) * left[1] > 0 ? 1 : -1;
          best = { d: c.dist, side };
        }
      }
    }
    if (best) railTwin.set(w.id, best.side);
  }
}

for (const w of d.ways.values()) {
  const t = w.tags;
  if (!t || Object.keys(t).length === 0) continue; // geometry-only way (relation member)
  if (roadWayIds.has(w.id) && !(t.area === 'yes')) continue;
  if ((t.building && t.building !== 'no') || t['building:part']) continue;
  if (usedInMultipolygon.has(w.id) && Object.keys(t).every((k) => /^(source|note|created_by|fixme)/.test(k))) continue;
  if (isClosed(w) && t.area !== 'no' && addArea(w.id, t, w.nodes, [])) continue;
  if (addLine(w)) continue;
  if (roadWayIds.has(w.id)) continue;
  unclassified(t);
}
for (const rel of d.relations.values()) {
  const t = rel.tags ?? {};
  if (t.building || t['building:part']) continue;
  if (t.type === 'multipolygon' || t.type === 'boundary' && t.boundary !== 'administrative') {
    const outers = assembleRings(d, rel.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => m.ref));
    const inners = assembleRings(d, rel.members.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => m.ref));
    let any = false;
    outers.forEach((o, k) => { if (addArea(rel.id * 100 + k, t, o, k === 0 ? inners : [])) any = true; });
    if (!any) unclassified(t);
  } else if (t.type === 'route' || t.type === 'route_master' || t.type === 'public_transport' || t.type === 'stop_area' || t.type === 'boundary' || t.type === 'restriction' || t.type === 'site' || t.type === 'associatedStreet' || t.type === 'street') {
    skip(`relation:${t.type} (logical, no own geometry)`);
  } else unclassified(t);
}

// ---------------- points ----------------
for (const n of d.nodes.values()) {
  const t = n.tags;
  if (!t || Object.keys(t).every((k) => /^(source|note|created_by|fixme|ele)$/.test(k))) continue;
  const kind = pointKind(t);
  if (!kind) continue;
  if (kind === 'crossing' && !t.crossing && !t.highway) continue;
  const p = d.pos.get(n.id)!;
  const near = nearestRoad(p, kind === 'bump' ? 12 : 40, kind === 'bus_stop' || kind === 'bump');
  if (kind === 'bump' && !near) { skip('bump: not on a road'); continue; }
  let yaw = near ? Math.atan2(near.q[0] - p[0], -(near.q[1] - p[1])) : 0;
  let pos = p;
  if (kind === 'bump' && near) {
    // Lies across the road: snap to the centreline, yaw = road direction.
    yaw = Math.atan2(near.b[0] - near.a[0], -(near.b[1] - near.a[1]));
    pos = near.q;
  }
  const f: PointFeature = { id: n.id, kind, x: r1(pos[0]), z: r1(pos[1]), yaw: Math.round(yaw * 100) / 100, ...names(t) };
  if (kind === 'bump' && near) f.width = near.road.width;
  if (!f.name) delete f.name;
  if (!f.nameBn) delete f.nameBn;
  if (kind === 'other' || kind === 'landmark' || kind === 'shop') { const s = tagSummary(t); if (s) f.tag = s; }
  if (kind === 'other') unclassified(t);
  const [i, j] = tileOf(p[0], p[1], TILE);
  tile(i, j).points.push(f);
  report.points++;
}
for (const pp of cur.props) {
  const [i, j] = tileOf(pp.x, pp.z, TILE);
  tile(i, j).points.push(pp);
}

// ---------------- spawns ----------------
const spawns = cur.spawns.map((s) => {
  // Snap to the left lane of a big road near the point, travelling in the requested direction.
  const near = bestSpawnRoad([s.x, s.z], s.heading);
  if (!near) return { id: s.id, nameBn: s.nameBn, x: r1(s.x), z: r1(s.z), heading: s.heading };
  let dx = near.b[0] - near.a[0], dz = near.b[1] - near.a[1];
  const l = Math.hypot(dx, dz) || 1;
  dx /= l; dz /= l;
  const want: [number, number] = [-Math.sin(s.heading), -Math.cos(s.heading)];
  if (!near.road.oneway && dx * want[0] + dz * want[1] < 0) { dx = -dx; dz = -dz; }
  const left: [number, number] = [dz, -dx];
  const off = Math.max(0, near.road.width / 2 - 1.8);
  return { id: s.id, nameBn: s.nameBn, x: r1(near.q[0] + left[0] * off), z: r1(near.q[1] + left[1] * off), heading: Math.round(Math.atan2(-dx, -dz) * 1000) / 1000 };
});

// ---------------- keep tiles near the region ----------------
// Ways touching the box are kept whole, so long roads reach far outside; tiles more than 400 m outside the
// region box would only hold isolated fragments, so they are dropped (the region next door will own them).
{
  const bb = JSON.parse(readFileSync(path('tools/mapgen/regions.json'), 'utf8'))[REGION].bbox as { south: number; west: number; north: number; east: number };
  const [ax, az] = proj.toLocal(bb.north, bb.west), [bx, bz] = proj.toLocal(bb.south, bb.east);
  const M = 400;
  let dropped = 0;
  for (const [id, t] of tiles) {
    const x0 = t.i * TILE, z0 = t.j * TILE;
    if (x0 + TILE < ax - M || x0 > bx + M || z0 + TILE < az - M || z0 > bz + M) { tiles.delete(id); dropped++; }
  }
  if (dropped) skip(`tiles: ${dropped} far outside the region (fragments of long ways)`);
}

function bestSpawnRoad(p: [number, number], heading: number) {
  const want: [number, number] = [-Math.sin(heading), -Math.cos(heading)];
  let best: (NonNullable<ReturnType<typeof nearestRoad>> & { score: number }) | null = null;
  for (const s of roadGrid.query(p[0], p[1], 80)) {
    const r = s.item;
    if (/footway|path|cycleway|steps|pedestrian|service|track/.test(r.kind) || r.bridge || r.width < 6) continue;
    const c = closestOnSegment(p, s.a, s.b);
    if (c.dist > 80) continue;
    const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], l = Math.hypot(dx, dz) || 1;
    const align = (dx * want[0] + dz * want[1]) / l;
    const rank = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].indexOf(r.kind);
    let score = c.dist + (rank < 0 ? 40 : rank * 6) - Math.min(r.width, 16);
    if (r.oneway && align < 0) score += 200;
    score += (1 - Math.abs(align)) * 25;
    if (!best || score < best.score) best = { q: c.q, dist: c.dist, a: s.a, b: s.b, road: r, score };
  }
  return best ?? nearestRoad(p, 60, true);
}

// ---------------- infill (Phase C) ----------------
if (process.env.NO_INFILL !== '1') {
  const bb = REGIONS[REGION] as unknown as { bbox: { south: number; west: number; north: number; east: number } };
  const [bx0, bz1] = proj.toLocal(bb.bbox.south, bb.bbox.west), [bx1, bz0] = proj.toLocal(bb.bbox.north, bb.bbox.east);
  const st = infill(tiles, { x0: bx0, z0: bz0, x1: bx1, z1: bz1 }, TILE, (ring, kind, id) => {
    if (signedArea(ring) < 0) ring = ring.reverse();
    for (const [i, j] of ringTiles(ring, TILE)) {
      const x0 = i * TILE, z0 = j * TILE;
      const c = clipRing(ring, x0, z0, x0 + TILE, z0 + TILE);
      if (c.length < 3 || Math.abs(signedArea(c)) < 1 || !tiles.has(tileId(i, j))) continue;
      tile(i, j).areas.push({ id, kind, outer: flat2(c), order: Math.round(areaPriority(kind) * 1e9 - 1e6) });
    }
  });
  (report as Record<string, unknown>).infill = st;
  console.log(`infill: ${st.buildings} buildings, ${st.trees} trees, ${st.deckStrips} under-deck strips; free ground ${st.freeBefore} → ${st.freeAfter} ha`);
}

// ---------------- write ----------------
const outDir = path(`apps/game/public/maps/${REGION}/`);
if (existsSync(outDir)) rmSync(outDir, { recursive: true });
mkdirSync(new URL('tiles/', outDir), { recursive: true });
let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
const tileInfo: RegionManifest['tiles'] = {};
let total = 0;
for (const t of tiles.values()) {
  t.areas.sort((a, b) => a.order - b.order);
  const json = JSON.stringify(t);
  writeFileSync(new URL(`tiles/${t.id}.json`, outDir), json);
  total += json.length;
  tileInfo[t.id] = { i: t.i, j: t.j, bytes: json.length, sha256: createHash('sha256').update(json).digest('hex'), roads: t.roads.length, buildings: t.buildings.length };
  minX = Math.min(minX, t.i * TILE); minZ = Math.min(minZ, t.j * TILE); maxX = Math.max(maxX, (t.i + 1) * TILE); maxZ = Math.max(maxZ, (t.j + 1) * TILE);
}
const manifest: RegionManifest = {
  format: TILE_FORMAT,
  region: REGION,
  nameBn: cur.nameBn ?? REGIONS[REGION].nameBn,
  version: (raw.osm3s?.timestamp_osm_base ?? new Date().toISOString()).slice(0, 10).replace(/-/g, '.') + '-' + createHash('sha256').update(Object.values(tileInfo).map((t) => t.sha256).join()).digest('hex').slice(0, 8),
  generatedAt: new Date().toISOString(),
  origin: ORIGIN,
  tileSize: TILE,
  bounds: [minX, minZ, maxX, maxZ],
  tiles: tileInfo,
  spawns,
  credits: ['মানচিত্রের তথ্য © OpenStreetMap contributors (ODbL)'],
};
writeFileSync(new URL('manifest.json', outDir), JSON.stringify(manifest, null, 1));
// ---------------- overview (full-screen map) ----------------
const OVERVIEW_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'pedestrian']);
const overview: RegionOverview = { format: TILE_FORMAT, bounds: manifest.bounds, roads: [], areas: [], labels: [] };
for (const r of roads) {
  if (!OVERVIEW_ROADS.has(r.kind)) continue;
  const simple = simplify(r.xz, r.kind === 'residential' || r.kind === 'living_street' ? 4 : 2);
  const item: RegionOverview['roads'][number] = { kind: r.kind, w: r.width, pts: flat2(simple) };
  const nm = r.nameBn ?? r.name;
  if (nm && /motorway|trunk|primary|secondary|tertiary/.test(r.kind)) item.name = nm;
  overview.roads.push(item);
}
for (const t of tiles.values()) for (const a of t.areas) {
  if ((a.kind === 'park' || a.kind === 'water' || a.kind === 'pitch') && Math.abs(signedArea(pairs(a.outer))) > 1500) {
    overview.areas.push({ kind: a.kind, pts: flat2(simplify(pairs(a.outer), 3)) });
    if (a.nameBn ?? a.name) {
      const [cx, cz] = centroid(pairs(a.outer));
      overview.labels.push({ kind: 'area', nameBn: (a.nameBn ?? a.name)!, x: r1(cx), z: r1(cz) });
    }
  }
}
const seenLabel = new Set<string>();
for (const t of tiles.values()) for (const p of t.points) {
  const nm = p.nameBn ?? p.name;
  if (!nm) continue;
  const kind = p.kind === 'bus_stop' ? 'stop' : p.kind === 'place' ? 'area' : p.kind === 'landmark' || p.kind === 'monument' || p.kind === 'mosque' || p.kind === 'hospital' ? 'landmark' : null;
  if (!kind) continue;
  const key = `${kind}:${nm}:${Math.round(p.x / 80)}:${Math.round(p.z / 80)}`;
  if (seenLabel.has(key)) continue;
  seenLabel.add(key);
  overview.labels.push({ kind, nameBn: nm, x: p.x, z: p.z });
}
for (const s of spawns) overview.labels.push({ kind: 'spawn', nameBn: s.nameBn, x: s.x, z: s.z });
const ovJson = JSON.stringify(overview);
writeFileSync(new URL('overview.json', outDir), ovJson);
console.log(`overview: ${overview.roads.length} roads, ${overview.areas.length} areas, ${overview.labels.length} labels, ${(ovJson.length / 1e6).toFixed(2)} MB`);

const topUnclassified = Object.fromEntries(Object.entries(report.unclassified).sort((a, b) => b[1] - a[1]).slice(0, 80));
writeFileSync(path(`map-src/${REGION}.report.json`), JSON.stringify({ ...report, unclassified: topUnclassified, unclassifiedTotal: Object.values(report.unclassified).reduce((a, b) => a + b, 0) }, null, 1));
console.log(`tiles: ${tiles.size}, ${(total / 1e6).toFixed(1)} MB  roads ${report.roads} → ${report.roadPieces} pieces, junctions ${report.junctions}, buildings ${report.buildings} (parts ${report.buildingParts}), areas ${report.areas}, lines ${report.lines}, points ${report.points}`);
console.log(`spawns: ${spawns.map((s) => `${s.id}@${s.x},${s.z}`).join(' ')}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
/** Douglas–Peucker simplification (tolerance in metres). */
function simplify(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1, bestD = tol;
    for (let i = a + 1; i < b; i++) {
      const d = closestOnSegment(pts[i], pts[a], pts[b]).dist;
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function pairs(f: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < f.length; i += 2) out.push([f[i], f[i + 1]]);
  return out;
}

export type { OsmData };
