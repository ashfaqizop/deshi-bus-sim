import type { RegionOverview } from '@deshi/map';
import { ROAD_STYLE } from './Minimap';
import { headingText } from './compass';
import { bnNum } from './bn';

const AREA_FILL: Record<string, string> = { park: '#2f5a2a', pitch: '#3a6b33', water: '#24506a' };
const WIDTH_ORDER: Record<string, number> = { motorway: 9, trunk: 8, primary: 7, secondary: 6, tertiary: 5, unclassified: 3, residential: 3, living_street: 2, pedestrian: 2 };

/**
 * Full-screen north-up map (N key): whole region, road names, landmarks, bus stops, start points,
 * the bus with its heading and the trail driven. Wheel = zoom, drag = pan, "বাসে ফিরুন" = follow bus.
 */
export class BigMap {
  private el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private info: HTMLElement;
  private ov: RegionOverview | null = null;
  private cx = 0;
  private cz = 0;
  private zoom = 0.45; // px per metre
  private follow = true;
  private dragging = false;
  private bus = { x: 0, z: 0, yaw: 0 };
  private trail: number[] = [];
  private dirty = true;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'bigmap hidden';
    this.el.innerHTML = `
      <canvas></canvas>
      <div class="bigmap-bar panel">
        <b>মানচিত্র</b><span class="sep">•</span><span id="bm-info"></span>
        <button type="button" data-act="follow">🚌 বাসে ফিরুন</button>
        <button type="button" data-act="close">✕ বন্ধ (N)</button>
      </div>
      <div class="bigmap-legend panel">
        <span><i class="lg-bus"></i>আপনার বাস</span><span><i class="lg-trail"></i>চলার পথ</span>
        <span><i class="lg-stop"></i>বাস স্টপ</span><span><i class="lg-spawn"></i>শুরুর জায়গা</span>
        <span class="hint">মাউস চাকা = জুম, টেনে সরান</span>
      </div>`;
    document.body.appendChild(this.el);
    this.canvas = this.el.querySelector('canvas')!;
    this.ctx = this.canvas.getContext('2d')!;
    this.info = this.el.querySelector('#bm-info')!;
    this.el.querySelector('[data-act="follow"]')!.addEventListener('click', () => { this.follow = true; this.zoom = 0.45; this.dirty = true; });
    this.el.querySelector('[data-act="close"]')!.addEventListener('click', () => this.close());
    this.canvas.addEventListener('pointerdown', (e) => { this.dragging = true; this.canvas.setPointerCapture(e.pointerId); });
    this.canvas.addEventListener('pointerup', (e) => { this.dragging = false; this.canvas.releasePointerCapture(e.pointerId); });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.follow = false;
      this.cx -= e.movementX / this.zoom;
      this.cz -= e.movementY / this.zoom;
      this.dirty = true;
    });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = this.canvas.getBoundingClientRect();
      const mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
      const before = { x: this.cx + mx / this.zoom, z: this.cz + my / this.zoom };
      this.zoom = Math.min(4, Math.max(0.06, this.zoom * (e.deltaY > 0 ? 0.85 : 1.18)));
      if (!this.follow) { this.cx = before.x - mx / this.zoom; this.cz = before.z - my / this.zoom; }
      this.dirty = true;
    }, { passive: false });
    window.addEventListener('resize', () => { this.dirty = true; });
  }

  get isOpen() { return !this.el.classList.contains('hidden'); }

  async open(load: () => Promise<RegionOverview | null>) {
    this.el.classList.remove('hidden');
    this.follow = true;
    this.dirty = true;
    this.ov = await load();
    this.dirty = true;
  }
  close() { this.el.classList.add('hidden'); }
  async toggle(load: () => Promise<RegionOverview | null>) { if (this.isOpen) this.close(); else await this.open(load); }
  /** Forget cached data (world changed). */
  reset() { this.ov = null; this.trail = []; }

  update(x: number, z: number, yaw: number, trail: number[]) {
    if (!this.isOpen) return;
    const moved = Math.hypot(x - this.bus.x, z - this.bus.z) > 0.5 || Math.abs(yaw - this.bus.yaw) > 0.01;
    this.bus = { x, z, yaw };
    this.trail = trail;
    if (moved) this.dirty = true;
    if (this.follow) { this.cx = x; this.cz = z; }
    if (this.dirty) this.draw();
  }

  private draw() {
    this.dirty = false;
    const dpr = Math.min(window.devicePixelRatio, 2);
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
    }
    const c = this.ctx, k = this.zoom;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#1b211e';
    c.fillRect(0, 0, W, H);
    const toS = (x: number, z: number): [number, number] => [W / 2 + (x - this.cx) * k, H / 2 + (z - this.cz) * k];
    const ov = this.ov;
    if (!ov) {
      c.fillStyle = '#fff';
      c.font = '600 18px "Noto Sans Bengali", sans-serif';
      c.textAlign = 'center';
      c.fillText('মানচিত্র লোড হচ্ছে…', W / 2, H / 2);
      return;
    }
    // Region boundary.
    const [bx0, bz0, bx1, bz1] = ov.bounds;
    const [sx0, sy0] = toS(bx0, bz0), [sx1, sy1] = toS(bx1, bz1);
    c.fillStyle = '#232b27';
    c.fillRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
    // Areas.
    for (const a of ov.areas) {
      c.fillStyle = AREA_FILL[a.kind] ?? '#333';
      c.beginPath();
      for (let i = 0; i < a.pts.length; i += 2) { const [x, y] = toS(a.pts[i], a.pts[i + 1]); if (i === 0) c.moveTo(x, y); else c.lineTo(x, y); }
      c.closePath();
      c.fill();
    }
    // Roads (minor first).
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const roads = [...ov.roads].sort((a, b) => (WIDTH_ORDER[a.kind] ?? 1) - (WIDTH_ORDER[b.kind] ?? 1));
    for (const r of roads) {
      const [col, alpha] = ROAD_STYLE[r.kind] ?? ['#bbb', 0.6];
      if (k < 0.15 && (WIDTH_ORDER[r.kind] ?? 0) < 4) continue;
      c.strokeStyle = col;
      c.globalAlpha = alpha;
      c.lineWidth = Math.max(1, r.w * k);
      c.beginPath();
      for (let i = 0; i < r.pts.length; i += 2) { const [x, y] = toS(r.pts[i], r.pts[i + 1]); if (i === 0) c.moveTo(x, y); else c.lineTo(x, y); }
      c.stroke();
    }
    c.globalAlpha = 1;
    // Trail.
    if (this.trail.length >= 4) {
      c.strokeStyle = 'rgba(255,46,99,0.85)';
      c.lineWidth = 3;
      c.setLineDash([6, 4]);
      c.beginPath();
      for (let i = 0; i < this.trail.length; i += 2) { const [x, y] = toS(this.trail[i], this.trail[i + 1]); if (i === 0) c.moveTo(x, y); else c.lineTo(x, y); }
      c.stroke();
      c.setLineDash([]);
    }
    // Road name labels along major roads (one per name per ~250 px).
    if (k > 0.2) {
      const placed: [number, number, string][] = [];
      c.font = `700 ${Math.round(11 + Math.min(4, k * 3))}px "Noto Sans Bengali", sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (const r of ov.roads) {
        if (!r.name || r.pts.length < 4) continue;
        const mid = Math.floor(r.pts.length / 4) * 2;
        const [x, y] = toS(r.pts[mid], r.pts[mid + 1]);
        if (x < 0 || y < 0 || x > W || y > H) continue;
        if (placed.some(([px, py, n]) => (n === r.name && Math.hypot(px - x, py - y) < 260) || Math.hypot(px - x, py - y) < 70)) continue;
        placed.push([x, y, r.name]);
        const [ax, ay] = toS(r.pts[mid - 2] ?? r.pts[mid], r.pts[mid - 1] ?? r.pts[mid + 1]);
        const [bx, by] = toS(r.pts[mid + 2] ?? r.pts[mid], r.pts[mid + 3] ?? r.pts[mid + 1]);
        let ang = Math.atan2(by - ay, bx - ax);
        if (ang > Math.PI / 2) ang -= Math.PI;
        if (ang < -Math.PI / 2) ang += Math.PI;
        c.save();
        c.translate(x, y);
        c.rotate(ang);
        c.lineWidth = 4;
        c.strokeStyle = 'rgba(20,24,22,0.9)';
        c.strokeText(r.name, 0, 0);
        c.fillStyle = '#ffe9a3';
        c.fillText(r.name, 0, 0);
        c.restore();
      }
    }
    // Labels.
    for (const l of ov.labels) {
      const [x, y] = toS(l.x, l.z);
      if (x < -50 || y < -50 || x > W + 50 || y > H + 50) continue;
      if (l.kind === 'stop') {
        c.fillStyle = '#08d9d6';
        c.beginPath(); c.arc(x, y, k > 0.6 ? 5 : 3.5, 0, Math.PI * 2); c.fill();
        if (k > 0.9) label(c, l.nameBn, x + 8, y, '#bff7f6', 'left', 12);
      } else if (l.kind === 'spawn') {
        c.fillStyle = '#ffd23f';
        c.beginPath(); c.moveTo(x, y); c.lineTo(x - 7, y - 14); c.lineTo(x + 7, y - 14); c.closePath(); c.fill();
        c.beginPath(); c.arc(x, y - 16, 7, 0, Math.PI * 2); c.fill();
        label(c, l.nameBn, x, y - 30, '#ffd23f', 'center', 15);
      } else if (l.kind === 'area') {
        if (k > 0.25) label(c, l.nameBn, x, y, '#a8e6a1', 'center', 13);
      } else if (k > 0.55) {
        c.fillStyle = '#fff';
        c.beginPath(); c.arc(x, y, 2.5, 0, Math.PI * 2); c.fill();
        label(c, l.nameBn, x + 6, y, '#f1f1f1', 'left', 11);
      }
    }
    // Bus with heading arrow.
    const [bx, by] = toS(this.bus.x, this.bus.z);
    const fx = -Math.sin(this.bus.yaw), fz = -Math.cos(this.bus.yaw);
    const rx = -fz, rz = fx;
    const P = (f: number, r: number): [number, number] => [bx + fx * f + rx * r, by + fz * f + rz * r];
    c.fillStyle = 'rgba(255,46,99,0.25)';
    c.beginPath(); c.arc(bx, by, 22, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ff2e63';
    c.strokeStyle = '#fff';
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(...P(16, 0)); c.lineTo(...P(-10, 10)); c.lineTo(...P(-4, 0)); c.lineTo(...P(-10, -10)); c.closePath();
    c.fill(); c.stroke();
    // Compass rose + scale bar.
    c.save();
    c.translate(W - 60, 90);
    c.fillStyle = 'rgba(0,0,0,0.55)';
    c.beginPath(); c.arc(0, 0, 30, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ffd23f';
    c.beginPath(); c.moveTo(0, -24); c.lineTo(7, 0); c.lineTo(-7, 0); c.closePath(); c.fill();
    c.fillStyle = '#ddd';
    c.beginPath(); c.moveTo(0, 24); c.lineTo(7, 0); c.lineTo(-7, 0); c.closePath(); c.fill();
    label(c, 'উ', 0, -38, '#ffd23f', 'center', 14);
    c.restore();
    const metres = [50, 100, 200, 500, 1000, 2000].find((m) => m * k > 80) ?? 2000;
    c.fillStyle = '#fff';
    c.fillRect(24, H - 40, metres * k, 3);
    label(c, metres >= 1000 ? `${bnNum(metres / 1000)} কিমি` : `${bnNum(metres)} মি`, 24, H - 52, '#fff', 'left', 12);
    this.info.textContent = headingText(this.bus.yaw);
  }
}

function label(c: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign, size: number) {
  c.font = `700 ${size}px "Noto Sans Bengali", sans-serif`;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.lineWidth = 4;
  c.strokeStyle = 'rgba(15,18,16,0.9)';
  c.strokeText(text, x, y);
  c.fillStyle = color;
  c.fillText(text, x, y);
}
