import * as THREE from 'three';

export type V3 = [number, number, number];

/** Collects triangles with UVs for one material, then turns them into a BufferGeometry. */
export class Batch {
  pos: number[] = [];
  uv: number[] = [];
  col: number[] | null = null;

  get empty() { return this.pos.length === 0; }

  tri(a: V3, b: V3, c: V3, ua: [number, number], ub: [number, number], uc: [number, number]) {
    this.pos.push(...a, ...b, ...c);
    this.uv.push(...ua, ...ub, ...uc);
  }

  /** Quad a-b-c-d (counter-clockwise when seen from the front). */
  quad(a: V3, b: V3, c: V3, d: V3, ua: [number, number], ub: [number, number], uc: [number, number], ud: [number, number]) {
    this.tri(a, b, c, ua, ub, uc);
    this.tri(a, c, d, ua, uc, ud);
  }

  toGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.col) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** Triangles for a static trimesh collider. */
export class ColliderSink {
  verts: number[] = [];
  idx: number[] = [];
  tri(a: V3, b: V3, c: V3) {
    const n = this.verts.length / 3;
    this.verts.push(...a, ...b, ...c);
    this.idx.push(n, n + 1, n + 2);
  }
  quad(a: V3, b: V3, c: V3, d: V3) { this.tri(a, b, c); this.tri(a, c, d); }
  get empty() { return this.idx.length === 0; }
}

/** Triangulate a flat polygon (x,z pairs) with holes; returns triangles facing up (+y). */
export function triangulate(outer: number[], holes: number[][] | undefined): [number, number][][] {
  const toV = (f: number[]) => { const out: THREE.Vector2[] = []; for (let i = 0; i < f.length; i += 2) out.push(new THREE.Vector2(f[i], f[i + 1])); return out; };
  const contour = toV(outer);
  const hs = (holes ?? []).map(toV).filter((h) => h.length >= 3);
  if (contour.length < 3) return [];
  let faces: number[][];
  try { faces = THREE.ShapeUtils.triangulateShape(contour, hs); } catch { return []; }
  const all = [...contour, ...hs.flat()];
  const tris: [number, number][][] = [];
  for (const f of faces) {
    const a = all[f[0]], b = all[f[1]], c = all[f[2]];
    if (!a || !b || !c) continue;
    // Upward normal needs (b−a)×(c−a) to have positive y: in x/z that is (bz−az)(cx−ax) − (bx−ax)(cz−az) > 0.
    const ny = (b.y - a.y) * (c.x - a.x) - (b.x - a.x) * (c.y - a.y);
    tris.push(ny >= 0 ? [[a.x, a.y], [b.x, b.y], [c.x, c.y]] : [[a.x, a.y], [c.x, c.y], [b.x, b.y]]);
  }
  return tris;
}

/** Offset frame along a polyline: per point, the left normal (scaled for mitred joints). */
export function polylineFrames(pts: V3[]): { n: [number, number]; miter: number; along: number }[] {
  const out: { n: [number, number]; miter: number; along: number }[] = [];
  let along = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
    if (i > 0) along += Math.hypot(p[0] - prev[0], p[2] - prev[2]);
    const leftOf = (a: V3, b: V3): [number, number] => {
      const dx = b[0] - a[0], dz = b[2] - a[2];
      const l = Math.hypot(dx, dz) || 1;
      return [dz / l, -dx / l]; // left of travel direction (Bangladesh kerbside)
    };
    let n: [number, number];
    let miter = 1;
    if (i === 0) n = leftOf(p, next);
    else if (i === pts.length - 1) n = leftOf(prev, p);
    else {
      const n1 = leftOf(prev, p), n2 = leftOf(p, next);
      const sx = n1[0] + n2[0], sz = n1[1] + n2[1];
      const l = Math.hypot(sx, sz);
      if (l < 1e-6) n = n1;
      else {
        n = [sx / l, sz / l];
        miter = Math.min(2, 1 / Math.max(0.5, n[0] * n1[0] + n[1] * n1[1]));
      }
    }
    out.push({ n, miter, along });
  }
  return out;
}

export function pairs3(flat: number[]): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < flat.length; i += 3) out.push([flat[i], flat[i + 1], flat[i + 2]]);
  return out;
}

export function hash01(n: number, salt = 0) {
  let h = (n ^ (salt * 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
