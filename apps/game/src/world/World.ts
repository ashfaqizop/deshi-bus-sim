import type { RegionOverview, TileData } from '@deshi/map';
// Common interface for drivable worlds (the proving ground and streamed real-map regions).
export interface Pose { x: number; y: number; z: number; yaw: number }
export interface SpawnOption { id: string; nameBn: string }
export interface RoadInfo { name?: string; nameBn?: string; kind: string }
export interface MinimapRoad { kind: string; width: number; pts: number[] }
export interface MinimapPoint { kind: 'stop'; x: number; z: number; nameBn?: string }

export interface GameWorld {
  readonly id: string;
  readonly nameBn: string;
  readonly spawns: SpawnOption[];
  /** Fog distances suited to the world's view distance. */
  readonly fog: [number, number];
  spawn(id?: string): Pose;
  /** Ensure everything around (x, z) is loaded and has collision before the bus is placed there. */
  prepare(x: number, z: number, onProgress?: (f: number) => void): Promise<void>;
  /** Per-frame: streaming, dynamic props. */
  update(dt: number, x: number, y: number, z: number): void;
  /** Nearest drivable lane pose for "put the bus back on the road". */
  roadPose(x: number, y: number, z: number): Pose | null;
  roadAt(x: number, y: number, z: number): RoadInfo | null;
  minimapRoads(x: number, z: number, radius: number): MinimapRoad[];
  minimapPoints(x: number, z: number, radius: number): MinimapPoint[];
  /** Raw data of currently loaded map tiles (3D minimap). Worlds without tiles omit it. */
  minimapTiles?(): TileData[];
  /** Whole-region map data for the full-screen map. */
  overview(): Promise<RegionOverview | null>;
  dispose(): void;
}
