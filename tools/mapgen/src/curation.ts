// Hand curation layer applied on top of OSM at build time (map-src/curation/<region>.json).
// Lets us fix lanes/widths/heights, hide wrong features, add props and define spawn points without
// touching OpenStreetMap data. Positions are given in lat/lon so they survive projection changes.
import { existsSync, readFileSync } from 'node:fs';
import type { LocalProjection } from '../../../packages/map/src/project.ts';
import type { PointFeature, PointKind } from '../../../packages/map/src/types.ts';

export interface WayOverride { hide?: boolean; lanes?: number; width?: number; walkL?: number; walkR?: number; elevated?: boolean }
export interface BuildingOverride { hide?: boolean; height?: number; levels?: number; colour?: string }

interface RawCuration {
  nameBn?: string;
  spawns?: { id: string; nameBn: string; lat: number; lon: number; heading: number }[];
  ways?: Record<string, WayOverride>;
  buildings?: Record<string, BuildingOverride>;
  props?: { kind: PointKind; lat: number; lon: number; yaw?: number; name?: string; nameBn?: string }[];
}

export interface Curation {
  nameBn?: string;
  /** heading = bus yaw (radians; 0 = north, positive = turning left/counter-clockwise). */
  spawns: { id: string; nameBn: string; x: number; z: number; heading: number }[];
  ways: Record<number, WayOverride>;
  buildings: Record<number, BuildingOverride>;
  props: PointFeature[];
}

export function loadCuration(url: URL, proj: LocalProjection): Curation {
  const raw: RawCuration = existsSync(url) ? JSON.parse(readFileSync(url, 'utf8')) : {};
  return {
    nameBn: raw.nameBn,
    spawns: (raw.spawns ?? []).map((s) => {
      const [x, z] = proj.toLocal(s.lat, s.lon);
      // Compass degrees (0 = north, 90 = east) → bus yaw.
      return { id: s.id, nameBn: s.nameBn, x, z, heading: (-s.heading * Math.PI) / 180 };
    }),
    ways: Object.fromEntries(Object.entries(raw.ways ?? {}).map(([k, v]) => [Number(k), v])),
    buildings: Object.fromEntries(Object.entries(raw.buildings ?? {}).map(([k, v]) => [Number(k), v])),
    props: (raw.props ?? []).map((p, i) => {
      const [x, z] = proj.toLocal(p.lat, p.lon);
      const f: PointFeature = { id: -(i + 1), kind: p.kind, x, z, yaw: ((p.yaw ?? 0) * Math.PI) / 180 };
      if (p.name) f.name = p.name;
      if (p.nameBn) f.nameBn = p.nameBn;
      return f;
    }),
  };
}
