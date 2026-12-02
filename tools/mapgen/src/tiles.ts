// Cutting geometry into square tiles (500 m). Polylines are split exactly at tile borders so pieces in
// neighbouring tiles meet seamlessly; polygons are clipped to the tile rectangle.

export const tileOf = (x: number, z: number, size: number): [number, number] => [Math.floor(x / size), Math.floor(z / size)];
export const tileId = (i: number, j: number) => `${i}_${j}`;

export interface PolyPiece { i: number; j: number; pts: [number, number, number][]; d0: number }

/** Split a 3D polyline (x, y, z) at tile borders. d0 = distance along the source line at its first point. */
export function splitPolyline(pts: [number, number, number][], size: number, d0 = 0): PolyPiece[] {
  const out: PolyPiece[] = [];
  let cur: PolyPiece | null = null;
  let dist = d0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const segLen = Math.hypot(dx, dz);
    // Parameters where the segment crosses a vertical (x) or horizontal (z) tile border.
    const ts = [0, 1];
    for (const [p0, d] of [[a[0], dx], [a[2], dz]] as const) {
      if (Math.abs(d) < 1e-9) continue;
      const lo = Math.min(p0, p0 + d), hi = Math.max(p0, p0 + d);
      for (let g = Math.ceil(lo / size) * size; g < hi; g += size) {
        const t = (g - p0) / d;
        if (t > 1e-9 && t < 1 - 1e-9) ts.push(t);
      }
    }
    ts.sort((u, v) => u - v);
    for (let s = 1; s < ts.length; s++) {
      const t0 = ts[s - 1], t1 = ts[s];
      if (t1 - t0 < 1e-9) continue;
      const lerp = (t: number): [number, number, number] => [a[0] + dx * t, a[1] + (b[1] - a[1]) * t, a[2] + dz * t];
      const p0 = lerp(t0), p1 = lerp(t1);
      const [i, j] = tileOf((p0[0] + p1[0]) / 2, (p0[2] + p1[2]) / 2, size);
      if (!cur || cur.i !== i || cur.j !== j) {
        cur = { i, j, pts: [p0], d0: dist + segLen * t0 };
        out.push(cur);
      }
      cur.pts.push(p1);
    }
    dist += segLen;
  }
  return out.filter((p) => p.pts.length >= 2);
}

/** Sutherland–Hodgman clip of a ring ([x, z] list) to an axis-aligned rectangle. */
export function clipRing(ring: [number, number][], x0: number, z0: number, x1: number, z1: number): [number, number][] {
  type P = [number, number];
  const edges: [(p: P) => boolean, (a: P, b: P) => P][] = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= z0, (a, b) => [a[0] + ((b[0] - a[0]) * (z0 - a[1])) / (b[1] - a[1]), z0]],
    [(p) => p[1] <= z1, (a, b) => [a[0] + ((b[0] - a[0]) * (z1 - a[1])) / (b[1] - a[1]), z1]],
  ];
  let out: P[] = ring;
  for (const [inside, cut] of edges) {
    const input = out;
    out = [];
    for (let k = 0; k < input.length; k++) {
      const cur = input[k], prev = input[(k + input.length - 1) % input.length];
      if (inside(cur)) {
        if (!inside(prev)) out.push(cut(prev, cur));
        out.push(cur);
      } else if (inside(prev)) out.push(cut(prev, cur));
    }
    if (!out.length) break;
  }
  return out;
}

/** Tiles touched by a ring's bounding box. */
export function ringTiles(ring: [number, number][], size: number): [number, number][] {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const out: [number, number][] = [];
  for (let i = Math.floor(minX / size); i <= Math.floor(maxX / size); i++)
    for (let j = Math.floor(minZ / size); j <= Math.floor(maxZ / size); j++) out.push([i, j]);
  return out;
}
