// On-disk tile format produced by tools/mapgen and consumed by the game.
// All coordinates are local metres (see project.ts), rounded to 0.1 m. Polylines/polygons are flat arrays.

export const TILE_FORMAT = 1;

export interface RegionManifest {
  format: number;
  region: string;
  nameBn: string;
  version: string;
  generatedAt: string;
  origin: { lat: number; lon: number };
  tileSize: number;
  /** Local-metre bounds [minX, minZ, maxX, maxZ]. */
  bounds: [number, number, number, number];
  tiles: Record<string, TileInfo>;
  spawns: Spawn[];
  credits: string[];
}

export interface TileInfo { i: number; j: number; bytes: number; sha256: string; roads: number; buildings: number }

export interface Spawn { id: string; nameBn: string; x: number; z: number; heading: number }

export interface TileData {
  format: number;
  id: string;
  i: number;
  j: number;
  roads: Road[];
  junctions: Junction[];
  buildings: Building[];
  areas: Area[];
  lines: LineFeature[];
  points: PointFeature[];
}

export type RoadKind =
  | 'motorway' | 'trunk' | 'primary' | 'secondary' | 'tertiary' | 'unclassified' | 'residential'
  | 'living_street' | 'service' | 'track' | 'pedestrian' | 'footway' | 'path' | 'cycleway' | 'steps' | 'other';

export interface Road {
  id: number; // OSM way id
  kind: RoadKind;
  /** x,y,z triples (y = deck height, 0 at ground). */
  pts: number[];
  /** Distance along the original way at the first point (keeps lane-dash phase continuous across tiles). */
  d0: number;
  width: number;
  lanes: number;
  oneway: boolean;
  /** Raised footpaths on the left/right side (metres wide, 0 = none). */
  walkL: number;
  walkR: number;
  elevated: boolean;
  tunnel: boolean;
  /** Is this piece a link/ramp (e.g. primary_link). */
  link: boolean;
  name?: string;
  nameBn?: string;
  surface?: string;
}

export interface Junction {
  id: number; // OSM node id
  x: number;
  y: number;
  z: number;
  /** Polygon outline (x,z pairs) covering the crossing area. */
  poly: number[];
  signals: boolean;
  kind: RoadKind; // most important road meeting here
}

export type BuildingKind =
  | 'generic' | 'residential' | 'commercial' | 'office' | 'retail' | 'industrial' | 'religious' | 'education'
  | 'hospital' | 'government' | 'hut' | 'garage' | 'roof' | 'construction' | 'station';

export interface Building {
  id: number;
  kind: BuildingKind;
  /** Outer ring (x,z pairs, counter-clockwise seen from above). */
  outer: number[];
  holes?: number[][];
  height: number;
  minHeight: number;
  levels: number;
  name?: string;
  nameBn?: string;
  colour?: string;
  roof?: string;
}

export type AreaKind =
  | 'park' | 'grass' | 'water' | 'wood' | 'scrub' | 'sand' | 'pitch' | 'playground' | 'parking' | 'plaza'
  | 'residential' | 'commercial' | 'industrial' | 'institutional' | 'cemetery' | 'construction' | 'railway' | 'farmland' | 'other';

export interface Area {
  id: number;
  kind: AreaKind;
  outer: number[];
  holes?: number[][];
  name?: string;
  nameBn?: string;
  /** Draw order: larger/background areas first. */
  order: number;
}

export type LineKind = 'rail' | 'tram' | 'canal' | 'river' | 'stream' | 'drain' | 'wall' | 'fence' | 'hedge' | 'power' | 'kerb' | 'tree_row' | 'other';

export interface LineFeature {
  id: number; kind: LineKind; pts: number[]; height?: number; width?: number; name?: string;
  /** Elevated twin-track viaducts: the other track runs on this side (1 = left, −1 = right of travel). */
  twin?: 1 | -1;
  /** Metro line (draw OCS masts, metro styling). */
  metro?: boolean;
}

export type PointKind =
  | 'bus_stop' | 'traffic_signals' | 'crossing' | 'street_lamp' | 'tree' | 'power_pole' | 'power_tower'
  | 'mosque' | 'temple' | 'church' | 'shop' | 'food' | 'bank' | 'fuel' | 'hospital' | 'school' | 'police'
  | 'toilet' | 'atm' | 'pharmacy' | 'monument' | 'landmark' | 'bump' | 'barrier' | 'level_crossing' | 'place' | 'entrance' | 'rail_feature' | 'other';

export interface PointFeature {
  id: number;
  kind: PointKind;
  x: number;
  z: number;
  /** Facing (radians, 0 = north/−z, clockwise) — toward the nearest road where relevant. */
  yaw: number;
  name?: string;
  nameBn?: string;
  /** Raw OSM tag summary for anything we do not render yet (kept so nothing is lost). */
  tag?: string;
  /** Road width across which the feature spans (speed bumps). For bumps, yaw = road direction. */
  width?: number;
}

/** Whole-region overview for the full-screen map (simplified, small). */
export interface RegionOverview {
  format: number;
  bounds: [number, number, number, number];
  /** Simplified road centrelines: kind, width, flat x,z pairs. */
  roads: { kind: RoadKind; w: number; name?: string; pts: number[] }[];
  areas: { kind: 'park' | 'water' | 'pitch'; pts: number[] }[];
  labels: { kind: 'stop' | 'landmark' | 'spawn' | 'area'; nameBn: string; x: number; z: number }[];
}
