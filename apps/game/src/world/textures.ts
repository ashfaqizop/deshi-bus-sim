import * as THREE from 'three';
import { rng } from '../render/Livery';

function canvasTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void, repeat = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function noise(ctx: CanvasRenderingContext2D, w: number, h: number, n: number, colors: () => string, size: [number, number], seed: number) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors();
    const s = size[0] + r() * (size[1] - size[0]);
    ctx.fillRect(r() * w, r() * h, s, s);
  }
}

/** Dusty field: dry grass and bare earth. */
export function groundTexture() {
  const r = rng(11);
  return canvasTex(512, 512, (ctx) => {
    ctx.fillStyle = '#7a7449';
    ctx.fillRect(0, 0, 512, 512);
    noise(ctx, 512, 512, 9000, () => `rgba(${90 + r() * 70},${85 + r() * 55},${45 + r() * 30},0.5)`, [1, 4], 12);
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(${130 + r() * 30},${110 + r() * 20},${75 + r() * 20},0.35)`;
      ctx.beginPath();
      ctx.ellipse(r() * 512, r() * 512, 10 + r() * 50, 6 + r() * 30, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** Two-lane asphalt with Bangladeshi-style markings. u = across road, v = along. */
export function roadTexture() {
  const r = rng(21);
  return canvasTex(256, 512, (ctx) => {
    ctx.fillStyle = '#4a4a4c';
    ctx.fillRect(0, 0, 256, 512);
    noise(ctx, 256, 512, 7000, () => { const g = 55 + r() * 45; return `rgba(${g},${g},${g + 3},0.55)`; }, [1, 3], 22);
    // Tyre-polished wheel paths.
    ctx.fillStyle = 'rgba(30,30,32,0.25)';
    for (const x of [44, 92, 164, 212]) ctx.fillRect(x - 10, 0, 20, 512);
    // Edge lines (worn) and centre dashes.
    ctx.fillStyle = 'rgba(235,235,225,0.85)';
    ctx.fillRect(8, 0, 6, 512);
    ctx.fillRect(242, 0, 6, 512);
    ctx.fillRect(125, 0, 6, 220);
    ctx.globalCompositeOperation = 'destination-out';
    noise(ctx, 256, 512, 500, () => 'rgba(0,0,0,0.5)', [1, 3], 23);
    ctx.globalCompositeOperation = 'source-over';
    // Patch repairs.
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = 'rgba(35,35,36,0.6)';
      ctx.fillRect(20 + r() * 180, r() * 480, 20 + r() * 50, 15 + r() * 30);
    }
  });
}

export function concreteTexture() {
  const r = rng(31);
  return canvasTex(512, 512, (ctx) => {
    ctx.fillStyle = '#9c968a';
    ctx.fillRect(0, 0, 512, 512);
    noise(ctx, 512, 512, 8000, () => { const g = 130 + r() * 50; return `rgba(${g},${g - 4},${g - 12},0.45)`; }, [1, 3], 32);
    ctx.strokeStyle = 'rgba(60,58,52,0.6)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 128) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 512); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(512, i); ctx.stroke();
    }
  });
}

/** Building facade with a window grid; Dhaka style balconies and grills. */
export function facadeTexture(base: string, seed: number) {
  const r = rng(seed);
  return canvasTex(256, 512, (ctx) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 256, 512);
    noise(ctx, 256, 512, 1500, () => `rgba(0,0,0,${r() * 0.08})`, [2, 6], seed + 1);
    for (let y = 16; y < 512; y += 64) {
      for (let x = 14; x < 256; x += 60) {
        const lit = r() < 0.15;
        ctx.fillStyle = lit ? '#e8d9a0' : `rgba(${30 + r() * 30},${40 + r() * 30},${50 + r() * 30},0.9)`;
        ctx.fillRect(x, y, 34, 36);
        ctx.strokeStyle = 'rgba(40,40,40,0.8)';
        ctx.lineWidth = 2;
        for (let gx = x + 6; gx < x + 34; gx += 7) { ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, y + 36); ctx.stroke(); }
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(x - 4, y + 38, 42, 5);
      }
    }
    // Rain streaks.
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = 'rgba(40,35,30,0.12)';
      ctx.fillRect(r() * 256, r() * 300, 2 + r() * 4, 80 + r() * 200);
    }
  });
}

/** Black/yellow hazard stripes for speed breakers. */
export function hazardTexture() {
  return canvasTex(256, 64, (ctx) => {
    ctx.fillStyle = '#f2c200';
    ctx.fillRect(0, 0, 256, 64);
    ctx.fillStyle = '#141414';
    for (let x = -64; x < 320; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 64); ctx.lineTo(x + 32, 0); ctx.lineTo(x + 64, 0); ctx.lineTo(x + 32, 64);
      ctx.fill();
    }
  });
}

/** Painted sign / billboard with Bangla text. */
export function signTexture(lines: { text: string; font: string; color: string }[], bg: string, w = 1024, h = 512, border = '#ffd23f') {
  return canvasTex(w, h, (ctx) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = border;
    ctx.lineWidth = 16;
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const step = h / (lines.length + 1);
    lines.forEach((l, i) => {
      ctx.font = l.font;
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, w / 2, step * (i + 1));
    });
  }, false);
}
