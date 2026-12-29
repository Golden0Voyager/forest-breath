// 森林生成：按树种在溪谷两侧撒树，生成弯曲枝干（合并单网格）与叶簇（D0 弯曲叶片 / D1、D2 枝叶喷雾卡）。
// 纯 JS 数据生成（不 import three / 不碰 DOM），确定性种子，输出纯 TypedArray 供 world.js 上传 GPU。
// 坐标契约：leaves.params=[size,phase,ao,flex]（地面落叶 flex=0），clusters.params=[size,aspect,phase,ao]，
// clusters.kind：0=D1 中景标准卡，1=D2 远景卡，2=松 D0 针束交叉卡，3=D0 树冠内层卡；aspect 一律取 CARD_ASPECT。

import { mulberry32 } from '../audio/buffers.js';
import { groundY, creekX } from './terrain.js';
import { lerp, clamp } from '../util/math.js';
import { createTubeBuffers, bezier3, emitTube, finishTubeBuffers } from './tubes.js';
import { CARD_ASPECT, D0_QUAD, baseCardWidth } from './leafspec.js';

const TAU = Math.PI * 2;

export const SPECIES = {
  bamboo: {
    count: 420, minDist: 0.85, clearR: 4.4, creekGap: 2.0, radius: 44, flex: 1.5,
    barkType: 0, bark: ['#6d8c3a', '#9aa84c', '#3b4a22'],
    leaf: { w: D0_QUAD.bamboo.w, aspect: D0_QUAD.bamboo.aspect, hue: [74, 104], sat: [0.42, 0.62], lit: [0.3, 0.46] },
    leavesPerCluster: 10, leafFlex: 1.25,
    litter: 0.7, litterHue: [48, 70],
  },
  pine: {
    count: 86, minDist: 3.3, clearR: 6, creekGap: 2.6, radius: 58, flex: 0.6,
    barkType: 1, bark: ['#5b4234', '#8a6a52', '#2a1e18'],
    leaf: { w: D0_QUAD.pine.w, aspect: D0_QUAD.pine.aspect, hue: [126, 150], sat: [0.32, 0.48], lit: [0.22, 0.34] },
    leavesPerCluster: 7, leafFlex: 0.8, fallQuadW: 0.26,
    litter: 0.5, litterHue: [22, 36], litterS: 0.35, litterL: [0.16, 0.28], litterQuadW: [0.13, 0.2],
  },
  maple: {
    count: 62, minDist: 4.4, clearR: 6.5, creekGap: 2.8, radius: 56, flex: 0.9,
    barkType: 2, bark: ['#4f4038', '#7a675a', '#2c221d'],
    leaf: { w: D0_QUAD.maple.w, aspect: D0_QUAD.maple.aspect, hue: [4, 48], sat: [0.72, 0.92], lit: [0.42, 0.58] },
    leavesPerCluster: 10, leafFlex: 1,
    litter: 1.0, litterHue: [8, 40],
  },
  birch: {
    count: 78, minDist: 3.0, clearR: 5.5, creekGap: 2.5, radius: 54, flex: 1.2,
    barkType: 3, bark: ['#e9e6dc', '#f6f4ec', '#2b2622'],
    leaf: { w: D0_QUAD.birch.w, aspect: D0_QUAD.birch.aspect, hue: [52, 82], sat: [0.6, 0.82], lit: [0.45, 0.6] },
    leavesPerCluster: 14, leafFlex: 1.2,
    litter: 0.5, litterHue: [44, 66],
  },
  broadleaf: {
    count: 58, minDist: 4.8, clearR: 7, creekGap: 3.0, radius: 56, flex: 0.8,
    barkType: 4, bark: ['#3d332b', '#5d5044', '#3f5a2e'],
    leaf: { w: D0_QUAD.broadleaf.w, aspect: D0_QUAD.broadleaf.aspect, hue: [96, 140], sat: [0.4, 0.6], lit: [0.2, 0.34] },
    leavesPerCluster: 10, leafFlex: 1,
    litter: 0.6, litterHue: [50, 90], litterS: 0.45, litterL: [0.14, 0.24],
  },
};

const HEROES = [
  [-5.6, -7.6],
  [6.6, -10.8],
  [-7.6, 3.2],
  [5.6, 5.8],
];

const smooth01 = (x) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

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

function norm(x, y, z) {
  const l = Math.hypot(x, y, z) || 1e-6;
  return [x / l, y / l, z / l];
}

function qpoint(a, c, b, t) {
  const u = 1 - t;
  return [
    u * u * a[0] + 2 * u * t * c[0] + t * t * b[0],
    u * u * a[1] + 2 * u * t * c[1] + t * t * b[1],
    u * u * a[2] + 2 * u * t * c[2] + t * t * b[2],
  ];
}

function qdir(a, c, b, t) {
  return norm(
    2 * (1 - t) * (c[0] - a[0]) + 2 * t * (b[0] - c[0]),
    2 * (1 - t) * (c[1] - a[1]) + 2 * t * (b[1] - c[1]),
    2 * (1 - t) * (c[2] - a[2]) + 2 * t * (b[2] - c[2]),
  );
}

function polyAt(pts, t) {
  const n = pts.length - 1;
  const f = clamp(t, 0, 0.99999) * n;
  const i = Math.floor(f);
  const u = f - i;
  const a = pts[i];
  const b = pts[i + 1];
  return [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];
}

/** 沿折线累计弧长 s 精确线性插值位置（与 emitTube 的 uv.y = s 一一对应）。 */
export function pointAtArcLength(pts, arcS, s) {
  const last = arcS.length - 1;
  const sc = clamp(s, 0, arcS[last]);
  let i = 0;
  while (i < last - 1 && arcS[i + 1] < sc) i++;
  const segLen = arcS[i + 1] - arcS[i] || 1e-9;
  const u = clamp((sc - arcS[i]) / segLen, 0, 1);
  const a = pts[i];
  const b = pts[i + 1];
  return [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];
}

/** 竹侧枝节位基点：取中心线弧长 s = internode*k 且高度占比在 [0.40, 0.97] 的节中心，升序输出。 */
export function bambooBranchBases(pts, arcS, groundYVal, H, internode = 0.55) {
  const out = [];
  const sMax = arcS[arcS.length - 1];
  const kMax = Math.floor((sMax + 1e-9) / internode);
  for (let k = 1; k <= kMax; k++) {
    const s = k * internode;
    const p = pointAtArcLength(pts, arcS, s);
    const hFrac = (p[1] - groundYVal) / H;
    if (hFrac >= 0.4 - 1e-9 && hFrac <= 0.97 + 1e-9) out.push({ x: p[0], y: p[1], z: p[2], s });
  }
  return out;
}

function makeLeafStore() {
  return { center: [], normal: [], axis: [], params: [], color: [], tree: [] };
}

function packLeaves(s) {
  return {
    count: s.center.length / 3,
    center: new Float32Array(s.center),
    normal: new Float32Array(s.normal),
    axis: new Float32Array(s.axis),
    params: new Float32Array(s.params),
    color: new Float32Array(s.color),
    tree: new Float32Array(s.tree),
  };
}

class Builder {
  constructor(speciesId) {
    this.speciesId = speciesId;
    this.cardAspect = CARD_ASPECT[speciesId];
    this.cardBaseW = baseCardWidth(speciesId);
    this.tubes = createTubeBuffers();
    this.trees = [];
    this._leaves = makeLeafStore();
    this._clusters = makeLeafStore();
    this._litter = makeLeafStore();
    this.kind = [];
    this.countScale = 1;
  }

  tube(points, r0, r1, tree, seed, flare = 0, radial = 5, culm = 1) {
    emitTube(this.tubes, points, r0, r1, { tree: [tree.x, tree.y, tree.z, tree.h], seed, flare, culm }, { radial, rootFlare: flare });
    return points;
  }

  tubeBezier(a, c, b, r0, r1, tree, seed, flare = 0, n = 3, radial = 5, culm = 1) {
    return this.tube(bezier3(a, c, b, n), r0, r1, tree, seed, flare, radial, culm);
  }

  /** 多段贝塞尔合成连续管并返回实际传给 emitTube 的折线点数组。 */
  tubeChain(segs, rStart, rMid, rEnd, tree, seed, flare = 0, n = 3, radial = 7, culm = 1) {
    let pts = [];
    for (let i = 0; i < segs.length; i++) {
      const [a, c, b] = segs[i];
      const part = bezier3(a, c, b, n);
      pts = i === 0 ? pts.concat(part) : pts.concat(part.slice(1));
    }
    const profile = (t) => (t < 0.5 ? lerp(rStart, rMid, smooth01(t * 2)) : lerp(rMid, rEnd, smooth01((t - 0.5) * 2)));
    emitTube(this.tubes, pts, rStart, rEnd, { tree: [tree.x, tree.y, tree.z, tree.h], seed, flare, culm }, { radial, rootFlare: flare, radiusAt: profile });
    return pts;
  }

  leaf(cx, cy, cz, nx, ny, nz, ax, ay, az, size, phase, ao, flex, col, tree) {
    const s = this._leaves;
    s.center.push(cx, cy, cz);
    s.normal.push(nx, ny, nz);
    s.axis.push(ax, ay, az);
    s.params.push(size, phase, ao, flex);
    s.color.push(col[0], col[1], col[2]);
    s.tree.push(tree.x, tree.y, tree.z, tree.h);
  }

  litterLeaf(...args) {
    const s = this._litter;
    s.center.push(args[0], args[1], args[2]);
    s.normal.push(args[3], args[4], args[5]);
    s.axis.push(args[6], args[7], args[8]);
    s.params.push(args[9], args[10], args[11], args[12]);
    s.color.push(args[13][0], args[13][1], args[13][2]);
    s.tree.push(args[14].x, args[14].y, args[14].z, args[14].h);
  }

  cluster(cx, cy, cz, nx, ny, nz, ax, ay, az, size, aspect, phase, ao, col, tree, kind) {
    const s = this._clusters;
    s.center.push(cx, cy, cz);
    s.normal.push(nx, ny, nz);
    s.axis.push(ax, ay, az);
    s.params.push(size, aspect, phase, ao);
    s.color.push(col[0], col[1], col[2]);
    s.tree.push(tree.x, tree.y, tree.z, tree.h);
    this.kind.push(kind);
  }

  finish() {
    const trunks = finishTubeBuffers(this.tubes);
    const leaves = packLeaves(this._leaves);
    const clusters = packLeaves(this._clusters);
    clusters.kind = new Float32Array(this.kind);
    return {
      trunks,
      leaves,
      clusters,
      litter: packLeaves(this._litter),
      trees: this.trees,
      stats: {
        leaves: leaves.count,
        clusters: clusters.count,
        tubeVerts: trunks.count,
        tubeTris: trunks.indexCount / 3,
      },
    };
  }
}

export function crownAO(crown, x, y, z) {
  const r = crown.r || 1;
  const nx = (x - crown.x) / r;
  const ny = (y - crown.y) / r;
  const nz = (z - crown.z) / r;
  const rad = Math.sqrt(nx * nx + ny * ny + nz * nz);
  const shell = clamp((rad - 0.25) / 0.65, 0, 1);
  const top = clamp(ny * 0.5 + 0.5, 0, 1);
  return 0.35 + 0.65 * (0.55 * shell + 0.45 * top);
}

export function lodTier(d) {
  if (d < 16) return 0;
  if (d < 32) return 1;
  return 2;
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
        for (const p of arr) if ((p.x - x) ** 2 + (p.z - z) ** 2 < S.minDist * S.minDist) return;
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

const lodOf = (d) => (d < 16 ? 1.15 : d < 32 ? 0.85 : 0.5);

/** 解析太阳方向为归一化三元组。 */
function parseSunDir(sunDir) {
  let x = -0.4;
  let y = 0.7;
  let z = -0.55;
  if (Array.isArray(sunDir) || ArrayBuffer.isView(sunDir)) {
    x = Number(sunDir[0]);
    y = Number(sunDir[1]);
    z = Number(sunDir[2]);
  } else if (sunDir && typeof sunDir === 'object') {
    x = Number(sunDir.x);
    y = Number(sunDir.y);
    z = Number(sunDir.z);
  }
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return [-0.4, 0.7, -0.55].map((v, i, a) => v / Math.hypot(...a));
  const l = Math.hypot(x, y, z);
  return l > 1e-6 ? [x / l, y / l, z / l] : [0, 1, 0];
}

/** 每棵树各叶簇锚点沿太阳方向的自遮蔽：空间桶 + 射线垂距累计，写回 site.sunOcc ∈ [0.05, 1]。 */
function computeSiteSunOcc(sites, sunL, crownR) {
  const n = sites.length;
  if (!n) return;
  const cell = Math.max(0.7, crownR * 0.38);
  const grid = new Map();
  const keyOf = (gx, gz) => gx + ',' + gz;
  for (let i = 0; i < n; i++) {
    const k = keyOf(Math.floor(sites[i].x / cell), Math.floor(sites[i].z / cell));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  }
  const maxR = Math.max(0.8, crownR * 2.2);
  const radSpan = Math.min(2, Math.ceil(maxR / cell));
  const occR = Math.min(0.36, crownR * 0.22);
  const occR2 = occR * occR;
  const [lx, ly, lz] = sunL;
  const alongMax = crownR * 2.6;

  for (let i = 0; i < n; i++) {
    const p = sites[i];
    const gx0 = Math.floor(p.x / cell);
    const gz0 = Math.floor(p.z / cell);
    let occWeight = 0;
    for (let dx = -radSpan; dx <= radSpan; dx++) {
      for (let dz = -radSpan; dz <= radSpan; dz++) {
        const arr = grid.get(keyOf(gx0 + dx, gz0 + dz));
        if (!arr) continue;
        for (const j of arr) {
          if (j === i) continue;
          const q = sites[j];
          const vx = q.x - p.x;
          const vy = q.y - p.y;
          const vz = q.z - p.z;
          const along = vx * lx + vy * ly + vz * lz;
          if (along <= 0.12 || along >= alongMax) continue;
          const v2 = vx * vx + vy * vy + vz * vz;
          const perp2 = Math.max(0, v2 - along * along);
          if (perp2 < occR2) occWeight += 1 - Math.sqrt(perp2) / occR;
        }
      }
    }
    p.sunOcc = clamp(Math.exp(-occWeight * 0.85), 0.05, 1);
  }
}

function instanceAO(crown, x, y, z, sunOcc) {
  return clamp(crownAO(crown, x, y, z) * 0.55 + sunOcc * 0.45, 0.15, 1);
}

/** 各树种随受晒度变化的叶色（秋色向阳红、内膛金橙；桦内绿外金；竹内翠外嫩；夏夜月光冷调）。 */
function makeColorFn(speciesId, S, hue) {
  return (rng, sunOcc = 0.7) => {
    const so = clamp(sunOcc, 0, 1);
    if (speciesId === 'maple') {
      const h = lerp(40, 11, smooth01((so - 0.25) / 0.63)) + (rng() - 0.5) * 8;
      return hslToLinear(h, 0.74 + rng() * 0.16, 0.42 + rng() * 0.14);
    }
    if (speciesId === 'birch') {
      return hslToLinear(lerp(74, 52, so) + (rng() - 0.5) * 8, 0.62 + rng() * 0.18, 0.45 + rng() * 0.14);
    }
    if (speciesId === 'bamboo') {
      return hslToLinear(lerp(102, 78, so) + (rng() - 0.5) * 8, 0.42 + rng() * 0.18, 0.3 + rng() * 0.16);
    }
    if (speciesId === 'broadleaf') {
      const base = hslToLinear(lerp(126, 106, so) + (rng() - 0.5) * 10, 0.42 + rng() * 0.16, lerp(S.leaf.lit[0], S.leaf.lit[1], rng()));
      const gain = lerp(0.8, 1.12, so);
      return [base[0] * gain, base[1] * gain, base[2] * gain];
    }
    // pine
    const base = hslToLinear(hue + (rng() - 0.5) * 12, lerp(S.leaf.sat[0], S.leaf.sat[1], rng()), lerp(S.leaf.lit[0], S.leaf.lit[1], rng()));
    const gain = lerp(0.78, 1.12, so);
    return [base[0] * gain, base[1] * gain, base[2] * gain];
  };
}

// 树干：两段贝塞尔到全高 H，返回 tubeChain 实际使用的折线 pts 与累计弧长 arcS
function trunkCurve(B, rng, tree, p, y, H, r0, r1, bend = 0.6, nSeg = 3, radial = 10, flare = 0.6, culm = 1) {
  const lx = (rng() - 0.5) * 2 * bend;
  const lz = (rng() - 0.5) * 2 * bend;
  const bx = (rng() - 0.5) * 0.7;
  const bz = (rng() - 0.5) * 0.7;
  const a = [p.x, y - 0.5, p.z];
  const m = [p.x + lx * 0.5 + bx * 0.5, y + H * 0.48, p.z + lz * 0.5 + bz * 0.5];
  const top = [p.x + lx, y + H, p.z + lz];
  const rMid = lerp(r0, r1, 0.45);
  const c1 = [a[0] - bx * 0.3, a[1] + H * 0.24, a[2] - bz * 0.3];
  const c2 = [top[0] + bx * 0.3, lerp(m[1], top[1], 0.55), top[2] + bz * 0.3];
  const pts = B.tubeChain([[a, c1, m], [m, c2, top]], r0, rMid, r1, tree, rng(), flare, nSeg, radial, culm);
  const arcS = [0];
  for (let i = 1; i < pts.length; i++) {
    arcS.push(arcS[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
  }
  return { top, pts, arcS };
}

// D0 单片叶簇：挂在细枝末端等外圈锚点
function emitLeafCluster(B, rng, S, crown, tree, site, n, flex, colorFn, style) {
  const { x, y, z, d } = site;
  const sunOcc = site.sunOcc ?? 0.7;
  const outH = norm(x - crown.x, 0, z - crown.z);
  if (Math.hypot(x - crown.x, z - crown.z) < 0.05) {
    outH[0] = d[0];
    outH[2] = d[2];
    const l = Math.hypot(outH[0], outH[2]) || 1;
    outH[0] /= l;
    outH[2] /= l;
  }
  for (let i = 0; i < n; i++) {
    const size = lerp(S.leaf.w[0], S.leaf.w[1], rng());
    let ax;
    let ay;
    let az;
    let px = x;
    let py = y;
    let pz = z;
    if (style === 'bamboo') {
      const fan = ((i / Math.max(1, n - 1)) - 0.5) * 2.2 + (rng() - 0.5) * 0.3;
      const pxDir = -outH[2];
      const pzDir = outH[0];
      [ax, ay, az] = norm(
        outH[0] * 0.45 + pxDir * Math.sin(fan) * 0.75 + d[0] * 0.35,
        -0.85 - rng() * 0.35,
        outH[2] * 0.45 + pzDir * Math.sin(fan) * 0.75 + d[2] * 0.35,
      );
      py -= (i / Math.max(1, n - 1)) * 0.08;
    } else if (style === 'birch') {
      const side = i % 2 === 0 ? 1 : -1;
      const s = i / Math.max(1, n - 1);
      const shootX = d[0] * 0.5 + (rng() - 0.5) * 0.2;
      const shootZ = d[2] * 0.5 + (rng() - 0.5) * 0.2;
      px += shootX * s + (-d[2]) * side * 0.04 * s;
      py += -0.22 * s;
      pz += shootZ * s + d[0] * side * 0.04 * s;
      [ax, ay, az] = norm(outH[0] * 0.4 + (-d[2]) * side * 0.6, -0.55 - rng() * 0.3, outH[2] * 0.4 + d[0] * side * 0.6);
    } else {
      const a = (i / n) * TAU + rng() * 0.9;
      const el = -0.2 + rng() * 0.95;
      const gr = 0.07 + rng() * 0.16;
      px += Math.cos(a) * gr;
      py += (rng() - 0.35) * 0.18;
      pz += Math.sin(a) * gr;
      [ax, ay, az] = norm(Math.cos(a) * Math.cos(el) * 0.85 + outH[0] * 0.3 + d[0] * 0.3, Math.sin(el) * 0.6 + 0.1, Math.sin(a) * Math.cos(el) * 0.85 + outH[2] * 0.3 + d[2] * 0.3);
    }
    const ao = instanceAO(crown, px, py, pz, sunOcc);
    const nx = outH[0] * 0.55 + (rng() - 0.5) * 1.1;
    const ny = 0.55 + rng() * 0.6;
    const nz = outH[2] * 0.55 + (rng() - 0.5) * 1.1;
    const reach = size * S.leaf.aspect * 0.5;
    B.leaf(px + ax * reach, py + ay * reach, pz + az * reach, nx, ny, nz, ax, ay, az, size, rng(), ao, flex, colorFn(rng, sunOcc), tree);
  }
}

// 一张枝叶喷雾卡：长轴沿小枝方向展开，法线与长轴保证不正交退化（|dot| ≤ 0.86）
function emitCard(B, rng, crown, site, size, kind, colorFn, tree, droopBias = 0.22) {
  const { x, y, z, d } = site;
  const sunOcc = site.sunOcc ?? 0.7;
  const outH = norm(x - crown.x, 0, z - crown.z);
  // 簇卡叶尖在卡面基向量中的朝向：桦/竹叶尖沿 -b（rot≈π），枫/松/阔叶沿 +b。
  // 令 aAxis（决定 b）指向期望叶尖方向的反向（桦/竹）或正向（其余），保证世界叶尖方向符合重力下垂/外展物理。
  let ax;
  if (B.speciesId === 'birch') {
    ax = norm(-(d[0] * 0.3 + outH[0] * 0.35) + (rng() - 0.5) * 0.3, 0.88 + (rng() - 0.5) * 0.14, -(d[2] * 0.3 + outH[2] * 0.35) + (rng() - 0.5) * 0.3);
  } else if (B.speciesId === 'bamboo') {
    ax = norm(-(d[0] * 0.7 + outH[0] * 0.25) + (rng() - 0.5) * 0.3, 0.6 + (rng() - 0.5) * 0.16, -(d[2] * 0.7 + outH[2] * 0.25) + (rng() - 0.5) * 0.3);
  } else if (B.speciesId === 'pine') {
    // 松针团呈枝梢云枕：长轴斜向外上方鼓出，而非沿水平主枝平躺成薄饼
    ax = norm(outH[0] * 0.62 + d[0] * 0.25 + (rng() - 0.5) * 0.34, 0.62 + (rng() - 0.5) * 0.26, outH[2] * 0.62 + d[2] * 0.25 + (rng() - 0.5) * 0.34);
  } else {
    ax = norm(d[0] + (rng() - 0.5) * 0.36, d[1] * 0.85 + droopBias, d[2] + (rng() - 0.5) * 0.36);
  }
  let n;
  if (B.speciesId === 'pine') {
    // 松云枕法线取团簇外法线（向四周外鼓并偏上），使多张卡包成立体凸面包而非平行叠片
    const aR = rng() * TAU;
    const rr = Math.sqrt(rng());
    n = norm(outH[0] * 0.55 + Math.cos(aR) * rr * 0.85, 0.35 + rng() * 0.65, outH[2] * 0.55 + Math.sin(aR) * rr * 0.85);
  } else if (rng() < 0.45) {
    const yaw = (rng() - 0.5) * 1.3;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    n = norm(outH[0] * cy - outH[2] * sy + (rng() - 0.5) * 0.4, 0.25 + rng() * 0.45, outH[0] * sy + outH[2] * cy + (rng() - 0.5) * 0.4);
  } else {
    const a = rng() * TAU;
    const rr = Math.sqrt(rng());
    n = norm(Math.cos(a) * rr, (rng() - 0.2) * 0.95, Math.sin(a) * rr);
  }
  const dot = n[0] * ax[0] + n[1] * ax[1] + n[2] * ax[2];
  if (Math.abs(dot) > 0.85) {
    const proj = norm(n[0] - ax[0] * dot, n[1] - ax[1] * dot, n[2] - ax[2] * dot);
    n = proj;
  }
  const ao = instanceAO(crown, x, y, z, sunOcc);
  B.cluster(x, y, z, n[0], n[1], n[2], ax[0], ax[1], ax[2], size, B.cardAspect, rng(), ao, colorFn(rng, sunOcc), tree, kind);
}

// 沿锚点所属的细枝/枝条子线段 seg 分层铺卡：洗牌后轮询分配使各锚点卡数差 ≤1（杜绝 (i*7)%n 混叠空枝），
// 每张卡落在 seg 的第 j 个分层子区间内并加厘米级微抖动（杜绝 0.3-0.6m 水平悬空环与环心空洞）。
export function emitCardsDense(B, rng, crown, sites, targetCount, baseSize, kind, colorFn, tree, droopBias = 0.22) {
  const n = sites.length;
  if (!n) return;
  const count = Math.max(1, Math.round(targetCount * (B.countScale || 1)));
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  const basePerSite = Math.floor(count / n);
  const rem = count % n;
  const perSite = new Array(n).fill(basePerSite);
  for (let i = 0; i < rem; i++) perSite[order[i]]++;

  for (let si = 0; si < n; si++) {
    const m = perSite[si];
    if (m <= 0) continue;
    const s = sites[si];
    let x0, y0, z0, x1, y1, z1;
    if (s.seg) {
      x0 = s.seg[0]; y0 = s.seg[1]; z0 = s.seg[2];
      x1 = s.seg[3]; y1 = s.seg[4]; z1 = s.seg[5];
    } else {
      const d = s.d || [0, 1, 0];
      const hl = 0.08;
      x0 = s.x - d[0] * hl; y0 = s.y - d[1] * hl; z0 = s.z - d[2] * hl;
      x1 = s.x + d[0] * hl; y1 = s.y + d[1] * hl; z1 = s.z + d[2] * hl;
    }
    const dSeg = norm(x1 - x0, y1 - y0, z1 - z0);
    const sd = s.d || dSeg;
    const dir = norm(dSeg[0] * 0.6 + sd[0] * 0.4, dSeg[1] * 0.6 + sd[1] * 0.4, dSeg[2] * 0.6 + sd[2] * 0.4);
    for (let j = 0; j < m; j++) {
      const u = (j + 0.2 + rng() * 0.6) / m;
      const uc = Math.min(1.05, Math.max(-0.05, u));
      const jx = (rng() - 0.5) * 0.07;
      const jy = (rng() - 0.5) * 0.06;
      const jz = (rng() - 0.5) * 0.07;
      const s2 = {
        x: x0 + (x1 - x0) * uc + jx,
        y: y0 + (y1 - y0) * uc + jy,
        z: z0 + (z1 - z0) * uc + jz,
        d: dir,
        sunOcc: s.sunOcc,
      };
      emitCard(B, rng, crown, s2, baseSize * (0.88 + rng() * 0.24), kind, colorFn, tree, droopBias);
    }
  }
}

// 从候选锚点均匀抽样最多 maxCount 个（确定性，不重复抽取同一索引）
function takeSubset(rng, sites, maxCount) {
  const n = sites.length;
  if (n <= maxCount) return sites.slice();
  const out = [];
  for (let i = 0; i < maxCount; i++) {
    const idx = Math.min(n - 1, Math.floor(((i + 0.15 + 0.7 * rng()) / maxCount) * n));
    out.push(sites[idx]);
  }
  return out;
}

// 松 D0 针束：3 张交叉针束卡（kind=2）组成有体积的近景枝团，复用 clusterTexture
function emitPineCrossCards(B, rng, site, size, colorFn, tree) {
  const sunOcc = site.sunOcc ?? 0.7;
  const a = norm(site.d[0] * 0.5, 1, site.d[2] * 0.5);
  let n1 = norm(-site.d[2], 0.25, site.d[0]);
  if (Math.abs(n1[0] * a[0] + n1[1] * a[1] + n1[2] * a[2]) > 0.8) n1 = norm(1, 0.2, 0);
  const dot1 = n1[0] * a[0] + n1[1] * a[1] + n1[2] * a[2];
  n1 = norm(n1[0] - a[0] * dot1, n1[1] - a[1] * dot1, n1[2] - a[2] * dot1);
  const n2 = norm(a[1] * n1[2] - a[2] * n1[1], a[2] * n1[0] - a[0] * n1[2], a[0] * n1[1] - a[1] * n1[0]);
  const col = colorFn(rng, sunOcc);
  const ao = instanceAO(tree.crown, site.x, site.y, site.z, sunOcc);
  const degs = [0, 60, 120];
  for (let di = 0; di < degs.length; di++) {
    const rad = degs[di] * DEG_RAD;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const n = [n1[0] * c + n2[0] * s, n1[1] * c + n2[1] * s, n1[2] * c + n2[2] * s];
    // 3 张交叉卡沿枝轴方向前后错开，形成有纵深的小针梢团而非共点扁平三叉星
    const off = (di - 1) * size * 0.2 + (rng() - 0.5) * size * 0.06;
    B.cluster(site.x + a[0] * off, site.y + a[1] * off, site.z + a[2] * off, n[0], n[1], n[2], a[0], a[1], a[2], size * (0.9 + rng() * 0.2), B.cardAspect, rng(), ao, col, tree, 2);
  }
}
const DEG_RAD = Math.PI / 180;

// ---------------- 竹 ----------------

function bamboo(B, rng, S, q, tier, sunL) {
  for (const p of scatter(rng, S)) {
    const d = Math.hypot(p.x, p.z);
    const k = lodOf(d) * q;
    const level = tier === 'high' ? lodTier(d) : d < 32 ? 1 : 2;
    const y = groundY(p.x, p.z);
    const H = 8 + rng() * 6;
    const r = 0.035 + rng() * 0.03;
    const tree = { x: p.x, y, z: p.z, h: H };
    B.trees.push(tree);
    const radialT = d < 16 ? 10 : d < 32 ? 6 : 5;
    const nSegT = d < 16 ? 3 : 2;
    const { pts, arcS } = trunkCurve(B, rng, tree, p, y, H, r, 0.0018, 0.85, nSegT, radialT, 0.4, 1);
    const crown = { x: tree.x, y: y + H * 0.7, z: tree.z, r: 1.35 };
    tree.crown = crown;
    const hue = lerp(S.leaf.hue[0], S.leaf.hue[1], rng());
    const colorFn = makeColorFn('bamboo', S, hue);
    const sites = [];

    // 侧枝精确从竹节基点长出（s = 0.55*k 与树皮纹理竹节高度一致）
    const bases = bambooBranchBases(pts, arcS, y, H, 0.55);
    for (const basePt of bases) {
      const nb = rng() < 0.55 ? 2 : 1;
      for (let j = 0; j < nb; j++) {
        const a = rng() * TAU;
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        const bl = 0.48 + rng() * 0.68;
        const base = [basePt.x, basePt.y, basePt.z];
        const c = [base[0] + dx * bl * 0.5, base[1] + bl * 0.18, base[2] + dz * bl * 0.5];
        const end = [base[0] + dx * bl, base[1] - bl * 0.08, base[2] + dz * bl];
        const seedB = rng();
        if (d < 22) B.tubeBezier(base, c, end, 0.0055, 0.0018, tree, seedB, 0, 2, d < 16 ? 4 : 3, 0);
        const dirD = norm(dx, -0.3, dz);
        for (const s of [0.5, 1]) {
          const P = qpoint(base, c, end, s);
          const sA = qpoint(base, c, end, s === 0.5 ? 0.2 : 0.72);
          const sB = qpoint(base, c, end, s === 0.5 ? 0.75 : 1);
          sites.push({ x: P[0], y: P[1], z: P[2], d: dirD, outer: s > 0.9, seg: [sA[0], sA[1], sA[2], sB[0], sB[1], sB[2]] });
        }
        const hasFork = rng() < 0.6;
        if (hasFork && d < 16) {
          const m0 = qpoint(base, c, end, 0.6);
          const a2 = a + (rng() - 0.5) * 1.2;
          const e2 = [m0[0] + Math.cos(a2) * 0.32, m0[1] - 0.12, m0[2] + Math.sin(a2) * 0.32];
          const cm = [(m0[0] + e2[0]) * 0.5, m0[1] + 0.04, (m0[2] + e2[2]) * 0.5];
          B.tubeBezier(m0, cm, e2, 0.003, 0.001, tree, rng(), 0, 2, 3, 0);
          sites.push({ x: e2[0], y: e2[1], z: e2[2], d: norm(Math.cos(a2), -0.4, Math.sin(a2)), outer: true, seg: [m0[0], m0[1], m0[2], e2[0], e2[1], e2[2]] });
        }
      }
    }
    // 竹秆尖顶直接挂顶芽叶簇，避免最后一枝之上一截光竹尖
    for (const tTop of [0.985, 0.998]) {
      const P0 = polyAt(pts, tTop);
      sites.push({ x: P0[0], y: P0[1], z: P0[2], d: norm((rng() - 0.5) * 0.4, 0.8, (rng() - 0.5) * 0.4), outer: true });
    }
    computeSiteSunOcc(sites, sunL, crown.r);

    if (level === 0) {
      const nLeaf = Math.max(1, Math.round(S.leavesPerCluster * k));
      const outerAll = sites.filter((s) => s.outer);
      const outer = takeSubset(rng, outerAll, Math.max(2, Math.round(15 * Math.min(1.15, k))));
      for (const s of outer) emitLeafCluster(B, rng, S, crown, tree, s, nLeaf, S.leafFlex, colorFn, 'bamboo');
      emitCardsDense(B, rng, crown, sites, sites.length * 0.35 * k, B.cardBaseW * 0.85, 3, colorFn, tree, -0.12);
    } else {
      const size = level === 1 ? B.cardBaseW : B.cardBaseW * 1.25;
      const kind = level === 1 ? 0 : 1;
      const countMul = level === 2 ? 0.65 : 1;
      emitCardsDense(B, rng, crown, sites, 95 * k * countMul, size, kind, colorFn, tree, -0.12);
    }
  }
}

// ---------------- 松 ----------------

function pine(B, rng, S, q, tier, sunL) {
  for (const p of scatter(rng, S, HEROES)) {
    const d = Math.hypot(p.x, p.z);
    const k = lodOf(d) * q;
    const level = tier === 'high' ? lodTier(d) : d < 32 ? 1 : 2;
    const y = groundY(p.x, p.z);
    const H = 13 + rng() * 9;
    const r = 0.17 + rng() * 0.17;
    const tree = { x: p.x, y, z: p.z, h: H };
    B.trees.push(tree);
    const radialT = d < 16 ? 9 : d < 32 ? 6 : 5;
    const nSegT = d < 16 ? 3 : 2;
    const { top, pts } = trunkCurve(B, rng, tree, p, y, H, r, 0.014, 0.6, nSegT, radialT, 0.45, 1);
    const hue = lerp(S.leaf.hue[0], S.leaf.hue[1], rng());
    const colorFn = makeColorFn('pine', S, hue);
    const sites = [];
    let maxR = 1.2;

    const h0 = H * (0.34 + rng() * 0.08);
    for (let hw = h0; hw < H * 0.96; hw += 0.85 + rng() * 0.3) {
      const levelT = (hw - h0) / (H - h0);
      const base = polyAt(pts, hw / H);
      const nb = 3 + Math.floor(rng() * 2);
      const a0 = rng() * TAU;
      for (let i = 0; i < nb; i++) {
        const a = a0 + (i / nb) * TAU + (rng() - 0.5) * 0.5;
        const L = (0.8 + 3.1 * Math.pow(1 - levelT, 0.85)) * (0.75 + rng() * 0.5);
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        const droop = -0.18 + 0.3 * levelT;
        const m = [base[0] + dx * L * 0.5, base[1] + droop * L * 0.55, base[2] + dz * L * 0.5];
        const end = [base[0] + dx * L, base[1] + (droop + 0.36) * L, base[2] + dz * L];
        maxR = Math.max(maxR, Math.hypot(end[0] - tree.x, end[2] - tree.z));
        const r0 = 0.026 + 0.03 * (1 - levelT);

        if (d < 16) {
          const c1 = [base[0] + dx * L * 0.25, base[1] + droop * L * 0.3, base[2] + dz * L * 0.25];
          const c2 = [base[0] + dx * L * 0.78, base[1] + droop * L * 0.6 + L * 0.05, base[2] + dz * L * 0.78];
          B.tubeChain([[base, c1, m], [m, c2, end]], r0, r0 * 0.65, 0.008, tree, rng(), 0, 3, 8);
        } else {
          const midC = [base[0] + dx * L * 0.5, base[1] + droop * L * 0.95 + L * 0.05, base[2] + dz * L * 0.5];
          B.tubeBezier(base, midC, end, r0, 0.008, tree, rng(), 0, d < 28 ? 3 : 2, d < 28 ? 5 : 4);
        }

        // 二级短侧枝（d < 24）让针团呈云片状，而非沿主枝均匀串珠
        if (d < 24) {
          const ns = rng() < 0.5 ? 2 : 3;
          const tsList = [0.45, 0.68, 0.88];
          for (let j = 0; j < ns; j++) {
            const ts = tsList[j];
            const S0 = qpoint(base, m, end, ts);
            const side = j % 2 === 0 ? 1 : -1;
            const a2 = a + side * (0.7 + rng() * 0.45);
            const L2 = 0.38 + rng() * 0.45;
            const D2x = Math.cos(a2);
            const D2z = Math.sin(a2);
            const E2 = [S0[0] + D2x * L2, S0[1] - 0.06 * L2 + 0.18 * L2, S0[2] + D2z * L2];
            const C2 = [S0[0] + D2x * L2 * 0.5, S0[1] - 0.05 * L2, S0[2] + D2z * L2 * 0.5];
            B.tubeBezier(S0, C2, E2, 0.012, 0.004, tree, rng(), 0, 2, 3);
            const subA = qpoint(S0, C2, E2, 0.15);
            const subM = qpoint(S0, C2, E2, 0.58);
            sites.push({ x: subM[0], y: subM[1] + 0.05, z: subM[2], d: norm(D2x, 0.2, D2z), seg: [subA[0], subA[1] + 0.04, subA[2], E2[0], E2[1] + 0.05, E2[2]] });
          }
        }
        // 主枝外 2/3 连续细枝段锚点（每段领有专属枝段，针团沿枝成串生长而非稀疏悬点）
        const outerPts = d < 24 ? [0.34, 0.48, 0.62, 0.76, 0.9, 1.0] : [0.4, 0.62, 0.84, 1.0];
        for (let oi = 0; oi < outerPts.length; oi++) {
          const tt = outerPts[oi];
          const prevT = oi === 0 ? (d < 24 ? 0.22 : 0.26) : outerPts[oi - 1];
          const nextT = oi === outerPts.length - 1 ? 1.0 : outerPts[oi + 1];
          const sA = qpoint(base, m, end, (prevT + tt) * 0.5);
          const sB = qpoint(base, m, end, (nextT + tt) * 0.5);
          const P = qpoint(base, m, end, tt);
          sites.push({ x: P[0], y: P[1] + 0.06, z: P[2], d: norm(dx, (droop + 0.3) * 0.5, dz), seg: [sA[0], sA[1] + 0.06, sA[2], sB[0], sB[1] + 0.06, sB[2]] });
        }
      }
    }
    // 树顶针叶簇
    for (let j = 0; j < 7; j++) {
      const a = (j / 7) * TAU + rng() * 0.4;
      const rr = 0.12 + rng() * 0.35;
      sites.push({ x: top[0] + Math.cos(a) * rr, y: top[1] - 0.15 + rng() * 0.4, z: top[2] + Math.sin(a) * rr, d: [Math.cos(a) * 0.6, 0.8, Math.sin(a) * 0.6] });
    }
    // 下部少量枯枝桩（真实感小细节，无叶锚点）
    for (let j = 0; j < 2; j++) {
      const hh = H * (0.18 + j * 0.07);
      const base = polyAt(pts, hh / H);
      const a = rng() * TAU;
      const L = 0.45 + rng() * 0.45;
      const end = [base[0] + Math.cos(a) * L, base[1] - L * 0.15, base[2] + Math.sin(a) * L];
      const mc = [(base[0] + end[0]) * 0.5, base[1] - L * 0.08, (base[2] + end[2]) * 0.5];
      B.tubeBezier(base, mc, end, 0.02, 0.006, tree, rng(), 0, 2, 3);
    }

    // 松顶芽针叶簇包住主干顶端
    for (let j = 0; j < 4; j++) {
      sites.push({ x: top[0] + (rng() - 0.5) * 0.2, y: top[1] - 0.05 + j * 0.12, z: top[2] + (rng() - 0.5) * 0.2, d: norm((rng() - 0.5) * 0.5, 1, (rng() - 0.5) * 0.5) });
    }
    tree.crown = { x: (top[0] + tree.x) * 0.5, y: y + H * 0.72, z: (top[2] + tree.z) * 0.5, r: Math.max(1.8, maxR * 0.9) };
    const crown = tree.crown;
    computeSiteSunOcc(sites, sunL, crown.r);

    if (level === 0) {
      for (const s of sites) emitPineCrossCards(B, rng, s, B.cardBaseW * 0.75, colorFn, tree);
      // 近景松也铺少量 kind=3 内层卡补齐冠层厚度（不占 D0 交叉卡预算）
      emitCardsDense(B, rng, crown, sites, sites.length * 0.85 * k, B.cardBaseW * 0.85, 3, colorFn, tree, 0.15);
    } else {
      const size = level === 1 ? B.cardBaseW : B.cardBaseW * 1.25;
      const kind = level === 1 ? 0 : 1;
      const countMul = level === 2 ? 0.85 : 1.35;
      emitCardsDense(B, rng, crown, sites, sites.length * k * countMul, size, kind, colorFn, tree, 0.15);
    }
  }
}

// ---------------- 枫 / 阔叶（螺旋错位主枝 + 通顶主干） ----------------

function crownTree(B, rng, S, q, tier, p, o, speciesId, sunL) {
  const d = Math.hypot(p.x, p.z);
  const k = lodOf(d) * q;
  const level = tier === 'high' ? lodTier(d) : d < 32 ? 1 : 2;
  const y = groundY(p.x, p.z);
  const H = o.h[0] + rng() * (o.h[1] - o.h[0]);
  const r = o.r[0] + rng() * (o.r[1] - o.r[0]);
  const tree = { x: p.x, y, z: p.z, h: H };
  B.trees.push(tree);

  const nSegT = d < 16 ? 3 : 2;
  const radialT = d < 16 ? 10 : d < 32 ? 6 : 5;
  const { top, pts } = trunkCurve(B, rng, tree, p, y, H, r, r * 0.07, 0.6, nSegT, radialT, 0.6, 1);

  const hue = o.hue(rng);
  const colorFn = (rr, sunOcc) => o.color(S, hue, rr, sunOcc);
  const branchSites = [];
  const twigSites = [];
  const nb = o.nb[0] + Math.floor(rng() * (o.nb[1] - o.nb[0] + 1));
  const az0 = rng() * TAU;
  let maxHoriz = 1.5;

  for (let i = 0; i < nb; i++) {
    // 黄金角螺旋错位沿主干着生（不共点放射）
    const tAttach = 0.3 + 0.53 * ((i + 0.3 + rng() * 0.4) / nb);
    const F = polyAt(pts, tAttach);
    const fracH = clamp((tAttach - 0.3) / 0.53, 0, 1);
    const a = az0 + i * 2.3999632297 + (rng() - 0.5) * 0.5;
    const el = lerp(o.el[0], o.el[1], rng()) + fracH * 0.2;
    const L = o.rx[0] * (1.05 + rng() * 0.35) * (1 - 0.42 * fracH * fracH) * lerp(o.len[0], o.len[1], rng());
    const dx = Math.cos(a) * Math.cos(el);
    const dy = Math.sin(el);
    const dz = Math.sin(a) * Math.cos(el);
    const E = [F[0] + dx * L, F[1] + dy * L, F[2] + dz * L];
    const C = [F[0] + dx * L * 0.44, F[1] + dy * L * 0.3 + L * 0.08, F[2] + dz * L * 0.44];
    maxHoriz = Math.max(maxHoriz, Math.hypot(E[0] - F[0], E[2] - F[2]));
    B.tubeBezier(F, C, E, r * 0.4, r * 0.14, tree, rng(), 0, d < 32 ? 3 : 2, d < 16 ? 7 : d < 32 ? 5 : 4);

    const tsSubs = [0.38, 0.64, 0.88];
    for (let j = 0; j < tsSubs.length; j++) {
      const tSub = tsSubs[j] + (rng() - 0.5) * 0.06;
      const S0 = qpoint(F, C, E, tSub);
      const side = j % 2 === 0 ? 1 : -1;
      const a2 = a + side * (0.65 + rng() * 0.55);
      const el2 = clamp(el * 0.55 + (rng() - 0.42) * 0.85 - o.droop * 0.2, -0.35, 1.25);
      const L2 = L * (0.36 + rng() * 0.2);
      const D2 = [Math.cos(a2) * Math.cos(el2), Math.sin(el2), Math.sin(a2) * Math.cos(el2)];
      const E2 = [S0[0] + D2[0] * L2, S0[1] + D2[1] * L2, S0[2] + D2[2] * L2];
      const C2 = [S0[0] + D2[0] * L2 * 0.45, S0[1] + D2[1] * L2 * 0.4 + L2 * 0.08, S0[2] + D2[2] * L2 * 0.45];
      const drawSub = d < 26 || j < 2;
      if (drawSub) B.tubeBezier(S0, C2, E2, r * 0.16, r * 0.06, tree, rng(), 0, 2, d < 16 ? 6 : 4);

      // 二级小枝外段与中内段各领一段不相交的细枝线段（卡沿线段铺，不悬空）
      const subMidA = qpoint(S0, C2, E2, 0.55);
      branchSites.push({
        x: qpoint(S0, C2, E2, 0.78)[0], y: qpoint(S0, C2, E2, 0.78)[1], z: qpoint(S0, C2, E2, 0.78)[2],
        d: D2, outer: true, seg: [subMidA[0], subMidA[1], subMidA[2], E2[0], E2[1], E2[2]],
      });
      const subInA = qpoint(S0, C2, E2, 0.15);
      const subInB = qpoint(S0, C2, E2, 0.52);
      branchSites.push({
        x: qpoint(S0, C2, E2, 0.34)[0], y: qpoint(S0, C2, E2, 0.34)[1], z: qpoint(S0, C2, E2, 0.34)[2],
        d: D2, outer: false, seg: [subInA[0], subInA[1], subInA[2], subInB[0], subInB[1], subInB[2]],
      });

      // 三级细枝：每条二级小枝共 2–3 条；每个细枝按上下/内外分段领有专属线段
      const nTwigs = rng() < 0.5 ? 2 : 3;
      const twigTs = nTwigs === 3 ? [0.38, 0.64, 0.88] : [0.4, 0.86];
      for (let ti = 0; ti < twigTs.length; ti++) {
        const T0 = qpoint(S0, C2, E2, twigTs[ti]);
        const a3 = a2 + (ti % 2 === 0 ? 1 : -1) * (0.6 + rng() * 0.65);
        const el3 = el2 + (rng() - 0.5) * 0.95 - o.droop * 0.2;
        const L3 = L2 * (0.36 + rng() * 0.22);
        const D3 = norm(Math.cos(a3) * Math.cos(el3), Math.sin(el3), Math.sin(a3) * Math.cos(el3));
        const E3 = [T0[0] + D3[0] * L3, T0[1] + D3[1] * L3, T0[2] + D3[2] * L3];
        const C3 = [T0[0] + D3[0] * L3 * 0.5, T0[1] + D3[1] * L3 * 0.45 + L3 * 0.05, T0[2] + D3[2] * L3 * 0.5];
        if (d < 22) B.tubeBezier(T0, C3, E3, 0.014, 0.004, tree, rng(), 0, 2, 3);
        if (d < 16) {
          const M3 = qpoint(T0, C3, E3, 0.5);
          const pA = qpoint(T0, C3, E3, 0.26);
          const pB = qpoint(T0, C3, E3, 0.76);
          twigSites.push({ x: pA[0], y: pA[1], z: pA[2], d: D3, outer: false, seg: [T0[0], T0[1], T0[2], M3[0], M3[1], M3[2]] });
          twigSites.push({ x: pB[0], y: pB[1], z: pB[2], d: D3, outer: true, seg: [M3[0], M3[1], M3[2], E3[0], E3[1], E3[2]] });
        } else {
          const sA = qpoint(T0, C3, E3, 0.15);
          const pM = qpoint(T0, C3, E3, 0.6);
          twigSites.push({ x: pM[0], y: pM[1], z: pM[2], d: D3, outer: true, seg: [sA[0], sA[1], sA[2], E3[0], E3[1], E3[2]] });
        }
      }
    }
    // 一级枝外半段与末端本身的沿线锚点：包住一级枝末端，避免细枝未覆盖处伸成光秃直棍
    for (const tt of [0.5, 0.66, 0.82, 0.96]) {
      const segA = qpoint(F, C, E, Math.max(0.25, tt - 0.13));
      const segB = qpoint(F, C, E, Math.min(1, tt + 0.13));
      const P = qpoint(F, C, E, tt);
      branchSites.push({
        x: P[0], y: P[1], z: P[2],
        d: norm(E[0] - F[0], E[1] - F[1], E[2] - F[2]),
        outer: tt >= 0.75,
        seg: [segA[0], segA[1], segA[2], segB[0], segB[1], segB[2]],
      });
    }
  }

  // 顶梢延长枝周围的叶簇锚点，包住主干顶端避免光杆出头
  for (let k = 0; k < 10; k++) {
    const tTop = 0.8 + (0.17 * k) / 9;
    const P0 = polyAt(pts, tTop);
    const aTop = k * 2.3999632297 + rng() * 0.4;
    const rrTop = 0.22 + rng() * 0.5;
    const segA = polyAt(pts, Math.max(0.75, tTop - 0.045));
    const segB = polyAt(pts, Math.min(1, tTop + 0.045));
    branchSites.push({
      x: P0[0] + Math.cos(aTop) * rrTop,
      y: P0[1] + (rng() - 0.3) * 0.3,
      z: P0[2] + Math.sin(aTop) * rrTop,
      d: norm(Math.cos(aTop) * 0.5, 0.85, Math.sin(aTop) * 0.5),
      outer: true,
      seg: [segA[0] + Math.cos(aTop) * rrTop * 0.5, segA[1], segA[2] + Math.sin(aTop) * rrTop * 0.5, segB[0] + Math.cos(aTop) * rrTop * 0.5, segB[1], segB[2] + Math.sin(aTop) * rrTop * 0.5],
    });
  }

  tree.crown = { x: top[0] * 0.5 + p.x * 0.5, y: y + H * 0.72, z: top[2] * 0.5 + p.z * 0.5, r: Math.max(o.rx[0], maxHoriz * 0.95) };
  const crown = tree.crown;

  // 合并候选锚点并统一计算一次受晒自遮蔽
  const allSites = branchSites.concat(twigSites);
  computeSiteSunOcc(allSites, sunL, crown.r);

  if (level === 0) {
    const outerPool = allSites.filter((s) => s.outer);
    const outerSelected = takeSubset(rng, outerPool, o.outerCap);
    const nLeaf = Math.max(1, Math.round(S.leavesPerCluster * k));
    for (const s of outerSelected) emitLeafCluster(B, rng, S, crown, tree, s, nLeaf, S.leafFlex, colorFn, o.style);
    emitCardsDense(B, rng, crown, allSites, o.cardBudget * k * 0.9, B.cardBaseW * 0.85, 3, colorFn, tree, o.droopBias);
  } else if (level === 1) {
    emitCardsDense(B, rng, crown, allSites, o.cardBudget * k, B.cardBaseW, 0, colorFn, tree, o.droopBias);
  } else {
    emitCardsDense(B, rng, crown, allSites, o.cardBudget * k * o.d2CountMul, B.cardBaseW * 1.25, 1, colorFn, tree, o.droopBias);
  }
}

function maple(B, rng, S, q, tier, sunL) {
  const mapleColor = makeColorFn('maple', S, 0);
  const o = {
    h: [8.5, 13.5],
    r: [0.2, 0.36],
    rx: [2.7, 4.1],
    nb: [6, 8],
    el: [0.5, 1.05],
    len: [0.85, 1.12],
    droop: 0.2,
    cardBudget: 320,
    d2CountMul: 0.68,
    outerCap: 100,
    droopBias: 0.22,
    style: 'maple',
    hue: () => 0,
    color: (sp, h, r, sunOcc) => mapleColor(r, sunOcc),
  };
  for (const p of scatter(rng, S, HEROES)) crownTree(B, rng, S, q, tier, p, o, 'maple', sunL);
}

function broadleaf(B, rng, S, q, tier, sunL) {
  const broadColor = makeColorFn('broadleaf', S, 0);
  const o = {
    h: [10, 16],
    r: [0.26, 0.46],
    rx: [3.5, 5.0],
    nb: [8, 10],
    el: [0.34, 0.96],
    len: [0.88, 1.16],
    droop: 0.34,
    cardBudget: 300,
    d2CountMul: 0.68,
    outerCap: 100,
    droopBias: 0.1,
    style: 'broadleaf',
    hue: (r) => lerp(S.leaf.hue[0], S.leaf.hue[1], r()),
    color: (sp, h, r, sunOcc) => broadColor(r, sunOcc),
  };
  for (const p of scatter(rng, S, HEROES)) crownTree(B, rng, S, q, tier, p, o, 'broadleaf', sunL);
}

// ---------------- 桦 ----------------

function birch(B, rng, S, q, tier, sunL) {
  for (const p of scatter(rng, S, HEROES)) {
    const d = Math.hypot(p.x, p.z);
    const k = lodOf(d) * q;
    const level = tier === 'high' ? lodTier(d) : d < 32 ? 1 : 2;
    const y = groundY(p.x, p.z);
    const H = 9 + rng() * 6;
    const r = 0.09 + rng() * 0.08;
    const tree = { x: p.x, y, z: p.z, h: H };
    B.trees.push(tree);
    const radialT = d < 16 ? 8 : d < 32 ? 6 : 5;
    const nSegT = d < 16 ? 3 : 2;
    const { pts } = trunkCurve(B, rng, tree, p, y, H, r, 0.005, 1.05, nSegT, radialT, 0.5, 1);

    // 约 30% 近中景白桦带一根低位伴生干（多干丛生感）
    const addCompanion = rng() < 0.3;
    if (addCompanion && d < 24) {
      const p2 = { x: p.x + (rng() < 0.5 ? 0.32 : -0.32), z: p.z + (rng() - 0.5) * 0.4 };
      const y2 = groundY(p2.x, p2.z);
      trunkCurve(B, rng, tree, p2, y2, H * (0.72 + rng() * 0.1), r * 0.62, 0.014, 1.5, 2, d < 16 ? 6 : 5, 0.4, 1);
    }

    const crown = { x: tree.x, y: y + H * 0.68, z: tree.z, r: 2.1 };
    tree.crown = crown;
    const hue = lerp(56, 78, rng());
    const colorFn = makeColorFn('birch', S, hue);
    const outerPool = [];
    const innerSites = [];
    const nb = 12 + Math.floor(rng() * 5);
    for (let i = 0; i < nb; i++) {
      const t = 0.3 + 0.64 * ((i + 0.3 + rng() * 0.4) / nb);
      const base = polyAt(pts, t);
      const a = (i * 2.3999632297) + (rng() - 0.5) * 0.6;
      const L = (1.6 + rng() * 1.5) * (1 - 0.42 * t);
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const c = [base[0] + dx * L * 0.55, base[1] + L * 0.42, base[2] + dz * L * 0.55];
      const upTurn = t > 0.7 ? (t - 0.7) * 2.2 : 0;
      const end = [base[0] + dx * L, base[1] + L * (0.06 + upTurn), base[2] + dz * L];
      B.tubeBezier(base, c, end, 0.028, 0.005, tree, rng(), 0, 3, d < 16 ? 6 : 4);

      // 每条一级枝挂 3 条下垂细枝，细枝上布互生下垂锚点
      for (const ts of [0.42, 0.68, 0.92]) {
        const P0 = qpoint(base, c, end, ts);
        const dl = 0.42 + rng() * 0.42;
        const pendDir = norm(dx * 0.35, -0.92, dz * 0.35);
        const E3 = [P0[0] + dx * dl * 0.35, P0[1] - dl * 0.92, P0[2] + dz * dl * 0.35];
        const C3 = [P0[0] + dx * dl * 0.2, P0[1] - dl * 0.35, P0[2] + dz * dl * 0.2];
        if (d < 20) B.tubeBezier(P0, C3, E3, 0.006, 0.002, tree, rng(), 0, 2, 3);
        const M2 = qpoint(P0, C3, E3, 0.5);
        const pUp = qpoint(P0, C3, E3, 0.25);
        const pLo = qpoint(P0, C3, E3, 0.76);
        innerSites.push({ x: pUp[0], y: pUp[1], z: pUp[2], d: pendDir, outer: false, seg: [P0[0], P0[1], P0[2], M2[0], M2[1], M2[2]] });
        outerPool.push({ x: pLo[0], y: pLo[1], z: pLo[2], d: pendDir, outer: true, seg: [M2[0], M2[1], M2[2], E3[0], E3[1], E3[2]] });
      }
      // 一级枝自身沿线锚点：叶簇包住一级枝外段与枝端，不让水平枝干光秃伸出
      const branchDir = norm(end[0] - base[0], end[1] - base[1], end[2] - base[2]);
      for (const ts of [0.28, 0.46, 0.64, 0.82, 0.97]) {
        const segA = qpoint(base, c, end, Math.max(0.1, ts - 0.11));
        const segB = qpoint(base, c, end, Math.min(1, ts + 0.11));
        const P = qpoint(base, c, end, ts);
        const item = {
          x: P[0], y: P[1] + 0.03, z: P[2], d: branchDir, outer: ts >= 0.64,
          seg: [segA[0], segA[1], segA[2], segB[0], segB[1], segB[2]],
        };
        if (ts >= 0.64) outerPool.push(item);
        else innerSites.push(item);
      }
    }
    // 顶梢叶枝锚点包住桦树顶芽
    for (let j = 0; j < 8; j++) {
      const tt = 0.86 + (0.13 * j) / 7;
      const P0 = polyAt(pts, tt);
      const aT = j * 2.4;
      const segA = polyAt(pts, Math.max(0.8, tt - 0.03));
      const segB = polyAt(pts, Math.min(1, tt + 0.03));
      outerPool.push({
        x: P0[0] + Math.cos(aT) * 0.16, y: P0[1], z: P0[2] + Math.sin(aT) * 0.16,
        d: norm(Math.cos(aT) * 0.4, 0.2, Math.sin(aT) * 0.4), outer: true,
        seg: [segA[0] + Math.cos(aT) * 0.12, segA[1], segA[2] + Math.sin(aT) * 0.12, segB[0] + Math.cos(aT) * 0.12, segB[1], segB[2] + Math.sin(aT) * 0.12],
      });
    }
    const allSites = innerSites.concat(outerPool);
    computeSiteSunOcc(allSites, sunL, crown.r);

    if (level === 0) {
      const outerSel = takeSubset(rng, outerPool, 95);
      const nLeaf = Math.max(1, Math.round(S.leavesPerCluster * k));
      for (const s of outerSel) emitLeafCluster(B, rng, S, crown, tree, s, nLeaf, S.leafFlex, colorFn, 'birch');
      emitCardsDense(B, rng, crown, allSites, allSites.length * 0.95 * k, B.cardBaseW * 0.85, 3, colorFn, tree, -0.12);
    } else {
      const size = level === 1 ? B.cardBaseW : B.cardBaseW * 1.25;
      const kind = level === 1 ? 0 : 1;
      const countMul = level === 2 ? 0.7 : 1;
      emitCardsDense(B, rng, crown, allSites, allSites.length * 1.25 * k * countMul, size, kind, colorFn, tree, -0.12);
    }
  }
}

const BUILDERS = { bamboo, pine, maple, birch, broadleaf };

// 实例数缩放系数（由目标投影叶面积 Σsize²×alphaCov 标定，卡尺寸不变）
const SPRAY_COUNT_SCALE = { maple: 1.1, pine: 1.05, birch: 2.72, bamboo: 0.85, broadleaf: 1.35 };
// medium/low（含移动端默认中档）采用独立的保守实例数系数，避免高画质密度外溢到移动端
const NON_HIGH_SCALE = { maple: 0.85, pine: 0.78, bamboo: 0.58, birch: 1.45, broadleaf: 1.25 };

const LITTER_TREE = { x: 0, y: 0, z: 0, h: 1000 };

/** 生成一片森林。sunDir 可选（默认 [-0.4,0.7,-0.55]），用于冠层自遮蔽与树下落叶遮阴烘焙。 */
export function buildForest(speciesId, q = 1, water = false, tier = 'high', sunDir = null) {
  const S = SPECIES[speciesId];
  const sunL = parseSunDir(sunDir);
  const rng = mulberry32(hashString(speciesId) + 11);
  const B = new Builder(speciesId);
  B.countScale = tier === 'high' ? (SPRAY_COUNT_SCALE[speciesId] ?? 1) : (NON_HIGH_SCALE[speciesId] ?? 1);
  BUILDERS[speciesId](B, rng, S, q, tier, sunL);
  litter(B, rng, S, q, water, sunL);
  return B.finish();
}

// 地上的落叶：平躺在地面（flex=0），CPU 预烘树冠投影遮阴让树下落叶融进树影
function litter(B, rng, S, q, water, sunL) {
  const n = Math.floor(5200 * S.litter * q);
  const [sx, sy, sz] = sunL;
  const hasSun = sy > 0.05;

  // 预计算每棵树的地面投影圆心，用 8m 网格桶加速查询
  const cell = 8;
  const buckets = new Map();
  if (hasSun) {
    for (const t of B.trees) {
      if (!t.crown) continue;
      const c = t.crown;
      const dy = Math.max(0.5, c.y - groundY(c.x, c.z));
      const cpx = c.x - (sx * dy) / sy;
      const cpz = c.z - (sz * dy) / sy;
      const cr = Math.max(0.3, c.r * 0.92);
      const k = Math.floor(cpx / cell) + ',' + Math.floor(cpz / cell);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push({ cpx, cpz, cr });
    }
  }

  for (let i = 0; i < n; i++) {
    const r = 24 * Math.pow(rng(), 0.75);
    const a = rng() * TAU;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (water && Math.abs(x - creekX(z)) < 2.4) continue;
    const y = groundY(x, z) + 0.025 + rng() * 0.03;

    let shade01 = 0.85;
    if (hasSun) {
      const gx = Math.floor(x / cell);
      const gz = Math.floor(z / cell);
      let maxOcc = 0;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const arr = buckets.get(gx + dx + ',' + (gz + dz));
          if (!arr) continue;
          for (const b of arr) {
            const d = Math.hypot(x - b.cpx, z - b.cpz) / b.cr;
            if (d < 1.05) {
              const occ = (1 - smooth01((d - 0.55) / 0.5)) * 0.8;
              if (occ > maxOcc) maxOcc = occ;
            }
          }
        }
      }
      shade01 = 1 - maxOcc;
    }

    const yaw = rng() * TAU;
    const tilt = (rng() - 0.5) * 0.5;
    const rawCol = hslToLinear(
      lerp(S.litterHue[0], S.litterHue[1], rng()),
      (S.litterS ?? 0.6) * (0.75 + rng() * 0.5),
      lerp(S.litterL ? S.litterL[0] : 0.26, S.litterL ? S.litterL[1] : 0.46, rng()),
    );
    const cs = lerp(0.58, 1.0, shade01);
    const col = [rawCol[0] * cs, rawCol[1] * cs, rawCol[2] * cs];
    const ao = lerp(0.4, 0.88, shade01);
    B.litterLeaf(x, y, z, Math.cos(yaw) * tilt, 1, Math.sin(yaw) * tilt, -Math.sin(yaw), (rng() - 0.5) * 0.2, Math.cos(yaw), lerp((S.litterQuadW ?? S.leaf.w)[0], (S.litterQuadW ?? S.leaf.w)[1], rng()), rng(), ao, 0, col, LITTER_TREE);
  }
}
