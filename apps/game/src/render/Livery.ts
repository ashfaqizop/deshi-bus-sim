import * as THREE from 'three';

// Hand-painted Dhaka bus livery, drawn procedurally on canvases.
// Fonts: Baloo Da 2 (display), Noto Sans Bengali (body), Noto Serif Bengali (ornamental).

export interface LiveryScheme {
  base: string;
  dark: string;
  stripe1: string;
  stripe2: string;
  stripe3: string;
  roofBand: string;
  title: string;
  accent: string;
}

export const SCHEMES: LiveryScheme[] = [
  { base: '#1d7a4a', dark: '#0f4a2c', stripe1: '#ffd23f', stripe2: '#ffffff', stripe3: '#e63946', roofBand: '#f6efd9', title: '#c1121f', accent: '#ff7f11' },
  { base: '#1c4fa8', dark: '#102d63', stripe1: '#ffd60a', stripe2: '#ffffff', stripe3: '#ef476f', roofBand: '#fff5e1', title: '#1c4fa8', accent: '#06d6a0' },
  { base: '#b5172b', dark: '#6e0d19', stripe1: '#ffffff', stripe2: '#ffb703', stripe3: '#023e8a', roofBand: '#fff8e7', title: '#b5172b', accent: '#2a9d8f' },
  { base: '#6a2c91', dark: '#3d1856', stripe1: '#ff70a6', stripe2: '#ffd670', stripe3: '#70d6ff', roofBand: '#fdf3ff', title: '#6a2c91', accent: '#ff9770' },
];

export interface LiveryText {
  company: string;
  route: string;
  destination: string;
  plate: string;
  service: string;
}

export const DEFAULT_TEXT: LiveryText = {
  company: 'দেশী পরিবহন',
  route: 'গুলিস্তান ⇄ ফার্মগেট ⇄ মিরপুর ১০',
  destination: 'মিরপুর ১০',
  plate: 'ঢাকা মেট্রো-ব ১১-৪২৭৮',
  service: 'সিটিং সার্ভিস',
};

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Make sure the Bangla glyph subsets are loaded before painting canvases. */
export async function loadLiveryFonts() {
  const sample = 'দেশী পরিবহন মায়ের দোয়া ০১২৩৪৫৬৭৮৯';
  await Promise.all([
    document.fonts.load('800 64px "Baloo Da 2"', sample),
    document.fonts.load('700 64px "Noto Sans Bengali"', sample),
    document.fonts.load('700 64px "Noto Serif Bengali"', sample),
  ]).catch(() => undefined);
}

function flower(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, petal: string, center: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = petal;
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.ellipse(r * 0.55, 0, r * 0.5, r * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = center;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function outlinedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string, stroke: string, lw: number) {
  ctx.lineJoin = 'round';
  ctx.lineWidth = lw;
  ctx.strokeStyle = stroke;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

/** Dirt, scratches and rust: these buses have lived a life. */
function weather(ctx: CanvasRenderingContext2D, w: number, h: number, rand: () => number, groundY: number) {
  const g = ctx.createLinearGradient(0, groundY, 0, groundY - h * 0.45);
  g.addColorStop(0, 'rgba(70,52,30,0.55)');
  g.addColorStop(1, 'rgba(70,52,30,0)');
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(${60 + rand() * 40},${45 + rand() * 25},${25 + rand() * 15},${0.08 + rand() * 0.25})`;
    const x = rand() * w, y = groundY - rand() * rand() * h * 0.6;
    ctx.beginPath();
    ctx.arc(x, y, 1 + rand() * 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.lineCap = 'round';
  for (let i = 0; i < 45; i++) {
    ctx.strokeStyle = `rgba(255,255,255,${0.12 + rand() * 0.25})`;
    ctx.lineWidth = 0.6 + rand() * 1.6;
    const x = rand() * w, y = rand() * h;
    const len = 20 + rand() * 120;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + len * 0.5, y + (rand() - 0.5) * 12, x + len, y + (rand() - 0.5) * 20);
    ctx.stroke();
  }
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = `rgba(${120 + rand() * 50},${55 + rand() * 25},20,${0.25 + rand() * 0.35})`;
    ctx.beginPath();
    ctx.ellipse(rand() * w, groundY - rand() * h * 0.25, 3 + rand() * 14, 2 + rand() * 7, rand() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}

export interface SideLayout {
  length: number;
  yBottom: number;
  yTop: number;
  winBottom: number;
  winTop: number;
  /** Wheel arch centres (bus z) and radius. */
  arches: { z: number; r: number; y: number }[];
  /** Door opening (bus z range), only on the left side. */
  door?: { z0: number; z1: number; yTop: number };
}

/**
 * Side livery. Canvas u runs along the plane as seen from outside the bus:
 * right side: front on the right of the image; left side: front on the left.
 */
export function paintSide(side: 'left' | 'right', lay: SideLayout, scheme: LiveryScheme, text: LiveryText, seed: number): THREE.CanvasTexture {
  const W = 2048, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d')!;
  const rand = rng(seed + (side === 'left' ? 7 : 13));
  const L = lay.length;
  const px = (z: number) => (side === 'right' ? (L / 2 - z) / L : (z + L / 2) / L) * W;
  const py = (y: number) => ((lay.yTop - y) / (lay.yTop - lay.yBottom)) * H;
  const frontX = px(-L / 2), rearX = px(L / 2);
  const dir = Math.sign(frontX - rearX); // +1 if the front is on the right of the image

  // Base paint.
  ctx.fillStyle = scheme.base;
  ctx.fillRect(0, 0, W, H);
  // Roof band (cream) with company name.
  ctx.fillStyle = scheme.roofBand;
  ctx.fillRect(0, 0, W, py(lay.winTop));
  ctx.fillStyle = scheme.stripe3;
  ctx.fillRect(0, py(lay.winTop) - 8, W, 8);
  // Lower skirt.
  ctx.fillStyle = scheme.dark;
  ctx.fillRect(0, py(0.72), W, H - py(0.72));

  // Swooshes: sweep from low at the rear up toward the front, rickshaw-art style.
  const swoosh = (yRear: number, yFront: number, thick: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(rearX, py(yRear));
    ctx.bezierCurveTo(rearX + dir * W * 0.45, py(yRear), frontX - dir * W * 0.35, py(yFront), frontX, py(yFront));
    ctx.lineTo(frontX, py(yFront) + thick);
    ctx.bezierCurveTo(frontX - dir * W * 0.35, py(yFront) + thick, rearX + dir * W * 0.45, py(yRear) + thick, rearX, py(yRear) + thick);
    ctx.closePath();
    ctx.fill();
  };
  swoosh(0.95, 1.38, 26, scheme.stripe1);
  swoosh(0.88, 1.28, 12, scheme.stripe2);
  swoosh(0.8, 1.16, 10, scheme.stripe3);

  // Ornament row of flowers along the window sill.
  const sill = py(lay.winBottom) + 14;
  ctx.fillStyle = scheme.stripe2;
  ctx.fillRect(0, py(lay.winBottom), W, 6);
  for (let x = 24; x < W; x += 56) {
    const petals = [scheme.stripe3, scheme.accent, scheme.stripe1][Math.floor(x / 56) % 3];
    flower(ctx, x, sill + 10, 11, petals, '#fff');
  }

  // Company name in the roof band.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const roofMid = py((lay.winTop + lay.yTop) / 2) + 2;
  ctx.font = '800 64px "Baloo Da 2", "Noto Sans Bengali", sans-serif';
  outlinedText(ctx, text.company, W / 2, roofMid, scheme.title, '#ffffff', 6);
  ctx.font = '700 30px "Noto Sans Bengali", sans-serif';
  ctx.fillStyle = scheme.stripe3;
  ctx.fillText(text.service, frontX - dir * 190, roofMid + 2);
  ctx.fillText('★ ★ ★', rearX + dir * 150, roofMid + 2);

  // Route text on the lower panel.
  ctx.font = '700 46px "Baloo Da 2", "Noto Sans Bengali", sans-serif';
  outlinedText(ctx, text.route, W * 0.5, py(1.12), '#ffffff', scheme.dark, 8);
  ctx.font = '600 24px "Noto Sans Bengali", sans-serif';
  outlinedText(ctx, text.plate, rearX + dir * 230, py(0.55), '#ffffff', '#000000', 4);

  weather(ctx, W, H, rand, py(lay.yBottom));

  // Cut-outs: windows, door, wheel arches (transparent → walls/glass/wheels show through).
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, py(lay.winTop), W, py(lay.winBottom) - py(lay.winTop));
  if (lay.door && side === 'left') {
    const x0 = px(lay.door.z0), x1 = px(lay.door.z1);
    ctx.fillRect(Math.min(x0, x1), py(lay.door.yTop), Math.abs(x1 - x0), H);
  }
  for (const a of lay.arches) {
    ctx.beginPath();
    ctx.arc(px(a.z), py(a.y), (a.r / L) * W, Math.PI, 0);
    ctx.lineTo(px(a.z) + (a.r / L) * W, H);
    ctx.lineTo(px(a.z) - (a.r / L) * W, H);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  // Arch trim.
  ctx.strokeStyle = '#1a1a1a';
  ctx.lineWidth = 10;
  for (const a of lay.arches) {
    ctx.beginPath();
    ctx.arc(px(a.z), py(a.y), (a.r / L) * W + 4, Math.PI, 0);
    ctx.stroke();
  }

  return finish(c);
}

/** Front lower panel: grille, logo, number plate. Width = bus width, height = panel height. */
export function paintFront(scheme: LiveryScheme, text: LiveryText, seed: number): THREE.CanvasTexture {
  const W = 512, H = 160;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = scheme.base;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = scheme.stripe1;
  ctx.fillRect(0, 18, W, 10);
  ctx.fillStyle = scheme.stripe3;
  ctx.fillRect(0, 30, W, 5);
  // Chrome grille.
  const gx = 150, gw = 212;
  const grad = ctx.createLinearGradient(0, 48, 0, 108);
  grad.addColorStop(0, '#f2f2f2');
  grad.addColorStop(0.5, '#8d8d8d');
  grad.addColorStop(1, '#d9d9d9');
  ctx.fillStyle = grad;
  ctx.fillRect(gx, 48, gw, 60);
  ctx.fillStyle = '#2b2b2b';
  for (let x = gx + 8; x < gx + gw - 4; x += 12) ctx.fillRect(x, 54, 6, 48);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 26px "Baloo Da 2", sans-serif';
  outlinedText(ctx, 'দেশী', W / 2, 40, scheme.title, '#fff', 4);
  // Plate.
  ctx.fillStyle = '#fafafa';
  ctx.fillRect(176, 116, 160, 36);
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 2;
  ctx.strokeRect(176, 116, 160, 36);
  ctx.fillStyle = '#111';
  ctx.font = '700 15px "Noto Sans Bengali", sans-serif';
  ctx.fillText(text.plate, W / 2, 135);
  weather(ctx, W, H, rng(seed + 3), H);
  return finish(c);
}

/** Rear panel with the classic painted slogans. Window area left transparent. */
export function paintRear(scheme: LiveryScheme, text: LiveryText, seed: number, winFrac: { top: number; bottom: number }): THREE.CanvasTexture {
  const W = 512, H = 640;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = scheme.base;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = scheme.roofBand;
  ctx.fillRect(0, 0, W, winFrac.top * H);
  ctx.fillStyle = scheme.dark;
  ctx.fillRect(0, H * 0.86, W, H * 0.14);
  ctx.fillStyle = scheme.stripe1;
  ctx.fillRect(0, H * 0.62, W, 16);
  ctx.fillStyle = scheme.stripe3;
  ctx.fillRect(0, H * 0.62 + 18, W, 7);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 54px "Noto Serif Bengali", serif';
  outlinedText(ctx, 'মায়ের দোয়া', W / 2, H * 0.7 + 22, '#fff', scheme.dark, 7);
  ctx.font = '800 34px "Baloo Da 2", sans-serif';
  outlinedText(ctx, 'হর্ন দিন', W / 2, H * 0.82, scheme.stripe1, '#000', 5);
  ctx.font = '700 26px "Baloo Da 2", sans-serif';
  outlinedText(ctx, text.company, W / 2, winFrac.top * H * 0.5, scheme.title, '#fff', 4);
  for (const x of [60, W - 60]) flower(ctx, x, H * 0.72, 22, scheme.accent, '#fff');
  ctx.fillStyle = '#fafafa';
  ctx.fillRect(W / 2 - 90, H * 0.875, 180, 44);
  ctx.fillStyle = '#111';
  ctx.font = '700 17px "Noto Sans Bengali", sans-serif';
  ctx.fillText(text.plate, W / 2, H * 0.875 + 22);
  weather(ctx, W, H, rng(seed + 5), H);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillRect(W * 0.12, winFrac.top * H, W * 0.76, (winFrac.bottom - winFrac.top) * H);
  ctx.globalCompositeOperation = 'source-over';
  return finish(c);
}

/** Orange LED destination board. */
export function paintDestination(text: LiveryText): THREE.CanvasTexture {
  const W = 512, H = 96;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0b0b0b';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 58px "Baloo Da 2", sans-serif';
  ctx.shadowColor = '#ff9a1f';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#ffb347';
  ctx.fillText(text.destination, W / 2, H / 2 + 4);
  ctx.shadowBlur = 0;
  // LED dot mask.
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
  for (let x = 0; x < W; x += 4) ctx.fillRect(x, 0, 1, H);
  return finish(c);
}

function finish(c: HTMLCanvasElement) {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
