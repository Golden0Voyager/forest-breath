// 程序生成的树叶纹理：每种树一张（竹、枫、桦、松针、阔叶）。
// 颜色通道只存明暗（叶脉、渐变），色相由每片叶子的实例颜色决定。

import * as THREE from 'three';

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

// mode=true 画颜色（白底 + 叶脉），mode=false 画形状（黑底白形）
function paint(c, S, mode) {
  if (mode) {
    const g = c.createLinearGradient(0, S, 0, 0);
    g.addColorStop(0, '#c9c9c2');
    g.addColorStop(0.35, '#eeeeea');
    g.addColorStop(1, '#ffffff');
    c.fillStyle = g;
    c.strokeStyle = 'rgba(0,0,0,0.2)';
  } else {
    c.fillStyle = '#fff';
    c.strokeStyle = '#fff';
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

function bamboo(c, S, mode) {
  paint(c, S, mode);
  c.beginPath();
  c.moveTo(0.5 * S, 0.99 * S);
  c.bezierCurveTo(0.2 * S, 0.8 * S, 0.17 * S, 0.36 * S, 0.5 * S, 0.01 * S);
  c.bezierCurveTo(0.83 * S, 0.36 * S, 0.8 * S, 0.8 * S, 0.5 * S, 0.99 * S);
  c.closePath();
  c.fill();
  if (mode) {
    vein(c, S, [[0.5, 0.98], [0.5, 0.04]], 0.012);
    for (let i = 1; i < 7; i++) {
      const y = 0.92 - i * 0.12;
      const w = 0.2 * Math.sin(Math.PI * Math.pow(1 - (y - 0.01) / 0.98, 0.8));
      vein(c, S, [[0.5, y], [0.5 - w, y - 0.07]], 0.005);
      vein(c, S, [[0.5, y], [0.5 + w, y - 0.07]], 0.005);
    }
  }
}

function maple(c, S, mode) {
  paint(c, S, mode);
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
    const tip = P(a, r);
    const c1 = P(a - 9, r * 0.8);
    const c2 = P(a + 9, r * 0.8);
    const so = P(nextA, outR[i]);
    c.quadraticCurveTo(c1[0], c1[1], tip[0], tip[1]);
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
      vein(c, S, [[cx, cy], [t[0] / S, t[1] / S]], 0.008);
    }
  }
}

function ovate(c, S, mode, { half, sharp, teeth, veins }) {
  paint(c, S, mode);
  const n = teeth ? 26 : 22;
  const w = (t) => half * Math.pow(Math.sin(Math.PI * Math.pow(t, sharp)), 0.85);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const k = teeth ? (i % 2 === 1 ? 1.0 : 0.9) : 1.0;
    pts.push([0.5 + w(t) * k, 0.985 - t * 0.96 - (teeth && i % 2 === 1 ? 0.008 : 0)]);
  }
  c.beginPath();
  c.moveTo(0.5 * S, 0.985 * S);
  for (const [x, y] of pts) c.lineTo(x * S, y * S);
  for (let i = n; i >= 0; i--) c.lineTo((1 - pts[i][0]) * S, pts[i][1] * S);
  c.closePath();
  c.fill();
  if (mode) {
    vein(c, S, [[0.5, 0.98], [0.5, 0.03]], 0.012);
    for (let i = 0; i < veins; i++) {
      const t = 0.1 + (0.7 * i) / veins;
      const y = 0.985 - t * 0.96;
      const ww = w(t) * 0.92;
      vein(c, S, [[0.5, y], [0.5 - ww * 0.55, y - ww * 0.35], [0.5 - ww, y - ww * 0.8]], 0.006);
      vein(c, S, [[0.5, y], [0.5 + ww * 0.55, y - ww * 0.35], [0.5 + ww, y - ww * 0.8]], 0.006);
    }
  }
}

const birch = (c, S, mode) => ovate(c, S, mode, { half: 0.4, sharp: 0.62, teeth: true, veins: 6 });
const broadleaf = (c, S, mode) => ovate(c, S, mode, { half: 0.37, sharp: 0.78, teeth: false, veins: 7 });

function pine(c, S, mode) {
  paint(c, S, mode);
  c.lineCap = 'round';
  const twig = (x0, y0, x1, y1, len) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const l = Math.hypot(dx, dy) || 1;
    const ux = dx / l;
    const uy = dy / l;
    c.lineWidth = S * 0.026;
    c.beginPath();
    c.moveTo(x0 * S, y0 * S);
    c.lineTo(x1 * S, y1 * S);
    c.stroke();
    c.lineWidth = S * 0.03;
    const steps = Math.max(3, Math.round(l / 0.04));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      for (const sgn of [-1, 1]) {
        const ang = Math.atan2(uy, ux) + sgn * (0.5 + 0.12 * Math.sin(i * 1.9));
        const nl = len * (0.85 + 0.15 * Math.cos(i * 2.3 + sgn));
        c.beginPath();
        c.moveTo(px * S, py * S);
        c.lineTo((px + Math.cos(ang) * nl) * S, (py + Math.sin(ang) * nl) * S);
        c.stroke();
      }
    }
  };
  // 主枝 + 两侧小枝
  twig(0.5, 0.98, 0.5, 0.34, 0.17);
  twig(0.5, 0.7, 0.3, 0.5, 0.15);
  twig(0.5, 0.62, 0.71, 0.43, 0.15);
  twig(0.5, 0.48, 0.33, 0.3, 0.14);
  twig(0.5, 0.42, 0.67, 0.25, 0.14);
}

const SHAPES = { bamboo, maple, birch, broadleaf, pine };
const cache = new Map();

export function leafTexture(shape, size = 512) {
  if (cache.has(shape)) return cache.get(shape);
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
  cache.set(shape, tex);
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
