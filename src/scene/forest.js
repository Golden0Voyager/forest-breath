// 森林生成：按树种在溪谷两侧撒树，生成树干/枝条（实例化圆柱）与叶片（实例化四边形）。
// 输出的是纯数据（Float32Array），由 world.js 交给 GPU。

import { mulberry32 } from '../audio/buffers.js';
import { groundY, creekX } from './terrain.js';

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;

export const SPECIES = {
  bamboo: {
    count: 420, minDist: 0.85, clearR: 4.4, creekGap: 2.0, radius: 44, flex: 1.5,
    barkType: 0, bark: ['#6d8c3a', '#9aa84c', '#3b4a22'],
    leaf: { w: [0.06, 0.09], aspect: 4.4, hue: [74, 104], sat: [0.42, 0.62], lit: [0.3, 0.46] },
    litter: 0.7, litterHue: [48, 70],
  },
  pine: {
    count: 86, minDist: 3.3, clearR: 6, creekGap: 2.6, radius: 58, flex: 0.6,
    barkType: 1, bark: ['#5b4234', '#8a6a52', '#2a1e18'],
    leaf: { w: [0.55, 0.9], aspect: 1.0, hue: [138, 165], sat: [0.3, 0.45], lit: [0.15, 0.27] },
    litter: 0.5, litterHue: [22, 36], litterS: 0.35, litterL: [0.16, 0.28],
  },
  maple: {
    count: 62, minDist: 4.4, clearR: 6.5, creekGap: 2.8, radius: 56, flex: 0.9,
    barkType: 2, bark: ['#4f4038', '#7a675a', '#2c221d'],
    leaf: { w: [0.22, 0.34], aspect: 1.0, hue: [4, 48], sat: [0.72, 0.92], lit: [0.42, 0.58] },
    litter: 1.0, litterHue: [8, 40],
  },
  birch: {
    count: 78, minDist: 3.0, clearR: 5.5, creekGap: 2.5, radius: 54, flex: 1.2,
    barkType: 3, bark: ['#e9e6dc', '#f6f4ec', '#2b2622'],
    leaf: { w: [0.14, 0.21], aspect: 1.0, hue: [52, 82], sat: [0.6, 0.82], lit: [0.45, 0.6] },
    litter: 0.5, litterHue: [44, 66],
  },
  broadleaf: {
    count: 58, minDist: 4.8, clearR: 7, creekGap: 3.0, radius: 56, flex: 0.8,
    barkType: 4, bark: ['#3d332b', '#5d5044', '#3f5a2e'],
    leaf: { w: [0.32, 0.48], aspect: 1.0, hue: [96, 140], sat: [0.4, 0.6], lit: [0.2, 0.34] },
    litter: 0.6, litterHue: [50, 90], litterS: 0.45, litterL: [0.14, 0.24],
  },
};

// 镜头四周几棵"迎客"树，保证近景有主体
const HEROES = [
  [-5.6, -7.6],
  [6.6, -10.8],
  [-7.6, 3.2],
  [5.6, 5.8],
];

function hslToLinear(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return [lin(f(0)), lin(f(8)), lin(f(4))];
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

class Builder {
  constructor() {
    this.m = [];
    this.t = [];
    this.b = [];
    this.trees = [];
    this.center = [];
    this.normal = [];
    this.axis = [];
    this.params = [];
    this.color = [];
    this.tree = [];
  }

  /** 一段锥形圆柱：从 a 到 b，底部半径 ra。 */
  seg(ax, ay, az, bx, by, bz, ra, tree, seed) {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz) || 1e-6;
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    let xx;
    let xy = 0;
    let xz;
    if (Math.abs(uy) > 0.999) {
      xx = 1;
      xz = 0;
    } else {
      xx = uz;
      xz = -ux;
      const l = Math.hypot(xx, xz);
      xx /= l;
      xz /= l;
    }
    const zx = xy * uz - xz * uy;
    const zy = xz * ux - xx * uz;
    const zz = xx * uy - xy * ux;
    this.m.push(xx * ra, xy * ra, xz * ra, 0, ux * len, uy * len, uz * len, 0, zx * ra, zy * ra, zz * ra, 0, ax, ay, az, 1);
    this.t.push(tree.x, tree.y, tree.z, tree.h);
    this.b.push(seed, 0);
  }

  leaf(cx, cy, cz, nx, ny, nz, ax, ay, az, size, phase, depth, flex, col, tree) {
    this.center.push(cx, cy, cz);
    this.normal.push(nx, ny, nz);
    this.axis.push(ax, ay, az);
    this.params.push(size, phase, depth, flex);
    this.color.push(col[0], col[1], col[2]);
    this.tree.push(tree.x, tree.y, tree.z, tree.h);
  }

  finish() {
    return {
      trunk: { count: this.m.length / 16, matrix: new Float32Array(this.m), tree: new Float32Array(this.t), bark: new Float32Array(this.b) },
      leaf: {
        count: this.center.length / 3,
        center: new Float32Array(this.center),
        normal: new Float32Array(this.normal),
        axis: new Float32Array(this.axis),
        params: new Float32Array(this.params),
        color: new Float32Array(this.color),
        tree: new Float32Array(this.tree),
      },
      trees: this.trees,
    };
  }
}

function scatter(rng, S, heroes = []) {
  const cell = S.minDist;
  const grid = new Map();
  const pts = [];
  const key = (x, z) => Math.floor(x / cell) + ',' + Math.floor(z / cell);
  const tryAdd = (x, z) => {
    if (Math.hypot(x, z) < S.clearR) return;
    if (Math.abs(x - creekX(z)) < S.creekGap) return;
    const gx = Math.floor(x / cell);
    const gz = Math.floor(z / cell);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const arr = grid.get(gx + i + ',' + (gz + j));
        if (!arr) continue;
        for (const p of arr) {
          if ((p.x - x) ** 2 + (p.z - z) ** 2 < S.minDist * S.minDist) return;
        }
      }
    }
    const k = key(x, z);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ x, z });
    pts.push({ x, z });
  };
  for (const [x, z] of heroes) tryAdd(x, z);
  let tries = 0;
  while (pts.length < S.count && tries++ < S.count * 60) {
    const r = S.radius * Math.sqrt(rng());
    const a = rng() * TAU;
    tryAdd(Math.cos(a) * r, Math.sin(a) * r);
  }
  return pts;
}

// 近处的树叶片更密，远处的稀疏（远处本来就被雾遮住大半）
const lodOf = (d) => (d < 16 ? 1.15 : d < 32 ? 0.85 : 0.5);

function leafColor(S, hue, rng, jitter = 14) {
  return hslToLinear(hue + (rng() - 0.5) * jitter, lerp(S.leaf.sat[0], S.leaf.sat[1], rng()), lerp(S.leaf.lit[0], S.leaf.lit[1], rng()));
}

function bamboo(B, rng, S, q) {
  for (const p of scatter(rng, S)) {
    const d = Math.hypot(p.x, p.z);
    const k = Math.min(1, lodOf(d) * q);
    const y = groundY(p.x, p.z);
    const H = 8 + rng() * 6;
    const r = 0.035 + rng() * 0.03;
    const lx = (rng() - 0.5) * 1.3;
    const lz = (rng() - 0.5) * 1.3;
    const tree = { x: p.x, y, z: p.z, h: H };
    B.trees.push(tree);
    B.seg(p.x, y - 0.5, p.z, p.x + lx, y + H, p.z + lz, r, tree, rng());
    const hue = lerp(S.leaf.hue[0], S.leaf.hue[1], rng());
    const nodes = Math.floor(H * 2.6 * Math.max(0.55, k));
    for (let i = 0; i < nodes; i++) {
      const t = 0.38 + (0.62 * (i + rng())) / nodes;
      const px = p.x + lx * t;
      const py = y + H * t;
      const pz = p.z + lz * t;
      const a = rng() * TAU;
      const bl = (0.45 + rng() * 0.7) * (1 - t * 0.45);
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      if (d < 18) B.seg(px, py, pz, px + dx * bl, py + 0.3 * bl - 0.08 * bl, pz + dz * bl, 0.006, tree, rng());
      const nl = Math.max(3, Math.round((5 + rng() * 4) * Math.max(0.6, k)));
      for (let j = 0; j < nl; j++) {
        const s = 0.25 + (0.75 * (j + rng())) / nl;
        const cx = px + dx * bl * s + (rng() - 0.5) * 0.12;
        const cy = py + 0.3 * bl * s - 0.12 * s * s + (rng() - 0.5) * 0.1;
        const cz = pz + dz * bl * s + (rng() - 0.5) * 0.12;
        const ax = dx * 0.7 + (rng() - 0.5) * 0.8;
        const ay = -0.45 - rng() * 0.5;
        const az = dz * 0.7 + (rng() - 0.5) * 0.8;
        const nx = (rng() - 0.5) * 0.9;
        const ny = 0.7 + rng() * 0.5;
        const nz = (rng() - 0.5) * 0.9;
        B.leaf(cx, cy, cz, nx, ny, nz, ax, ay, az, lerp(S.leaf.w[0], S.leaf.w[1], rng()), rng(), 0.15 + rng() * 0.35, 1.25, leafColor(S, hue, rng, 12), tree);
      }
    }
    tree.crown = { x: p.x + lx * 0.7, y: y + H * 0.7, z: p.z + lz * 0.7, r: 1.3 };
  }
}

function pine(B, rng, S, q) {
  for (const p of scatter(rng, S, HEROES)) {
    const d = Math.hypot(p.x, p.z);
    const k = lodOf(d) * q;
    const y = groundY(p.x, p.z);
    const H = 13 + rng() * 9;
    const r = 0.17 + rng() * 0.17;
    const lx = (rng() - 0.5) * 1.0;
    const lz = (rng() - 0.5) * 1.0;
    const tree = { x: p.x, y, z: p.z, h: H };
    B.trees.push(tree);
    B.seg(p.x, y - 0.6, p.z, p.x + lx, y + H, p.z + lz, r, tree, rng());
    const hue = lerp(S.leaf.hue[0], S.leaf.hue[1], rng());
    const h0 = H * (0.36 + rng() * 0.12);
    for (let hw = h0; hw < H * 0.97; hw += 0.7 + rng() * 0.35) {
      const level = (hw - h0) / (H - h0);
      const t = hw / H;
      const sx = p.x + lx * t;
      const sy = y + hw;
      const sz = p.z + lz * t;
      const nb = 3 + Math.floor(rng() * 3);
      const a0 = rng() * TAU;
      for (let i = 0; i < nb; i++) {
        const a = a0 + (i / nb) * TAU + (rng() - 0.5) * 0.5;
        const L = (0.7 + 2.9 * Math.pow(1 - level, 0.8)) * (0.8 + rng() * 0.4);
        let dx = Math.cos(a);
        let dy = -0.28 + 0.5 * level;
        let dz = Math.sin(a);
        const il = 1 / Math.hypot(dx, dy, dz);
        dx *= il;
        dy *= il;
        dz *= il;
        B.seg(sx, sy, sz, sx + dx * L, sy + dy * L, sz + dz * L, 0.028 + 0.035 * (1 - level), tree, rng());
        const nc = Math.max(3, Math.round((5 + L * 3.2) * k));
        for (let j = 0; j < nc; j++) {
          const s = 0.3 + 0.7 * rng();
          const cx = sx + dx * L * s + (rng() - 0.5) * 0.3;
          const cy = sy + dy * L * s + (rng() - 0.5) * 0.25 + 0.05;
          const cz = sz + dz * L * s + (rng() - 0.5) * 0.3;
          const nx = (rng() - 0.5) * 0.9 + dx * 0.2;
          const ny = 0.75 + rng() * 0.5;
          const nz = (rng() - 0.5) * 0.9 + dz * 0.2;
          const ax = dx + (rng() - 0.5) * 0.7;
          const ay = dy + (rng() - 0.5) * 0.4;
          const az = dz + (rng() - 0.5) * 0.7;
          B.leaf(cx, cy, cz, nx, ny, nz, ax, ay, az, lerp(S.leaf.w[0], S.leaf.w[1], rng()), rng(), 0.2 + 0.5 * (1 - s) + 0.2 * level, 0.8, leafColor(S, hue, rng, 12), tree);
        }
      }
    }
    for (let j = 0; j < 7; j++) {
      const a = rng() * TAU;
      const e = 0.3 + rng() * 1.1;
      const cx = p.x + lx + Math.cos(a) * 0.4 * (1.1 - e);
      const cy = y + H - 0.3 + e * 0.5;
      const cz = p.z + lz + Math.sin(a) * 0.4 * (1.1 - e);
      B.leaf(cx, cy, cz, (rng() - 0.5) * 0.8, 0.8, (rng() - 0.5) * 0.8, Math.cos(a) * 0.7, 0.8, Math.sin(a) * 0.7, lerp(S.leaf.w[0], S.leaf.w[1], rng()), rng(), 0.15, 0.8, leafColor(S, hue, rng, 12), tree);
    }
    tree.crown = { x: p.x + lx * 0.7, y: y + H * 0.7, z: p.z + lz * 0.7, r: 2.2 };
  }
}

// 枫树与阔叶树共用：主干分叉成几根大枝，叶片聚在枝梢与树冠壳层
function crownTree(B, rng, S, q, p, o) {
  const d = Math.hypot(p.x, p.z);
  const k = lodOf(d) * q;
  const y = groundY(p.x, p.z);
  const H = o.h[0] + rng() * (o.h[1] - o.h[0]);
  const r = o.r[0] + rng() * (o.r[1] - o.r[0]);
  const forkH = H * (0.4 + rng() * 0.08);
  const fx = p.x + (rng() - 0.5) * 0.8;
  const fy = y + forkH;
  const fz = p.z + (rng() - 0.5) * 0.8;
  const tree = { x: p.x, y, z: p.z, h: H };
  B.trees.push(tree);
  B.seg(p.x, y - 0.6, p.z, fx, fy, fz, r, tree, rng());
  const rx = o.rx[0] + rng() * (o.rx[1] - o.rx[0]);
  const ry = (H - forkH) * 0.95;
  const ccx = fx;
  const ccy = fy + ry * 0.45;
  const ccz = fz;
  const hue = o.hue(rng);
  const tips = [];
  const nb = 4 + Math.floor(rng() * 3);
  const a0 = rng() * TAU;
  for (let i = 0; i < nb; i++) {
    const a = a0 + (i / nb) * TAU + (rng() - 0.5) * 0.6;
    const el = 0.5 + rng() * 0.55;
    const L = rx * (0.8 + rng() * 0.35);
    const dx = Math.cos(a) * Math.cos(el);
    const dy = Math.sin(el);
    const dz = Math.sin(a) * Math.cos(el);
    const ex = fx + dx * L;
    const ey = fy + dy * L;
    const ez = fz + dz * L;
    B.seg(fx, fy, fz, ex, ey, ez, r * 0.42, tree, rng());
    tips.push([ex, ey, ez]);
    for (let j = 0; j < 2; j++) {
      const a2 = a + (rng() - 0.5) * 1.8;
      const el2 = el + (rng() - 0.5) * 0.8;
      const L2 = L * (0.45 + rng() * 0.35);
      const e2x = ex + Math.cos(a2) * Math.cos(el2) * L2;
      const e2y = ey + Math.sin(el2) * L2;
      const e2z = ez + Math.sin(a2) * Math.cos(el2) * L2;
      B.seg(ex, ey, ez, e2x, e2y, e2z, r * 0.2, tree, rng());
      tips.push([e2x, e2y, e2z]);
    }
  }
  const n = Math.round(o.leaves * k);
  for (let i = 0; i < n; i++) {
    let cx;
    let cy;
    let cz;
    let depth;
    if (rng() < 0.55) {
      const tp = tips[Math.floor(rng() * tips.length)];
      const gr = o.spread * Math.sqrt(rng());
      const ga = rng() * TAU;
      const ge = (rng() - 0.5) * Math.PI;
      cx = tp[0] + Math.cos(ga) * Math.cos(ge) * gr;
      cy = tp[1] + Math.sin(ge) * gr * 0.8;
      cz = tp[2] + Math.sin(ga) * Math.cos(ge) * gr;
      depth = 0.1 + rng() * 0.4;
    } else {
      const u = rng() * TAU;
      const v = Math.acos(2 * rng() - 1);
      const rr = Math.pow(rng(), 0.4);
      cx = ccx + Math.sin(v) * Math.cos(u) * rx * rr;
      cy = ccy + Math.cos(v) * ry * rr * 0.9;
      cz = ccz + Math.sin(v) * Math.sin(u) * rx * rr;
      depth = 0.25 + 0.75 * (1 - rr);
    }
    const nx = cx - ccx + (rng() - 0.5) * 1.6;
    const ny = (cy - ccy) * 0.8 + 0.5 + (rng() - 0.5) * 0.8;
    const nz = cz - ccz + (rng() - 0.5) * 1.6;
    const ax = (rng() - 0.5) * 2;
    const ay = -o.droop + (rng() - 0.5) * 0.6;
    const az = (rng() - 0.5) * 2;
    B.leaf(cx, cy, cz, nx, ny, nz, ax, ay, az, lerp(S.leaf.w[0], S.leaf.w[1], rng()), rng(), depth, 1, o.color(S, hue, rng), tree);
  }
  tree.crown = { x: ccx, y: ccy, z: ccz, r: rx };
}

const MAPLE_HUES = [8, 18, 28, 40];
function maple(B, rng, S, q) {
  const o = {
    h: [8.5, 13.5],
    r: [0.2, 0.38],
    rx: [2.7, 4.3],
    leaves: 1900,
    spread: 0.95,
    droop: 0.25,
    hue: (r) => MAPLE_HUES[Math.floor(r() * MAPLE_HUES.length)] + r() * 8,
    color: (sp, hue, r) => (r() < 0.07 ? hslToLinear(62 + r() * 14, 0.6, 0.44) : leafColor(sp, hue, r, 16)),
  };
  for (const p of scatter(rng, S, HEROES)) crownTree(B, rng, S, q, p, o);
}

function broadleaf(B, rng, S, q) {
  const o = {
    h: [10, 16],
    r: [0.26, 0.48],
    rx: [3.6, 5.6],
    leaves: 1500,
    spread: 1.15,
    droop: 0.45,
    hue: (r) => lerp(S.leaf.hue[0], S.leaf.hue[1], r()),
    color: (sp, hue, r) => leafColor(sp, hue, r, 18),
  };
  for (const p of scatter(rng, S, HEROES)) crownTree(B, rng, S, q, p, o);
}

function birch(B, rng, S, q) {
  for (const p of scatter(rng, S, HEROES)) {
    const d = Math.hypot(p.x, p.z);
    const k = lodOf(d) * q;
    const y = groundY(p.x, p.z);
    const H = 9 + rng() * 6;
    const r = 0.09 + rng() * 0.08;
    const lx = (rng() - 0.5) * 1.0;
    const lz = (rng() - 0.5) * 1.0;
    const tree = { x: p.x, y, z: p.z, h: H };
    B.trees.push(tree);
    B.seg(p.x, y - 0.6, p.z, p.x + lx, y + H, p.z + lz, r, tree, rng());
    const hue = lerp(56, 80, rng());
    const branches = [];
    const nb = 8 + Math.floor(rng() * 5);
    for (let i = 0; i < nb; i++) {
      const t = 0.36 + 0.6 * ((i + rng()) / nb);
      const sx = p.x + lx * t;
      const sy = y + H * t;
      const sz = p.z + lz * t;
      const a = rng() * TAU;
      const L = (1.3 + rng() * 1.5) * (1 - 0.55 * t);
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const mx = sx + dx * L * 0.55;
      const my = sy + L * 0.42;
      const mz = sz + dz * L * 0.55;
      const ex = mx + dx * L * 0.45;
      const ey = my - L * 0.22;
      const ez = mz + dz * L * 0.45;
      B.seg(sx, sy, sz, mx, my, mz, 0.034, tree, rng());
      B.seg(mx, my, mz, ex, ey, ez, 0.02, tree, rng());
      branches.push([sx, sy, sz, mx, my, mz, ex, ey, ez]);
    }
    const n = Math.round(1700 * k);
    for (let i = 0; i < n; i++) {
      const br = branches[Math.floor(rng() * branches.length)];
      const u = 0.25 + 0.75 * rng();
      let cx;
      let cy;
      let cz;
      if (u < 0.55) {
        const s = u / 0.55;
        cx = lerp(br[0], br[3], s);
        cy = lerp(br[1], br[4], s);
        cz = lerp(br[2], br[5], s);
      } else {
        const s = (u - 0.55) / 0.45;
        cx = lerp(br[3], br[6], s);
        cy = lerp(br[4], br[7], s);
        cz = lerp(br[5], br[8], s);
      }
      const sp = 0.5 * Math.sqrt(rng());
      const sa = rng() * TAU;
      cx += Math.cos(sa) * sp;
      cy += (rng() - 0.5) * 0.5 - 0.1;
      cz += Math.sin(sa) * sp;
      const ox = cx - p.x;
      const oz = cz - p.z;
      const ol = Math.hypot(ox, oz) || 1;
      const nx = ox / ol + (rng() - 0.5) * 0.9;
      const ny = (rng() - 0.5) * 0.6;
      const nz = oz / ol + (rng() - 0.5) * 0.9;
      B.leaf(cx, cy, cz, nx, ny, nz, (rng() - 0.5) * 0.6, -1, (rng() - 0.5) * 0.6, lerp(S.leaf.w[0], S.leaf.w[1], rng()), rng(), 0.15 + rng() * 0.45, 1.2, leafColor(S, hue, rng, 14), tree);
    }
    tree.crown = { x: p.x + lx * 0.6, y: y + H * 0.66, z: p.z + lz * 0.6, r: 1.8 };
  }
}

const BUILDERS = { bamboo, pine, maple, birch, broadleaf };

// 地上的落叶：平躺在地面，不随风动
const LITTER_TREE = { x: 0, y: 0, z: 0, h: 1000 };

function litter(B, rng, S, q, water) {
  const n = Math.floor(5200 * S.litter * q);
  for (let i = 0; i < n; i++) {
    const r = 24 * Math.pow(rng(), 0.75);
    const a = rng() * TAU;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (water && Math.abs(x - creekX(z)) < 2.4) continue;
    const y = groundY(x, z) + 0.025 + rng() * 0.03;
    const yaw = rng() * TAU;
    const tilt = (rng() - 0.5) * 0.5;
    const col = hslToLinear(
      lerp(S.litterHue[0], S.litterHue[1], rng()),
      (S.litterS ?? 0.6) * (0.75 + rng() * 0.5),
      lerp(S.litterL ? S.litterL[0] : 0.26, S.litterL ? S.litterL[1] : 0.46, rng()),
    );
    B.leaf(x, y, z, Math.cos(yaw) * tilt, 1, Math.sin(yaw) * tilt, -Math.sin(yaw), (rng() - 0.5) * 0.2, Math.cos(yaw), lerp(S.leaf.w[0], S.leaf.w[1], rng()), rng(), 0.55, 0, col, LITTER_TREE);
  }
}

/** 生成一片森林。q 为细节系数（画质档位）。 */
export function buildForest(speciesId, q = 1, water = false) {
  const S = SPECIES[speciesId];
  const rng = mulberry32(hashString(speciesId) + 11);
  const B = new Builder();
  BUILDERS[speciesId](B, rng, S, q);
  litter(B, rng, S, q, water);
  return B.finish();
}
