// 程序生成的树叶与叶簇喷雾纹理、树皮法线/色调纹理、地面细节纹理与共享噪声纹理。
// 所有法线/明暗/数据纹理均为 NoColorSpace：
// - leafTexture / clusterTexture：R,G = 局部法线 xy（0..1 编码），B = 明暗/簇内 AO，A = 形状覆盖率；
// - barkTexture / barkTwigTexture：R,G = 切线法线 xy，B = 三档色调 tone，A = 空腔 AO；
// - groundDetailTexture：R,G = 法线 xy，B = 明暗，A = 枯枝落叶遮罩；
// - noiseTexture：R/G/B/A 为不同频率的四方连续噪声。
// 所有纹理模块级缓存且 key 带族前缀，world.js 切场景时绝不 dispose。

import * as THREE from 'three';
import { mulberry32 } from '../audio/buffers.js';
import { clusterSpec, LEAF_PRIMITIVES, LEAF_BBOX } from './leafspec.js';
import { barkFieldData, barkTwigFieldData } from './barkfield.js';

export const TEXTURE_SIZES = { high: 1024, medium: 1024, low: 512 };

const cache = new Map();

export function textureCacheKey(family, shape = '', size = 0) {
  if (family === 'noise') return `noise:${size || 256}`;
  if (shape) return `${family}:${shape}:${size}`;
  return `${family}:${size}`;
}

/** 纯函数：把两张 Canvas ImageData（顶行在前）打包为 DataTexture 字节（底行在前 v=0，RGB 取自 cn，alpha 取 ca.R）。 */
export function packNormalShadeBuffer(cnData, caData, size) {
  const data = new Uint8Array(size * size * 4);
  const rowBytes = size * 4;
  for (let y = 0; y < size; y++) {
    const srcRow = (size - 1 - y) * rowBytes;
    const dstRow = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 4) {
      const s = srcRow + x;
      const d = dstRow + x;
      data[d] = cnData[s];
      data[d + 1] = cnData[s + 1];
      data[d + 2] = cnData[s + 2];
      data[d + 3] = caData[s];
    }
  }
  return data;
}

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

const clampNum = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const normByte = (v) => Math.round((clampNum(v, -0.95, 0.95) * 0.5 + 0.5) * 255);

function makeDataTexture(data, size, { repeat = false, mips = true } = {}) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = mips;
  tex.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function packNormalShadeTexture(cnCanvas, caCanvas, size, repeat = false) {
  const cnData = cnCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, size, size).data;
  const caData = caCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, size, size).data;
  return makeDataTexture(packNormalShadeBuffer(cnData, caData, size), size, { repeat, mips: true });
}

function tracePoly(ctx, pts, closed) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  if (closed) ctx.closePath();
}

export function leafTexture(shape, size = 512) {
  const key = textureCacheKey('leaf', shape, size);
  if (cache.has(key)) return cache.get(key);
  const aCanvas = makeCanvas(size);
  const nCanvas = makeCanvas(size);
  const cn = nCanvas.getContext('2d', { willReadFrequently: true });
  const ca = aCanvas.getContext('2d', { willReadFrequently: true });
  cn.clearRect(0, 0, size, size);
  ca.clearRect(0, 0, size, size);

  const bb = LEAF_BBOX[shape];
  const boxW = bb.w * size;
  const boxH = bb.h * size;
  const scaleAvg = (boxW / bb.w + boxH / bb.h) * 0.5;

  // 把叶形外接盒映射到画布对应外接盒像素（boxW = bb.w*size、boxH = bb.h*size，位置精确）
  cn.save();
  cn.translate(size * 0.5, size * 0.5);
  cn.scale(boxW / bb.w, boxH / bb.h);
  cn.translate(-bb.cx, -bb.cy);
  ca.save();
  ca.translate(size * 0.5, size * 0.5);
  ca.scale(boxW / bb.w, boxH / bb.h);
  ca.translate(-bb.cx, -bb.cy);
  paintLeafInContexts(cn, ca, shape, { tiltX: 0, tiltY: 0.06, shadeB: 236, scaleAvg, size });
  cn.restore();
  ca.restore();

  const tex = packNormalShadeTexture(nCanvas, aCanvas, size);
  cache.set(key, tex);
  return tex;
}

function paintLeafInContexts(cn, ca, shape, { tiltX, tiltY, shadeB, scaleAvg, size }) {
  const prims = LEAF_PRIMITIVES(shape);
  const bb = LEAF_BBOX[shape];
  cn.lineCap = 'round';
  cn.lineJoin = 'round';
  ca.lineCap = 'round';
  ca.lineJoin = 'round';
  const veinPx = Math.max(1.3, size * 0.0018);
  const stemPx = Math.max(2.0, size * 0.0028);

  for (const prim of prims) {
    if (prim.role !== 'body') continue;
    let sumX = 0;
    for (const p of prim.pts) sumX += p[0];
    const biasX = shape === 'pine' ? ((sumX / prim.pts.length - bb.cx) / bb.w) * 0.7 : 0;

    tracePoly(ca, prim.pts, true);
    ca.globalAlpha = 1;
    ca.fillStyle = '#fff';
    ca.fill();

    const nL = normByte(tiltX - 0.32 + biasX);
    const nM = normByte(tiltX + biasX);
    const nR = normByte(tiltX + 0.32 + biasX);
    const ny = normByte(tiltY);
    const bHi = Math.min(255, Math.round(shadeB * 1.03));
    const g = cn.createLinearGradient(bb.cx - bb.w * 0.5, 0, bb.cx + bb.w * 0.5, 0);
    g.addColorStop(0, `rgb(${nL},${ny},${shadeB})`);
    g.addColorStop(0.5, `rgb(${nM},${ny},${bHi})`);
    g.addColorStop(1, `rgb(${nR},${ny},${shadeB})`);
    tracePoly(cn, prim.pts, true);
    cn.globalAlpha = 1;
    cn.fillStyle = g;
    cn.fill();
  }

  for (const prim of prims) {
    if (prim.role === 'body') continue;
    if (prim.role === 'stem') {
      tracePoly(ca, prim.pts, false);
      ca.globalAlpha = 1;
      ca.strokeStyle = '#fff';
      ca.lineWidth = stemPx / scaleAvg;
      ca.stroke();
    }
    tracePoly(cn, prim.pts, false);
    cn.globalAlpha = 0.24;
    cn.strokeStyle = `rgb(128,128,${Math.min(255, Math.round(shadeB * 0.88))})`;
    cn.lineWidth = (prim.role === 'vein' ? veinPx : stemPx * 0.8) / scaleAvg;
    cn.stroke();
    cn.globalAlpha = 1;
  }
}

export function clusterTexture(shape, size = 512) {
  const key = textureCacheKey('cluster', shape, size);
  if (cache.has(key)) return cache.get(key);
  const spec = clusterSpec(shape);
  const aCanvas = makeCanvas(size);
  const nCanvas = makeCanvas(size);
  const cn = nCanvas.getContext('2d', { willReadFrequently: true });
  const ca = aCanvas.getContext('2d', { willReadFrequently: true });
  cn.clearRect(0, 0, size, size);
  ca.clearRect(0, 0, size, size);

  const [, , du, dv] = spec.crop;
  const W_win = du * size;
  const H_win = dv * size;
  const cxMid = size * 0.5;
  const cyMid = size * 0.5;

  // 先画细枝（px = cx + x*W_win, py = cy - y*H_win）
  for (const t of spec.twigs) {
    const x0 = cxMid + t.x0 * W_win;
    const y0 = cyMid - t.y0 * H_win;
    const x1 = cxMid + t.x1 * W_win;
    const y1 = cyMid - t.y1 * H_win;
    const lw = Math.max(2.2, t.w * W_win);
    cn.globalAlpha = 1;
    cn.strokeStyle = `rgb(${normByte(0.05)},${normByte(0.12)},135)`;
    cn.lineWidth = lw;
    cn.beginPath();
    cn.moveTo(x0, y0);
    cn.lineTo(x1, y1);
    cn.stroke();
    ca.globalAlpha = 1;
    ca.strokeStyle = '#fff';
    ca.lineWidth = lw;
    ca.beginPath();
    ca.moveTo(x0, y0);
    ca.lineTo(x1, y1);
    ca.stroke();
  }

  const bb = LEAF_BBOX[shape];
  // 按 leaves 从后到前顺序逐片叠加，B 通道 shade 自带簇内 AO
  for (const l of spec.leaves) {
    const px = cxMid + l.x * W_win;
    const py = cyMid - l.y * H_win;
    const boxW = l.span * W_win;
    const boxH = boxW * l.bladeRatio;
    const scaleAvg = (boxW / bb.w + boxH / bb.h) * 0.5;
    const shadeB = Math.round(l.shade * 245);

    for (const [ctx, isCn] of [[cn, true], [ca, false]]) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(l.rot);
      ctx.scale(boxW / bb.w, boxH / bb.h);
      ctx.translate(-bb.cx, -bb.cy);
      if (isCn) paintSingleContextLeaf(ctx, shape, { tiltX: l.tiltX, tiltY: l.tiltY, shadeB, scaleAvg, size, isCn: true });
      else paintSingleContextLeaf(ctx, shape, { isCn: false });
      ctx.restore();
    }
  }

  const tex = packNormalShadeTexture(nCanvas, aCanvas, size);
  tex.userData.crop = spec.crop;
  cache.set(key, tex);
  return tex;
}

// 在已设好局部变换的单个 ctx 上画一片叶（cn 或 ca 分开调用避免重复建路径状态串扰）
function paintSingleContextLeaf(ctx, shape, { tiltX = 0, tiltY = 0, shadeB = 236, scaleAvg = 1, size = 1024, isCn }) {
  const prims = LEAF_PRIMITIVES(shape);
  const bb = LEAF_BBOX[shape];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const veinPx = Math.max(1.2, size * 0.0017);
  const stemPx = Math.max(1.8, size * 0.0026);

  for (const prim of prims) {
    if (prim.role !== 'body') continue;
    tracePoly(ctx, prim.pts, true);
    if (!isCn) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff';
      ctx.fill();
    } else {
      let sumX = 0;
      for (const p of prim.pts) sumX += p[0];
      const biasX = shape === 'pine' ? ((sumX / prim.pts.length - bb.cx) / bb.w) * 0.7 : 0;
      const nL = normByte(tiltX - 0.32 + biasX);
      const nM = normByte(tiltX + biasX);
      const nR = normByte(tiltX + 0.32 + biasX);
      const ny = normByte(tiltY);
      const bHi = Math.min(255, Math.round(shadeB * 1.03));
      const g = ctx.createLinearGradient(bb.cx - bb.w * 0.5, 0, bb.cx + bb.w * 0.5, 0);
      g.addColorStop(0, `rgb(${nL},${ny},${shadeB})`);
      g.addColorStop(0.5, `rgb(${nM},${ny},${bHi})`);
      g.addColorStop(1, `rgb(${nR},${ny},${shadeB})`);
      ctx.globalAlpha = 1;
      ctx.fillStyle = g;
      ctx.fill();
    }
  }

  for (const prim of prims) {
    if (prim.role === 'body') continue;
    tracePoly(ctx, prim.pts, false);
    if (!isCn) {
      if (prim.role === 'stem') {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = stemPx / scaleAvg;
        ctx.stroke();
      }
    } else {
      ctx.globalAlpha = 0.24;
      ctx.strokeStyle = `rgb(128,128,${Math.min(255, Math.round(shadeB * 0.88))})`;
      ctx.lineWidth = (prim.role === 'vein' ? veinPx : stemPx * 0.8) / scaleAvg;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
}

export function clusterLayout(shape) {
  return clusterSpec(shape).leaves;
}

export function barkTexture(species, size = 1024) {
  const key = textureCacheKey('bark', species, size);
  if (cache.has(key)) return cache.get(key);
  const f = barkFieldData(species, size);
  const tex = makeDataTexture(f.data, size, { repeat: true, mips: true });
  cache.set(key, tex);
  return tex;
}

export function barkTwigTexture(species, size = 1024) {
  if (species !== 'bamboo') return barkTexture(species, size);
  const key = textureCacheKey('barkTwig', species, size);
  if (cache.has(key)) return cache.get(key);
  const f = barkTwigFieldData(species, size);
  const tex = makeDataTexture(f.data, size, { repeat: true, mips: true });
  cache.set(key, tex);
  return tex;
}

/** 跨边界的绘制包装：元素在画布边缘时自动在 -size / +size 方向补画保证四方连续。 */
function withWrap(ctx, size, cx, cy, r, drawFn) {
  for (const ox of [0, -size, size]) {
    for (const oy of [0, -size, size]) {
      if (cx + ox + r < 0 || cx + ox - r > size || cy + oy + r < 0 || cy + oy - r > size) continue;
      ctx.save();
      ctx.translate(ox, oy);
      drawFn(ctx);
      ctx.restore();
    }
  }
}

export function groundDetailTexture(size = 1024) {
  const key = textureCacheKey('groundDetail', '', size);
  if (cache.has(key)) return cache.get(key);
  const hc = makeCanvas(size);
  const mc = makeCanvas(size);
  const h = hc.getContext('2d', { willReadFrequently: true });
  const m = mc.getContext('2d', { willReadFrequently: true });
  h.fillStyle = '#3e3e3e';
  h.fillRect(0, 0, size, size);
  m.fillStyle = '#000';
  m.fillRect(0, 0, size, size);

  const rng = mulberry32(0x7a31c9);

  // 苔藓团簇绒感（只在高度画布做微小起伏，不进落叶遮罩）
  for (let i = 0; i < 2400; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 1.5 + rng() * 4.5;
    const tone = 58 + Math.floor(rng() * 42);
    withWrap(h, size, x, y, r + 2, (ctx) => {
      ctx.fillStyle = `rgba(${tone},${tone},${tone},0.55)`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // 鹅卵石（高度拱起，遮罩给低值灰以防误判成落叶）
  for (let i = 0; i < 340; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const rx = 5 + rng() * 13;
    const ry = rx * (0.65 + rng() * 0.4);
    const rot = rng() * Math.PI;
    const r = Math.max(rx, ry) + 3;
    withWrap(h, size, x, y, r, (ctx) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      const g = ctx.createRadialGradient(-rx * 0.2, -ry * 0.2, rx * 0.1, 0, 0, rx);
      g.addColorStop(0, '#e0e0e0');
      g.addColorStop(0.7, '#a4a4a4');
      g.addColorStop(1, '#4c4c4c');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
    withWrap(m, size, x, y, r, (ctx) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.fillStyle = 'rgba(48,48,48,0.85)';
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  // 枯细枝
  for (let i = 0; i < 110; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const ang = rng() * Math.PI * 2;
    const len = 26 + rng() * 65;
    const lw = 2 + rng() * 2.4;
    const x1 = x + Math.cos(ang) * len;
    const y1 = y + Math.sin(ang) * len;
    const cx = (x + x1) * 0.5;
    const cy = (y + y1) * 0.5;
    const r = len * 0.6 + lw;
    withWrap(h, size, cx, cy, r, (ctx) => {
      ctx.strokeStyle = '#c8c8c8';
      ctx.lineCap = 'round';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    });
    withWrap(m, size, cx, cy, r, (ctx) => {
      ctx.strokeStyle = '#ffffff';
      ctx.lineCap = 'round';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    });
  }

  // 碎落叶（直接复用叶形 'body' 轮廓）
  const litterShapes = ['maple', 'birch', 'broadleaf'];
  for (let i = 0; i < 280; i++) {
    const shape = litterShapes[i % 3];
    const bb = LEAF_BBOX[shape];
    const leafPx = 18 + rng() * 28;
    const scale = leafPx / bb.w;
    const x = rng() * size;
    const y = rng() * size;
    const rot = rng() * Math.PI * 2;
    const r = leafPx * 1.1;
    const bodies = LEAF_PRIMITIVES(shape).filter((p) => p.role === 'body');
    const paintLeaves = (ctx, fill) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(scale, scale);
      ctx.translate(-bb.cx, -bb.cy);
      ctx.fillStyle = fill;
      for (const p of bodies) {
        tracePoly(ctx, p.pts, true);
        ctx.fill();
      }
      ctx.restore();
    };
    withWrap(h, size, x, y, r, (ctx) => paintLeaves(ctx, `rgba(168,168,168,${0.6 + rng() * 0.3})`));
    withWrap(m, size, x, y, r, (ctx) => paintLeaves(ctx, 'rgba(240,240,240,0.95)'));
  }

  const hd = h.getImageData(0, 0, size, size).data;
  const md = m.getImageData(0, 0, size, size).data;
  const N = size * size;
  const H = new Float32Array(N);
  for (let i = 0; i < N; i++) H[i] = hd[i * 4];

  const data = new Uint8Array(N * 4);
  const normK = 0.08;
  for (let y = 0; y < size; y++) {
    const yu = y === size - 1 ? 0 : y + 1;
    const yd = y === 0 ? size - 1 : y - 1;
    for (let x = 0; x < size; x++) {
      const xl = x === 0 ? size - 1 : x - 1;
      const xr = x === size - 1 ? 0 : x + 1;
      const i = y * size + x;
      let nx = -(H[y * size + xr] - H[y * size + xl]) * normK;
      let ny = -(H[yu * size + x] - H[yd * size + x]) * normK;
      nx = clampNum(nx, -0.85, 0.85);
      ny = clampNum(ny, -0.85, 0.85);
      const invL = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const d = i * 4;
      data[d] = Math.round((nx * invL * 0.5 + 0.5) * 255);
      data[d + 1] = Math.round((ny * invL * 0.5 + 0.5) * 255);
      data[d + 2] = Math.round((0.42 + 0.58 * (H[i] / 255)) * 255);
      data[d + 3] = md[d];
    }
  }

  const tex = makeDataTexture(data, size, { repeat: true, mips: true });
  cache.set(key, tex);
  return tex;
}

// ---------- 共享可平铺噪声纹理 ----------

const NOISE_HT = new Float32Array(1024);
{
  const r = mulberry32(0x5eed77);
  for (let i = 0; i < NOISE_HT.length; i++) NOISE_HT[i] = r();
}
function nhash(ix, iy) {
  return NOISE_HT[((ix * 73) ^ (iy * 199)) & 1023];
}
function npnoise(x, y, p) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ix >= p ? ix - p : ix;
  const y0 = iy >= p ? iy - p : iy;
  const x1 = x0 + 1 === p ? 0 : x0 + 1;
  const y1 = y0 + 1 === p ? 0 : y0 + 1;
  const a = nhash(x0, y0);
  const b = nhash(x1, y0);
  const c = nhash(x0, y1);
  const d = nhash(x1, y1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}
function nfbm(u, v, base) {
  return npnoise(u * base, v * base, base) * 0.6 + npnoise(u * base * 2, v * base * 2, base * 2) * 0.28 + npnoise(u * base * 4, v * base * 4, base * 4) * 0.12;
}

export function noiseTexture() {
  const size = 256;
  const key = textureCacheKey('noise', '', size);
  if (cache.has(key)) return cache.get(key);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = (y * size + x) * 4;
      data[i] = Math.round(nfbm(u, v, 4) * 255);
      data[i + 1] = Math.round((npnoise(u * 8, v * 8, 8) * 0.65 + npnoise(u * 16, v * 16, 16) * 0.35) * 255);
      data[i + 2] = Math.round(npnoise(u * 12, v * 12, 12) * 255);
      data[i + 3] = Math.round(npnoise(u * 32, v * 32, 32) * 255);
    }
  }
  const tex = makeDataTexture(data, size, { repeat: true, mips: true });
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
