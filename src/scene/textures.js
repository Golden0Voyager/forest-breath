// 程序生成的树叶纹理：每种树一张单片叶纹理 + 一张叶簇卡片纹理（竹、枫、桦、松针、阔叶）。
// 颜色通道只存明暗（叶脉、渐变），色相由每片叶子的实例颜色决定。

import * as THREE from 'three';
import { mulberry32 } from '../audio/buffers.js';

export const TEXTURE_SIZES = { high: 1024, medium: 1024, low: 512 };

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

// mode=true 画颜色（白底 + 叶脉），mode=false 画形状（黑底白形）
function paint(c, S, mode, bg = true) {
  if (mode) {
    const g = c.createLinearGradient(0, S, 0, 0);
    g.addColorStop(0, '#a8a8a2');
    g.addColorStop(0.35, '#e6e6e1');
    g.addColorStop(1, '#ffffff');
    c.fillStyle = g;
    c.strokeStyle = 'rgba(0,0,0,0.22)';
    if (bg) c.fillRect(0, 0, S, S);
  } else {
    c.fillStyle = '#fff';
    c.strokeStyle = '#fff';
    if (bg) c.fillRect(0, 0, S, S);
  }
}

function vein(c, S, pts, w) {
  c.lineWidth = S * w;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(pts[0][0] * S, pts[0][1] * S);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0] * S, pts[i][1] * S);
  c.stroke();
}

function bamboo(c, S, mode, bg = true) {
  paint(c, S, mode, bg);
  // 更尖的叶尖与更收的下部
  c.beginPath();
  c.moveTo(0.5 * S, 0.995 * S);
  c.bezierCurveTo(0.24 * S, 0.82 * S, 0.22 * S, 0.34 * S, 0.5 * S, 0.005 * S);
  c.bezierCurveTo(0.78 * S, 0.34 * S, 0.76 * S, 0.82 * S, 0.5 * S, 0.995 * S);
  c.closePath();
  c.fill();
  if (mode) {
    vein(c, S, [[0.5, 0.99], [0.5, 0.01]], 0.01);
    // 5–7 条平行脉
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      const off = i * 0.045;
      vein(c, S, [[0.5 + off * 0.6, 0.94], [0.5 + off, 0.55], [0.5 + off * 0.35, 0.12]], 0.0045);
    }
    for (let i = 1; i < 8; i++) {
      const y = 0.93 - i * 0.11;
      const w = 0.21 * Math.sin(Math.PI * Math.pow(1 - (y - 0.01) / 0.98, 0.8));
      vein(c, S, [[0.5, y], [0.5 - w, y - 0.065]], 0.004);
      vein(c, S, [[0.5, y], [0.5 + w, y - 0.065]], 0.004);
    }
  }
}

function maple(c, S, mode, bg = true) {
  paint(c, S, mode, bg);
  const cx = 0.5;
  const cy = 0.64;
  const P = (deg, r) => {
    const a = (deg * Math.PI) / 180;
    return [(cx + r * Math.sin(a)) * S, (cy - r * Math.cos(a)) * S];
  };
  const lobes = [[-128, 0.25], [-66, 0.42], [-31, 0.55], [0, 0.6], [31, 0.55], [66, 0.42], [128, 0.25]];
  const outR = [0.2, 0.27, 0.29, 0.29, 0.27, 0.2, 0.06];
  c.beginPath();
  const s0 = P(-168, 0.06);
  c.moveTo(s0[0], s0[1]);
  lobes.forEach(([a, r], i) => {
    const nextA = i === lobes.length - 1 ? 168 : (lobes[i + 1][0] + a) / 2;
    // 裂片尖端加小齿
    const tooth = P(a - 5, r * 1.04);
    const tip = P(a, r);
    const tooth2 = P(a + 5, r * 1.04);
    const c1 = P(a - 11, r * 0.8);
    const c2 = P(a + 11, r * 0.8);
    const so = P(nextA, outR[i]);
    c.quadraticCurveTo(c1[0], c1[1], tooth[0], tooth[1]);
    c.lineTo(tip[0], tip[1]);
    c.lineTo(tooth2[0], tooth2[1]);
    c.quadraticCurveTo(c2[0], c2[1], so[0], so[1]);
  });
  c.closePath();
  c.fill();
  // 叶柄
  c.lineWidth = S * 0.024;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(cx * S, cy * S);
  c.lineTo(cx * S, 0.995 * S);
  c.stroke();
  if (mode) {
    for (const [a, r] of lobes) {
      const t = P(a, r * 0.92);
      vein(c, S, [[cx, cy], [t[0] / S, t[1] / S]], 0.01);
      // 侧脉
      for (const f of [0.4, 0.68]) {
        const mx = cx + (t[0] / S - cx) * f;
        const my = cy + (t[1] / S - cy) * f;
        const rad = (a * Math.PI) / 180;
        for (const sgn of [-1, 1]) {
          const ang = rad + sgn * 0.85;
          const len = r * 0.16;
          vein(c, S, [[mx, my], [mx + Math.sin(ang) * len, my - Math.cos(ang) * len]], 0.0045);
        }
      }
    }
  }
}

function ovate(c, S, mode, { half, sharp, teeth, veins }, bg = true) {
  paint(c, S, mode, bg);
  const n = teeth ? 34 : 26;
  const w = (t) => half * Math.pow(Math.sin(Math.PI * Math.pow(t, sharp)), 0.85);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const k = teeth ? (i % 2 === 1 ? 1.0 : 0.88) : 1.0;
    pts.push([0.5 + w(t) * k, 0.985 - t * 0.96 - (teeth && i % 2 === 1 ? 0.01 : 0)]);
  }
  c.beginPath();
  c.moveTo(0.5 * S, 0.985 * S);
  for (const [x, y] of pts) c.lineTo(x * S, y * S);
  for (let i = n; i >= 0; i--) c.lineTo((1 - pts[i][0]) * S, pts[i][1] * S);
  c.closePath();
  c.fill();
  if (mode) {
    vein(c, S, [[0.5, 0.98], [0.5, 0.025]], 0.012);
    for (let i = 0; i < veins; i++) {
      const t = 0.08 + (0.74 * i) / veins;
      const y = 0.985 - t * 0.96;
      const ww = w(t) * 0.92;
      vein(c, S, [[0.5, y], [0.5 - ww * 0.5, y - ww * 0.3], [0.5 - ww, y - ww * 0.82]], 0.006);
      vein(c, S, [[0.5, y], [0.5 + ww * 0.5, y - ww * 0.3], [0.5 + ww, y - ww * 0.82]], 0.006);
      // 更细的二次侧脉
      if (i % 2 === 0) {
        vein(c, S, [[0.5, y + 0.02], [0.5 - ww * 0.62, y - ww * 0.05], [0.5 - ww * 0.82, y - ww * 0.35]], 0.0035);
        vein(c, S, [[0.5, y + 0.02], [0.5 + ww * 0.62, y - ww * 0.05], [0.5 + ww * 0.82, y - ww * 0.35]], 0.0035);
      }
    }
  }
}

const birch = (c, S, mode, bg = true) => ovate(c, S, mode, { half: 0.4, sharp: 0.62, teeth: true, veins: 8 }, bg);
const broadleaf = (c, S, mode, bg = true) => ovate(c, S, mode, { half: 0.37, sharp: 0.78, teeth: false, veins: 9 }, bg);

function pine(c, S, mode, bg = true) {
  paint(c, S, mode, bg);
  c.lineCap = 'round';
  const twig = (x0, y0, x1, y1, len) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const l = Math.hypot(dx, dy) || 1;
    const ux = dx / l;
    const uy = dy / l;
    c.lineWidth = S * 0.024;
    c.beginPath();
    c.moveTo(x0 * S, y0 * S);
    c.lineTo(x1 * S, y1 * S);
    c.stroke();
    c.lineWidth = S * 0.028;
    const steps = Math.max(3, Math.round(l / 0.032));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      for (const sgn of [-1, 1]) {
        const ang = Math.atan2(uy, ux) + sgn * (0.46 + 0.14 * Math.sin(i * 1.7));
        const nl = len * (0.82 + 0.2 * Math.cos(i * 2.1 + sgn));
        c.beginPath();
        c.moveTo(px * S, py * S);
        c.lineTo((px + Math.cos(ang) * nl) * S, (py + Math.sin(ang) * nl) * S);
        c.stroke();
      }
    }
  };
  // 成束针叶：主枝 + 两侧小枝
  twig(0.5, 0.98, 0.5, 0.3, 0.19);
  twig(0.5, 0.72, 0.28, 0.52, 0.17);
  twig(0.5, 0.64, 0.73, 0.45, 0.17);
  twig(0.5, 0.5, 0.31, 0.31, 0.16);
  twig(0.5, 0.44, 0.69, 0.25, 0.16);
  twig(0.5, 0.34, 0.36, 0.16, 0.15);
  twig(0.5, 0.32, 0.64, 0.14, 0.15);
}

const SHAPES = { bamboo, maple, birch, broadleaf, pine };
const CLUSTER_COUNTS = { bamboo: 5, maple: 6, pine: 7, birch: 7, broadleaf: 6 };
const GOLDEN = 2.399963229728653;
const cache = new Map();

function clampAbs(v, max) {
  return Math.max(-max, Math.min(max, v));
}

/** 一张叶簇卡片里每片叶的局部布局（x/y 在 [-0.5,0.5] 卡片空间）。 */
export function clusterLayout(shape) {
  const n = CLUSTER_COUNTS[shape];
  const rng = mulberry32(0x9e37 + shape.length * 131 + shape.charCodeAt(0));
  const out = [];
  if (shape === 'pine') {
    for (let i = 0; i < n; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const t = i / (n - 1);
      out.push({
        x: clampAbs(side * (0.16 + rng() * 0.08), 0.48),
        y: clampAbs(-0.42 + t * 0.84, 0.48),
        rot: side * (0.45 + rng() * 0.4),
        scale: 0.34 + rng() * 0.16,
        shade: 0.72 + rng() * 0.28,
      });
    }
    return out;
  }
  for (let i = 0; i < n; i++) {
    const a = i * GOLDEN + rng() * 0.5;
    const r = 0.34 * Math.sqrt((i + 0.5) / n);
    out.push({
      x: clampAbs(Math.cos(a) * r, 0.48),
      y: clampAbs(Math.sin(a) * r, 0.48),
      rot: (rng() - 0.5) * 1.8,
      scale: 0.32 + rng() * 0.2,
      shade: 0.72 + rng() * 0.28,
    });
  }
  return out;
}

function packCanvasPair(a, c, size) {
  const ca = a.getContext('2d', { willReadFrequently: true });
  const cc = c.getContext('2d', { willReadFrequently: true });
  const cd = cc.getImageData(0, 0, size, size).data;
  const ad = ca.getImageData(0, 0, size, size).data;
  const data = new Uint8Array(size * size * 4);
  const row = size * 4;
  for (let y = 0; y < size; y++) {
    const src = (size - 1 - y) * row;
    const dst = y * row;
    for (let x = 0; x < row; x += 4) {
      data[dst + x] = cd[src + x];
      data[dst + x + 1] = cd[src + x + 1];
      data[dst + x + 2] = cd[src + x + 2];
      data[dst + x + 3] = ad[src + x];
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function leafTexture(shape, size = 512) {
  const key = `${shape}:${size}`;
  if (cache.has(key)) return cache.get(key);
  const a = makeCanvas(size);
  const c = makeCanvas(size);
  const ca = a.getContext('2d', { willReadFrequently: true });
  const cc = c.getContext('2d', { willReadFrequently: true });
  ca.fillStyle = '#000';
  ca.fillRect(0, 0, size, size);
  cc.fillStyle = '#fff';
  cc.fillRect(0, 0, size, size);
  SHAPES[shape](ca, size, false);
  SHAPES[shape](cc, size, true);
  const tex = packCanvasPair(a, c, size);
  cache.set(key, tex);
  return tex;
}

export function clusterTexture(shape, size = 512) {
  const key = `cluster:${shape}:${size}`;
  if (cache.has(key)) return cache.get(key);
  const a = makeCanvas(size);
  const c = makeCanvas(size);
  const ca = a.getContext('2d', { willReadFrequently: true });
  const cc = c.getContext('2d', { willReadFrequently: true });
  ca.fillStyle = '#000';
  ca.fillRect(0, 0, size, size);
  cc.fillStyle = '#fff';
  cc.fillRect(0, 0, size, size);
  for (const leaf of clusterLayout(shape)) {
    const px = (0.5 + leaf.x) * size;
    const py = (0.5 - leaf.y) * size;
    for (const [ctx, mode] of [[ca, false], [cc, true]]) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(-leaf.rot);
      ctx.scale(leaf.scale, leaf.scale);
      ctx.translate(-0.5 * size, -0.5 * size);
      ctx.globalAlpha = mode ? leaf.shade : 1;
      SHAPES[shape](ctx, size, mode, false);
      ctx.restore();
    }
  }
  const tex = packCanvasPair(a, c, size);
  cache.set(key, tex);
  return tex;
}

/** 一张柔和的圆形光斑（萤火、光尘、光环共用）。 */
export function glowTexture(size = 128) {
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
