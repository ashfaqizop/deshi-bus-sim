import type { MinimapPoint, MinimapRoad } from '../world/World';
import { bnNum } from './bn';
import { headingText } from './compass';

export const ROAD_STYLE: Record<string, [string, number]> = {
  motorway: ['#ffb347', 1.0], trunk: ['#ffd23f', 1.0], primary: ['#ffe9a3', 1.0], secondary: ['#fff4cf', 0.95], tertiary: ['#f4f1e8', 0.9],
  residential: ['#c9c4b8', 0.75], unclassified: ['#c9c4b8', 0.75], living_street: ['#b8b2a6', 0.7], service: ['#a9a397', 0.6],
  pedestrian: ['#a39c8e', 0.6], footway: ['#8f877a', 0.35], path: ['#8f877a', 0.3], steps: ['#8f877a', 0.3], cycleway: ['#8f877a', 0.3], track: ['#9b8c6e', 0.5],
};
const ROAD_ORDER = (k: string) => ROAD_STYLE[k]?.[1] ?? 0.5;

/**
 * Heading-up minimap: roads around the bus, bus stops, the trail driven so far, a compass ring that
 * turns with the bus, and the heading in Bangla. Zooms out with speed.
 */
export class Minimap {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private headEl: HTMLDivElement;
  private size = 200;
  private scale = 0.36; // px per metre (smoothed)

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'minimap-box';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'minimap';
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.canvas.width = this.canvas.height = this.size * dpr;
    this.canvas.style.width = this.canvas.style.height = `${this.size}px`;
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.scale(dpr, dpr);
    this.headEl = document.createElement('div');
    this.headEl.className = 'heading';
    this.el.append(this.canvas, this.headEl);
    parent.appendChild(this.el);
  }

  /** Radius in metres needed to fill the map at the most zoomed-out level. */
  get radius() { return this.size / 2 / 0.22; }

  draw(roads: MinimapRoad[], points: MinimapPoint[], trail: number[], x: number, z: number, yaw: number, speedKmh: number) {
    const target = speedKmh > 45 ? 0.22 : speedKmh > 20 ? 0.29 : 0.36;
    this.scale += (target - this.scale) * 0.08;
    const c = this.ctx, s = this.size, h = s / 2, k = this.scale;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw); // forward
    const rx = Math.cos(yaw), rz = -Math.sin(yaw); // right
    const toS = (px: number, pz: number): [number, number] => {
      const dx = px - x, dz = pz - z;
      return [h + (dx * rx + dz * rz) * k, h - (dx * fx + dz * fz) * k];
    };
    c.clearRect(0, 0, s, s);
    c.save();
    c.beginPath();
    c.arc(h, h, h - 3, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = 'rgba(26, 32, 29, 0.9)';
    c.fillRect(0, 0, s, s);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const r of [...roads].sort((a, b) => ROAD_ORDER(a.kind) - ROAD_ORDER(b.kind))) {
      const [col, alpha] = ROAD_STYLE[r.kind] ?? ['#bbb', 0.5];
      c.strokeStyle = col;
      c.globalAlpha = alpha;
      c.lineWidth = Math.max(1.2, r.width * k);
      c.beginPath();
      for (let i = 0; i < r.pts.length; i += 3) {
        const [sx, sy] = toS(r.pts[i], r.pts[i + 2]);
        if (i === 0) c.moveTo(sx, sy); else c.lineTo(sx, sy);
      }
      c.stroke();
    }
    c.globalAlpha = 1;
    // Trail driven so far.
    if (trail.length >= 4) {
      c.strokeStyle = 'rgba(255, 46, 99, 0.75)';
      c.lineWidth = 2.5;
      c.setLineDash([4, 3]);
      c.beginPath();
      for (let i = 0; i < trail.length; i += 2) {
        const [sx, sy] = toS(trail[i], trail[i + 1]);
        if (i === 0) c.moveTo(sx, sy); else c.lineTo(sx, sy);
      }
      c.stroke();
      c.setLineDash([]);
    }
    // Bus stops.
    for (const p of points) {
      const [sx, sy] = toS(p.x, p.z);
      if (Math.hypot(sx - h, sy - h) > h) continue;
      c.fillStyle = '#08d9d6';
      c.strokeStyle = '#063';
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(sx, sy, 4, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    }
    // Bus arrow (always pointing up = direction of travel).
    c.fillStyle = '#ff2e63';
    c.strokeStyle = '#fff';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(h, h - 10); c.lineTo(h + 7, h + 8); c.lineTo(h, h + 4); c.lineTo(h - 7, h + 8); c.closePath();
    c.fill(); c.stroke();
    c.restore();

    // Compass ring: N / E / S / W letters orbit as the bus turns.
    c.strokeStyle = 'rgba(255,255,255,0.3)';
    c.lineWidth = 3;
    c.beginPath();
    c.arc(h, h, h - 3, 0, Math.PI * 2);
    c.stroke();
    const marks: [string, number, number, string][] = [['উ', 0, -1, '#ffd23f'], ['পূ', 1, 0, '#fff'], ['দ', 0, 1, '#fff'], ['প', -1, 0, '#fff']];
    c.font = '800 13px "Noto Sans Bengali", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const [label, wx, wz, col] of marks) {
      const sx = h + (wx * rx + wz * rz) * (h - 13), sy = h - (wx * fx + wz * fz) * (h - 13);
      c.fillStyle = 'rgba(0,0,0,0.65)';
      c.beginPath();
      c.arc(sx, sy, 9, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = col;
      c.fillText(label, sx, sy + 1);
    }
    // Scale bar.
    const metres = this.scale > 0.3 ? 100 : 200;
    c.fillStyle = 'rgba(255,255,255,0.7)';
    c.fillRect(h - (metres * k) / 2, s - 26, metres * k, 2);
    c.font = '600 10px "Noto Sans Bengali", sans-serif';
    c.fillText(`${bnNum(metres)} মি`, h, s - 34);
    this.headEl.textContent = headingText(yaw);
  }
}
