import { describe, expect, it } from 'vitest';
import { LocalProjection } from '../../../packages/map/src/project.ts';
import { laneWidth, onewayOf, pointKind, sidewalks } from '../src/classify.ts';
import { solveHeights, buildNetwork, type RoadWay } from '../src/network.ts';
import { clipRing, splitPolyline } from '../src/tiles.ts';

const proj = new LocalProjection({ lat: 23.7385, lon: 90.3958 });

describe('projection', () => {
  it('round-trips with sub-centimetre error and matches known distances', () => {
    const [x, z] = proj.toLocal(23.7576, 90.3898); // Farmgate
    const back = proj.toGeo(x, z);
    expect(Math.abs(back.lat - 23.7576)).toBeLessThan(1e-9);
    expect(Math.abs(back.lon - 90.3898)).toBeLessThan(1e-9);
    // Farmgate is ~2.2 km north (−z) and ~0.6 km west (−x) of Shahbag.
    expect(z).toBeLessThan(-2000);
    expect(z).toBeGreaterThan(-2300);
    expect(x).toBeLessThan(-500);
    expect(x).toBeGreaterThan(-700);
  });
});

describe('classification', () => {
  it('derives sensible lane counts, widths and sidewalks', () => {
    expect(laneWidth('primary', {}, false).width).toBeGreaterThan(12);
    expect(laneWidth('residential', {}, false).width).toBe(6);
    expect(laneWidth('primary', { lanes: '6' }, false).lanes).toBe(6);
    expect(laneWidth('primary', { width: '20 m' }, false).width).toBe(20);
    expect(onewayOf({ oneway: '-1' })).toBe(-1);
    expect(onewayOf({ junction: 'roundabout' })).toBe(1);
    const dual = sidewalks('primary', {}, true, false);
    expect(dual.walkL).toBeGreaterThan(dual.walkR); // kerbside on the left in Bangladesh
    expect(pointKind({ amenity: 'place_of_worship', religion: 'muslim' })).toBe('mosque');
    expect(pointKind({ highway: 'bus_stop' })).toBe('bus_stop');
  });
});

describe('tiles', () => {
  it('splits polylines exactly at tile borders', () => {
    const parts = splitPolyline([[-10, 0, 10], [1010, 0, 10]], 500);
    expect(parts.map((p) => `${p.i}_${p.j}`)).toEqual(['-1_0', '0_0', '1_0', '2_0']);
    expect(parts[1].pts[0][0]).toBeCloseTo(0);
    expect(parts[1].pts[1][0]).toBeCloseTo(500);
    expect(parts[2].d0).toBeCloseTo(510);
  });
  it('clips polygons to a tile', () => {
    const r = clipRing([[-100, -100], [100, -100], [100, 100], [-100, 100]], 0, 0, 500, 500);
    const xs = r.map((p) => p[0]), zs = r.map((p) => p[1]);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(100);
    expect(Math.min(...zs)).toBe(0);
  });
});

const road = (id: number, kind: RoadWay['kind'], ids: number[], xz: [number, number][], extra: Partial<RoadWay> = {}): RoadWay => ({
  id, kind, tags: {}, ids, xz, oneway: false, lanes: 2, width: 7, walkL: 0, walkR: 0, link: false, bridge: false, tunnel: false, layer: 0, ...extra,
});

describe('network', () => {
  it('ramps a flyover up from ground with limited slope', () => {
    const ground = road(1, 'primary', [10, 11], [[0, 0], [0, -400]]);
    const cross = road(2, 'primary', [20, 21], [[-50, -200], [50, -200]]);
    // Flyover: from (−300,−200) over the cross road to (300,−200) — starts on ground node 30.
    const fly = road(3, 'primary', [30, 31, 32, 33], [[-300, -210], [-100, -210], [100, -210], [300, -210]], { bridge: true, layer: 1 });
    const start = road(4, 'primary', [40, 30], [[-400, -210], [-300, -210]]);
    const end = road(5, 'primary', [33, 50], [[300, -210], [400, -210]]);
    const h = solveHeights([ground, cross, fly, start, end]);
    expect(h.get(30)).toBe(0);
    expect(h.get(33)).toBe(0);
    expect(h.get(31)!).toBeGreaterThan(6); // crosses a road → full flyover height
    expect(h.get(31)!).toBeLessThanOrEqual(200 * 0.055 + 1e-6);
  });
  it('builds a junction surface and trims the roads that meet there', () => {
    const a = road(1, 'primary', [1, 2, 3], [[-100, 0], [0, 0], [100, 0]], { width: 14 });
    const b = road(2, 'secondary', [2, 4], [[0, 0], [0, -100]], { width: 7 });
    const res = buildNetwork([a, b], new Map(), new Set([2]));
    expect(res.junctions).toHaveLength(1);
    expect(res.junctions[0].signals).toBe(true);
    expect(res.pieces).toHaveLength(3); // main road split in two + side road
    const side = res.pieces.find((p) => p.way.id === 2)!;
    expect(side.pts[0][2]).toBeLessThan(-6); // trimmed back past the main road's half width
  });
});
