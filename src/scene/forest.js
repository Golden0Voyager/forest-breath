// 森林生成：按树种在溪谷两侧撒树，生成弯曲枝干（合并成单个网格）与叶簇（D0 弯曲叶片 / D1、D2 叶簇卡片）。
// 输出的是纯数据（Float32Array），由 world.js 交给 GPU。

import { mulberry32 } from '../audio/buffers.js';
import { groundY, creekX } from './terrain.js';
import { lerp, clamp } from '../util/math.js';
import { createTubeBuffers, bezier3, emitTube, finishTubeBuffers } from './tubes.js';

const TAU = Math.PI * 2;

export const SPECIES = {
  bamboo: {
    count: 420, minDist: 0.85, clearR: 4.4, creekGap: 2.0, radius: 44, flex: 1.5,
    barkType: 0, bark: ['#6d8c3a', '#9aa84c', '#3b4a22'],
    leaf: { w: [0.06, 0.09], aspect: 4.4, hue: [74, 104], sat: [0.42, 0.62], lit: [0.3, 0.46] },
    leavesPerCluster: 6, clusterAspect: 0.75, leafFlex: 1.25,
    litter: 0.7, litterHue: [48, 70],
  },
  pine: {
    count: 86, minDist: 3.3, clearR: 6, creekGap: 2.6, radius: 58, flex: 0.6,
    barkType: 1, bark: ['#5b4234', '#8a6a52', '#2a1e18'],
    leaf: { w: [0.55, 0.9], aspect: 1.0, hue: [138, 165], sat: [0.3, 0.45], lit: [0.15, 0.27] },
    leavesPerCluster: 7, clusterAspect: 1.0, leafFlex: 0.8,
    litter: 0.5, litterHue: [22, 36], litterS: 0.35, litterL: [0.16, 0.28],
  },
  maple: {
    count: 62, minDist: 4.4, clearR: 6.5, creekGap: 2.8, radius: 56, flex: 0.9,
    barkType: 2, bark: ['#4f4038', '#7a675a', '#2c221d'],
    leaf: { w: [0.22, 0.34], aspect: 1.0, hue: [4, 48], sat: [0.72, 0.92], lit: [0.42, 0.58] },
    leavesPerCluster: 6, clusterAspect: 1.1, leafFlex: 1,
    litter: 1.0, litterHue: [8, 40],
  },
  birch: {
    count: 78, minDist: 3.0, clearR: 5.5, creekGap: 2.5, radius: 54, flex: 1.2,
    barkType: 3, bark: ['#e9e6dc', '#f6f4ec', '#2b2622'],
    leaf: { w: [0.14, 0.21], aspect: 1.0, hue: [52, 82], sat: [0.6, 0.82], lit: [0.45, 0.6] },
    leavesPerCluster: 7, clusterAspect: 1.0, leafFlex: 1.2,
    litter: 0.5, litterHue: [44, 66],
  },
  broadleaf: {
    count: 58, minDist: 4.8, clearR: 7, creekGap: 3.0, radius: 56, flex: 0.8,
    barkType: 4, bark: ['#3d332b', '#5d5044', '#3f5a2e'],
    leaf: { w: [0.32, 0.48], aspect: 1.0, hue: [96, 140], sat: [0.4, 0.6], lit: [0.2, 0.34] },
    leavesPerCluster: 6, clusterAspect: 1.1, leafFlex: 1,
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
  constructor() {
    this.tubes = createTubeBuffers();
    this.trees = [];
    this._leaves = makeLeafStore();
    this._clusters = makeLeafStore();
    this._litter = makeLeafStore();
    this.kind = [];
  }

  tube(points, r0, r1, tree, seed, flare = 0, radial = 5) {
    emitTube(this.tubes, points, r0, r1, { tree: [tree.x, tree.y, tree.z, tree.h], seed, flare }, { radial, rootFlare: flare });
  }

  tubeBezier(a, c, b, r0, r1, tree, seed, flare = 0, n = 4, radial = 5) {
    this.tube(bezier3(a, c, b, n), r0, r1, tree, seed, flare, radial);
  }

  /** 多段贝塞尔合成一条连续管：交界处共用环，避免分段之间出现楔形缝隙，半径平滑过渡。 */
  tubeChain(segs, rStart, rMid, rEnd, tree, seed, flare = 0, n = 4, radial = 7) {
    let pts = [];
    for (let i = 0; i < segs.length; i++) {
      const [a, c, b] = segs[i];
      const part = bezier3(a, c, b, n);
      pts = i === 0 ? pts.concat(part) : pts.concat(part.slice(1));
    }
    const sm = (x) => x * x * (3 - 2 * x);
    const profile = (t) => (t < 0.5 ? lerp(rStart, rMid, sm(t * 2)) : lerp(rMid, rEnd, sm((t - 0.5) * 2)));
    emitTube(this.tubes, pts, rStart, rEnd, { tree: [tree.x, tree.y, tree.z, tree.h], seed, flare }, { radial, rootFlare: flare, radiusAt: profile });
  }

  /** 往叶片桶（或落叶桶）写一片叶：params = [size, phase, ao, flex]。 */
  _pushLeaf(s, cx, cy, cz, nx, ny, nz, ax, ay, az, size, phase, ao, flex, col, tree) {
    s.center.push(cx, cy, cz);
    s.normal.push(nx, ny, nz);
    s.axis.push(ax, ay, az);
    s.params.push(size, phase, ao, flex);
    s.color.push(col[0], col[1], col[2]);
    s.tree.push(tree.x, tree.y, tree.z, tree.h);
  }

  leaf(...args) {
    this._pushLeaf(this._leaves, ...args);
  }

  litterLeaf(...args) {
    this._pushLeaf(this._litter, ...args);
  }

  /** 叶簇卡片：params = [size, aspect, phase, ao]，kind 0=D1、1=D2、2=松针近景交叉卡。 */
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

/** 冠层烘焙 AO：0.35（树冠内部/底部）到 1（顶部外缘）。 */
export function crownAO(crown, x, y, z) {
  const r = crown.r || 1;
  const nx = (x - crown.x) / r;
  const ny = (y - crown.y) / r;
  const nz = (z - crown.z) / r;
  const rad = Math.hypot(nx, ny, nz);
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

// 近处的叶簇更密，远处的更稀疏（由卡片数量与尺寸共同维持树冠轮廓）
const lodOf = (d) => (d < 16 ? 1.15 : d < 32 ? 0.85 : 0.5);

function leafColor(S, hue, rng, jitter = 14) {
  return hslToLinear(hue + (rng() - 0.5) * jitter, lerp(S.leaf.sat[0], S.leaf.sat[1], rng()), lerp(S.leaf.lit[0], S.leaf.lit[1], rng()));
}

// 树干：两段贝塞尔，带轻微 S 弯，地面下 0.5m 起，根部外扩 0.6
function trunkCurve(B, rng, tree, p, y, H, r0, r1, bend = 0.6) {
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
  B.tubeChain([[a, c1, m], [m, c2, top]], r0, rMid, r1, tree, rng(), 0.6, 4, 7);
  const pts = bezier3(a, c1, m, 8).concat(bezier3(m, c2, top, 8).slice(1));
  return { top, pts };
}

// 某个 LOD 下的一簇叶片：沿簇主轴 + 向外/向上偏置 + 少量随机抖动
function emitLeafCluster(B, rng, S, crown, tree, site, n, flex, colorFn, style) {
  const { x, y, z, d } = site; // d 为附着枝方向
  const outH = norm(x - crown.x, 0, z - crown.z);
  const outL = Math.hypot(x - crown.x, z - crown.z);
  if (outL < 0.05) {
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
      // 下垂扇状展开
      const fan = ((i / Math.max(1, n - 1)) - 0.5) * 2.2 + (rng() - 0.5) * 0.35;
      const pxDir = -outH[2];
      const pzDir = outH[0];
      [ax, ay, az] = norm(
        outH[0] * 0.45 + pxDir * Math.sin(fan) * 0.75 + d[0] * 0.35,
        -0.85 - rng() * 0.35,
        outH[2] * 0.45 + pzDir * Math.sin(fan) * 0.75 + d[2] * 0.35,
      );
      py -= (i / Math.max(1, n - 1)) * 0.12;
    } else if (style === 'birch') {
      // 沿下垂小枝互生
      const side = i % 2 === 0 ? 1 : -1;
      const s = i / Math.max(1, n - 1);
      const shootX = d[0] * 0.5 + (rng() - 0.5) * 0.2;
      const shootZ = d[2] * 0.5 + (rng() - 0.5) * 0.2;
      px += shootX * s + (-d[2]) * side * 0.07 * s;
      py += -0.32 * s;
      pz += shootZ * s + d[0] * side * 0.07 * s;
      [ax, ay, az] = norm(outH[0] * 0.5 + (-d[2]) * side * 0.65, -0.45 - rng() * 0.35, outH[2] * 0.5 + d[0] * side * 0.65);
    } else {
      // 枫/阔叶：掌状围绕枝梢聚簇
      const a = (i / n) * TAU + rng() * 0.9;
      const el = -0.25 + rng() * 0.95;
      const gr = 0.12 + rng() * 0.24;
      px += Math.cos(a) * gr;
      py += (rng() - 0.35) * 0.26;
      pz += Math.sin(a) * gr;
      [ax, ay, az] = norm(Math.cos(a) * Math.cos(el) * 0.85 + outH[0] * 0.3 + d[0] * 0.3, Math.sin(el) * 0.6 + 0.1, Math.sin(a) * Math.cos(el) * 0.85 + outH[2] * 0.3 + d[2] * 0.3);
    }
    const ao = Math.min(1, crownAO(crown, px, py, pz) + 0.05);
    const nx = outH[0] * 0.55 + (rng() - 0.5) * 1.1;
    const ny = 0.55 + rng() * 0.6;
    const nz = outH[2] * 0.55 + (rng() - 0.5) * 1.1;
    // 叶柄（纹理 v=0 端）贴近枝节，叶尖沿 ax 伸出
    const reach = size * S.leaf.aspect * 0.5;
    B.leaf(px + ax * reach, py + ay * reach, pz + az * reach, nx, ny, nz, ax, ay, az, size, rng(), ao, flex, colorFn(rng), tree);
  }
}

// 一张叶簇卡片：法线混合“朝外”和“自由体积朝向”，避免整棵树像一圈空壳广告牌
function emitCard(B, rng, S, crown, site, size, aspect, kind, col, tree) {
  const { x, y, z, d } = site;
  const outH = norm(x - crown.x, 0, z - crown.z);
  if (Math.hypot(x - crown.x, z - crown.z) < 0.05) {
    outH[0] = d[0];
    outH[2] = d[2];
  }
  let nx;
  let ny;
  let nz;
  if (rng() < 0.45) {
    const yaw = (rng() - 0.5) * 1.4;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    nx = outH[0] * cy - outH[2] * sy + (rng() - 0.5) * 0.5;
    ny = 0.2 + rng() * 0.5;
    nz = outH[0] * sy + outH[2] * cy + (rng() - 0.5) * 0.5;
  } else {
    const a = rng() * TAU;
    const rr = Math.sqrt(rng());
    nx = Math.cos(a) * rr;
    ny = (rng() - 0.25) * 0.9;
    nz = Math.sin(a) * rr;
  }
  const ax = (rng() - 0.5) * 0.9 + d[0] * 0.3;
  const ay = 0.7 + rng() * 0.5;
  const az = (rng() - 0.5) * 0.9 + d[2] * 0.3;
  B.cluster(x, y, z, nx, ny, nz, ax, ay, az, size, aspect, rng(), crownAO(crown, x, y, z), col, tree, kind);
}

// 松针簇：D0 三张交叉卡（kind=2）模拟束状体积，D1/D2 用大叶簇卡
function emitPineNeedles(B, rng, S, crown, site, level, sizeMul, hue, tree) {
  const size = lerp(S.leaf.w[0], S.leaf.w[1], rng()) * sizeMul;
  const ao = Math.min(1, crownAO(crown, site.x, site.y, site.z) + 0.05);
  const col = leafColor(S, hue, rng, 12);
  if (level === 0) {
    const a = norm(site.d[0] * 0.5, 1, site.d[2] * 0.5);
    let n1 = norm(-site.d[2], 0.25, site.d[0]);
    if (Math.abs(n1[0] * a[0] + n1[1] * a[1] + n1[2] * a[2]) > 0.8) n1 = norm(1, 0.2, 0);
    // 正交化基准后绕主轴转 60° 生成三张交叉面
    const dot1 = n1[0] * a[0] + n1[1] * a[1] + n1[2] * a[2];
    n1 = norm(n1[0] - a[0] * dot1, n1[1] - a[1] * dot1, n1[2] - a[2] * dot1);
    const n2 = norm(a[1] * n1[2] - a[2] * n1[1], a[2] * n1[0] - a[0] * n1[2], a[0] * n1[1] - a[1] * n1[0]);
    for (const deg of [0, 60, 120]) {
      const rad = (deg * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const n = [n1[0] * c + n2[0] * s, n1[1] * c + n2[1] * s, n1[2] * c + n2[2] * s];
      B.cluster(site.x, site.y, site.z, n[0], n[1], n[2], a[0], a[1], a[2], size, S.clusterAspect, rng(), ao, col, tree, 2);
    }
    return;
  }
  const kind = level === 2 ? 1 : 0;
  emitCard(B, rng, S, crown, site, size, S.clusterAspect, kind, col, tree);
}

// 在一组叶簇锚点上铺 targetCount 张卡片：超出锚点数时在锚点周围错开半径放，避免共面重叠
function emitCardsDense(B, rng, S, crown, sites, targetCount, size, aspect, kind, colorFn, tree) {
  const n = sites.length;
  if (!n || targetCount <= 0) return;
  const count = Math.min(Math.max(1, Math.round(targetCount)), n * 4);
  for (let i = 0; i < count; i++) {
    const s = sites[(i * 7) % n];
    const layer = Math.floor(i / n);
    const ringA = rng() * TAU;
    const ringR = layer === 0 ? 0.08 : 0.26 + layer * 0.16;
    const s2 = {
      x: s.x + Math.cos(ringA) * ringR,
      y: s.y + (rng() - 0.5) * 0.35,
      z: s.z + Math.sin(ringA) * ringR,
      d: s.d,
    };
    emitCard(B, rng, S, crown, s2, size * (0.88 + rng() * 0.28), aspect, kind, colorFn(rng), tree);
  }
}

// 从候选锚点里确定性挑出 m 个用于放卡片
function pickSites(rng, sites, m) {
  const out = [];
  const n = sites.length;
  if (n === 0 || m <= 0) return out;
  const count = Math.min(n, m);
  for (let i = 0; i < count; i++) {
    const idx = Math.min(n - 1, Math.floor(((i + 0.5 + (rng() - 0.5) * 0.6) / count) * n));
    out.push(sites[idx]);
  }
  return out;
}

function bamboo(B, rng, S, q, tier) {
  for (const p of scatter(rng, S)) {
    const d = Math.hypot(p.x, p.z);
    const k = lodOf(d) * q;
    const level = tier === 'high' ? lodTier(d) : d < 32 ? 1 : 2;
    const y = groundY(p.x, p.z);
    const H = 8 + rng() * 6;
    const r = 0.035 + rng() * 0.03;
    const tree = { x: p.x, y, z: p.z, h: H };
    B.trees.push(tree);
    const { pts } = trunkCurve(B, rng, tree, p, y, H, r, 0.004, 1.3);
    const crown = { x: tree.x, y: y + H * 0.7, z: tree.z, r: 1.35 };
    tree.crown = crown;
    const hue = lerp(S.leaf.hue[0], S.leaf.hue[1], rng());
    const sites = [];
    // 上部 60% 竹节生下垂侧枝；d>=32 只保留叶簇锚点不生成侧枝管体
    const steps = Math.floor(H * 1.8);
    for (let i = 0; i < steps; i++) {
      const t = 0.4 + (0.59 * i) / steps + (rng() - 0.5) * 0.02;
      const base = polyAt(pts, t);
      const nb = rng() < 0.55 ? 2 : 1;
      for (let j = 0; j < nb; j++) {
        const a = rng() * TAU;
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        const bl = (0.45 + rng() * 0.7) * (1 - (t - 0.4) * 0.5);
        const c = [base[0] + dx * bl * 0.5, base[1] + bl * 0.22, base[2] + dz * bl * 0.5];
        const end = [base[0] + dx * bl, base[1] + bl * 0.12 - bl * 0.3, base[2] + dz * bl];
        if (d < 32) B.tubeBezier(base, c, end, 0.006, 0.002, tree, rng(), 0, 2, 4);
        for (const s of [0.5, 1]) {
          const P = qpoint(base, c, end, s);
          sites.push({ x: P[0], y: P[1], z: P[2], d: [dx, -0.3, dz], outer: s > 0.9 });
        }
      }
    }
    const wEff = ((S.leaf.w[0] + S.leaf.w[1]) / 2) * S.leaf.aspect * 0.55;
    if (level === 0) {
      // 近景竹：枝梢外节放成簇弯曲单片叶，内侧节用叶簇卡维持成串的叶幕
      const nLeaf = Math.max(1, Math.round(S.leavesPerCluster * Math.max(k, 0.6)));
      for (const s of sites) {
        if (s.outer) emitLeafCluster(B, rng, S, crown, tree, s, nLeaf, S.leafFlex, (r) => leafColor(S, hue, r, 12), 'bamboo');
        else emitCard(B, rng, S, crown, s, wEff * 3.2, S.clusterAspect, 0, leafColor(S, hue, rng, 12), tree);
      }
    } else {
      const countMul = level === 2 ? 0.7 : 1;
      const size = wEff * (level === 2 ? 4.8 : 3.6);
      emitCardsDense(B, rng, S, crown, sites, 105 * k * countMul, size, S.clusterAspect, level === 2 ? 1 : 0, (r) => leafColor(S, hue, r, 12), tree);
    }
  }
}

function pine(B, rng, S, q, tier) {
  for (const p of scatter(rng, S, HEROES)) {
    const d = Math.hypot(p.x, p.z);
    const k = lodOf(d) * q;
    const level = tier === 'high' ? lodTier(d) : d < 32 ? 1 : 2;
    const y = groundY(p.x, p.z);
    const H = 13 + rng() * 9;
    const r = 0.17 + rng() * 0.17;
    const tree = { x: p.x, y, z: p.z, h: H };
    B.trees.push(tree);
    const { top, pts } = trunkCurve(B, rng, tree, p, y, H, r, 0.03, 0.9);
    tree.crown = { x: tree.x, y: y + H * 0.7, z: tree.z, r: 2.4 };
    const crown = tree.crown;
    const hue = lerp(S.leaf.hue[0], S.leaf.hue[1], rng());
    const sites = [];
    const h0 = H * (0.36 + rng() * 0.12);
    for (let hw = h0; hw < H * 0.97; hw += 0.7 + rng() * 0.35) {
      const levelT = (hw - h0) / (H - h0);
      const base = polyAt(pts, hw / H);
      const nb = 3 + Math.floor(rng() * 3);
      const a0 = rng() * TAU;
      for (let i = 0; i < nb; i++) {
        const a = a0 + (i / nb) * TAU + (rng() - 0.5) * 0.5;
        const L = (0.7 + 2.9 * Math.pow(1 - levelT, 0.8)) * (0.8 + rng() * 0.4);
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        // 两段贝塞尔：先微垂后上扬
        const droop = -0.28 + 0.5 * levelT;
        const m = [base[0] + dx * L * 0.5, base[1] + droop * L * 0.55, base[2] + dz * L * 0.5];
        const end = [base[0] + dx * L, base[1] + (droop + 0.22) * L, base[2] + dz * L];
        const c1 = [base[0] + dx * L * 0.25, base[1] + droop * L * 0.3, base[2] + dz * L * 0.25];
        const c2 = [base[0] + dx * L * 0.78, base[1] + droop * L * 0.6 + L * 0.05, base[2] + dz * L * 0.78];
        const r0 = 0.028 + 0.035 * (1 - levelT);
        B.tubeChain([[base, c1, m], [m, c2, end]], r0, r0 * 0.65, 0.01, tree, rng(), 0, 3, 5);
        const nc = Math.max(2, Math.round((2 + L * 1.6) * (d < 32 ? 1 : 0.6)));
        for (let j = 0; j < nc; j++) {
          const s = 0.3 + (0.7 * j) / Math.max(1, nc - 1) + (rng() - 0.5) * 0.08;
          const P = qpoint(base, c2, end, clamp(s, 0, 1));
          sites.push({ x: P[0], y: P[1] + 0.08, z: P[2], d: [dx, droop + 0.2, dz] });
        }
      }
    }
    // 树顶额外的针叶簇
    for (let j = 0; j < 7; j++) {
      const a = (j / 7) * TAU + rng() * 0.4;
      const rr = 0.15 + rng() * 0.4;
      sites.push({ x: top[0] + Math.cos(a) * rr, y: top[1] - 0.2 + rng() * 0.5, z: top[2] + Math.sin(a) * rr, d: [Math.cos(a) * 0.6, 0.8, Math.sin(a) * 0.6] });
    }
    if (level === 0) {
      for (const s of sites) emitPineNeedles(B, rng, S, crown, s, 0, 1, hue, tree);
    } else {
      const countMul = level === 2 ? 0.7 : 1;
      const sizeMul = level === 2 ? 1.85 : 1.4;
      emitCardsDense(B, rng, S, crown, sites, sites.length * k * countMul * 0.85, 0.725 * sizeMul, S.clusterAspect, level === 2 ? 1 : 0, (r) => leafColor(S, hue, r, 12), tree);
    }
  }
}

// 枫树与阔叶树共用：主干在 40–48% 高度分出上扬曲枝，二级小枝与细枝撑起叶簇
function crownTree(B, rng, S, q, tier, p, o) {
  const d = Math.hypot(p.x, p.z);
  const k = lodOf(d) * q;
  const level = tier === 'high' ? lodTier(d) : d < 32 ? 1 : 2;
  const y = groundY(p.x, p.z);
  const H = o.h[0] + rng() * (o.h[1] - o.h[0]);
  const r = o.r[0] + rng() * (o.r[1] - o.r[0]);
  const forkH = H * (0.4 + rng() * 0.08);
  const fx = p.x + (rng() - 0.5) * 0.6;
  const fz = p.z + (rng() - 0.5) * 0.6;
  const tree = { x: p.x, y, z: p.z, h: H };
  B.trees.push(tree);
  // 主干两段到分叉点
  const a0 = [p.x, y - 0.5, p.z];
  const F = [fx, y + forkH, fz];
  const bendX = (rng() - 0.5) * 0.5;
  const bendZ = (rng() - 0.5) * 0.5;
  const mid = [lerp(a0[0], F[0], 0.5) + bendX, lerp(a0[1], F[1], 0.5), lerp(a0[2], F[2], 0.5) + bendZ];
  const cA = [a0[0] - bendX, a0[1] + forkH * 0.25, a0[2] - bendZ];
  const cB = [F[0] + bendX * 0.5, lerp(mid[1], F[1], 0.6), F[2] + bendZ * 0.5];
  B.tubeChain([[a0, cA, mid], [mid, cB, F]], r, r * 0.82, r * 0.62, tree, rng(), 0.6, 4, 7);

  const rx = o.rx[0] + rng() * (o.rx[1] - o.rx[0]);
  const ry = (H - forkH) * 0.95;
  const ccx = F[0];
  const ccy = F[1] + ry * 0.45;
  const ccz = F[2];
  tree.crown = { x: ccx, y: ccy, z: ccz, r: rx };
  const crown = tree.crown;
  const hue = o.hue(rng);
  const colorFn = (rr) => o.color(S, hue, rr);

  const twigSites = [];
  const branchSites = [];
  const nb = o.nb[0] + Math.floor(rng() * (o.nb[1] - o.nb[0] + 1));
  const az0 = rng() * TAU;
  for (let i = 0; i < nb; i++) {
    const a = az0 + (i / nb) * TAU + (rng() - 0.5) * 0.55;
    const el = lerp(o.el[0], o.el[1], rng());
    const L = rx * lerp(o.len[0], o.len[1], rng());
    const dx = Math.cos(a) * Math.cos(el);
    const dy = Math.sin(el);
    const dz = Math.sin(a) * Math.cos(el);
    const E = [F[0] + dx * L, F[1] + dy * L, F[2] + dz * L];
    const C = [F[0] + dx * L * 0.42, F[1] + dy * L * 0.3 + L * 0.08, F[2] + dz * L * 0.42];
    B.tubeBezier(F, C, E, r * 0.44, r * 0.16, tree, rng(), 0, 4, 5);
    for (const t of [0.35, 0.65, 0.88, 1]) {
      const P = qpoint(F, C, E, t);
      const D = qdir(F, C, E, t);
      branchSites.push({ x: P[0], y: P[1], z: P[2], d: D, major: t === 1 });
    }
    for (let j = 0; j < 2; j++) {
      const tSub = j === 0 ? 0.55 + rng() * 0.15 : 1;
      const S0 = qpoint(F, C, E, tSub);
      const a2 = a + (rng() - 0.5) * 1.9;
      const el2 = clamp(el + (rng() - 0.5) * 0.7 - o.droop * 0.3, -0.35, 1.4);
      const L2 = L * (0.45 + rng() * 0.3);
      const D2 = [Math.cos(a2) * Math.cos(el2), Math.sin(el2), Math.sin(a2) * Math.cos(el2)];
      const E2 = [S0[0] + D2[0] * L2, S0[1] + D2[1] * L2, S0[2] + D2[2] * L2];
      const C2 = [S0[0] + D2[0] * L2 * 0.45, S0[1] + D2[1] * L2 * 0.5 + L2 * 0.1, S0[2] + D2[2] * L2 * 0.45];
      B.tubeBezier(S0, C2, E2, r * 0.2, r * 0.07, tree, rng(), 0, 3, 5);
      branchSites.push({ x: E2[0], y: E2[1], z: E2[2], d: qdir(S0, C2, E2, 1), major: false });
      // 沿小枝中段的补充锚点
      for (const t of [0.25, 0.5, 0.75]) {
        const P = qpoint(S0, C2, E2, t);
        branchSites.push({ x: P[0], y: P[1], z: P[2], d: qdir(S0, C2, E2, t), extra: true });
      }
      if (d < 32) {
        for (const ts of [0.45, 0.85]) {
          const T0 = qpoint(S0, C2, E2, ts);
          const a3 = a2 + (rng() - 0.5) * 2.1;
          const el3 = el2 + (rng() - 0.5) * 0.85 - o.droop * 0.2;
          const L3 = L2 * (0.38 + rng() * 0.24);
          const D3 = [Math.cos(a3) * Math.cos(el3), Math.sin(el3), Math.sin(a3) * Math.cos(el3)];
          const E3 = [T0[0] + D3[0] * L3, T0[1] + D3[1] * L3, T0[2] + D3[2] * L3];
          const C3 = [T0[0] + D3[0] * L3 * 0.5, T0[1] + D3[1] * L3 * 0.42 + L3 * 0.08, T0[2] + D3[2] * L3 * 0.5];
          B.tubeBezier(T0, C3, E3, 0.024, 0.006, tree, rng(), 0, 2, 4);
          const tsList = level === 0 ? [0.4, 0.75, 1] : [0.6, 1];
          for (const tt of tsList) {
            const P = qpoint(T0, C3, E3, tt);
            twigSites.push({ x: P[0], y: P[1], z: P[2], d: qdir(T0, C3, E3, tt) });
          }
        }
      }
    }
  }
  // 叶簇锚点：细枝/小枝梢为主，另加枝上节点与约 25% 沿小枝中段的补充簇
  let sites;
  if (d < 32) {
    sites = twigSites.concat(branchSites.filter((s) => s.major || !s.extra || rng() < 0.4));
  } else {
    sites = branchSites;
  }

  const wMean = (S.leaf.w[0] + S.leaf.w[1]) / 2;
  if (level === 0) {
    const nLeaf = Math.max(1, Math.round(S.leavesPerCluster * k));
    for (const s of sites) emitLeafCluster(B, rng, S, crown, tree, s, nLeaf, S.leafFlex, colorFn, o.style);
    // 树冠内层铺 D1 叶簇卡形成浓密体积，外层细枝梢保留弯曲单片叶
    emitCardsDense(B, rng, S, crown, sites, o.cardBudget * 0.85 * Math.min(1.2, k), wMean * 4.6, S.clusterAspect, 0, colorFn, tree);
  } else {
    const countMul = level === 2 ? 0.7 : 1;
    const size = wMean * (level === 2 ? 5.5 : 4.2);
    emitCardsDense(B, rng, S, crown, sites, o.cardBudget * k * countMul, size, S.clusterAspect, level === 2 ? 1 : 0, colorFn, tree);
  }
}

const MAPLE_HUES = [8, 18, 28, 40];
function maple(B, rng, S, q, tier) {
  const o = {
    h: [8.5, 13.5],
    r: [0.2, 0.38],
    rx: [2.7, 4.3],
    nb: [3, 5],
    el: [0.5, 1.05],
    len: [0.8, 1.15],
    droop: 0.25,
    cardBudget: 250,
    style: 'maple',
    hue: (r) => MAPLE_HUES[Math.floor(r() * MAPLE_HUES.length)] + r() * 8,
    color: (sp, h, r) => (r() < 0.07 ? hslToLinear(62 + r() * 14, 0.6, 0.44) : leafColor(sp, h, r, 16)),
  };
  for (const p of scatter(rng, S, HEROES)) crownTree(B, rng, S, q, tier, p, o);
}

function broadleaf(B, rng, S, q, tier) {
  const o = {
    h: [10, 16],
    r: [0.26, 0.48],
    rx: [3.6, 5.6],
    nb: [4, 6],
    el: [0.28, 0.85],
    len: [0.85, 1.2],
    droop: 0.45,
    cardBudget: 230,
    style: 'broadleaf',
    hue: (r) => lerp(S.leaf.hue[0], S.leaf.hue[1], r()),
    color: (sp, h, r) => leafColor(sp, h, r, 18),
  };
  for (const p of scatter(rng, S, HEROES)) crownTree(B, rng, S, q, tier, p, o);
}

function birch(B, rng, S, q, tier) {
  for (const p of scatter(rng, S, HEROES)) {
    const d = Math.hypot(p.x, p.z);
    const k = lodOf(d) * q;
    const level = tier === 'high' ? lodTier(d) : d < 32 ? 1 : 2;
    const y = groundY(p.x, p.z);
    const H = 9 + rng() * 6;
    const r = 0.09 + rng() * 0.08;
    const tree = { x: p.x, y, z: p.z, h: H };
    B.trees.push(tree);
    const { pts } = trunkCurve(B, rng, tree, p, y, H, r, 0.02, 1.2);
    const crown = { x: p.x, y: y + H * 0.66, z: p.z, r: 1.9 };
    tree.crown = crown;
    const hue = lerp(56, 80, rng());
    const sites = [];
    const nb = 12 + Math.floor(rng() * 5);
    for (let i = 0; i < nb; i++) {
      const t = 0.32 + 0.64 * ((i + rng()) / nb);
      const base = polyAt(pts, t);
      const a = rng() * TAU;
      const L = (1.7 + rng() * 1.6) * (1 - 0.5 * t);
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      // 拱形下垂枝：中点上扬、末端下垂
      const c = [base[0] + dx * L * 0.55, base[1] + L * 0.5, base[2] + dz * L * 0.55];
      const end = [base[0] + dx * L, base[1] + L * 0.12, base[2] + dz * L];
      B.tubeBezier(base, c, end, 0.032, 0.006, tree, rng(), 0, 4, 4);
      const nSub = level === 0 ? 6 : 5;
      for (let j = 0; j < nSub; j++) {
        const s = 0.22 + (0.78 * (j + rng() * 0.5)) / nSub;
        const P = qpoint(base, c, end, clamp(s, 0, 1));
        const D = qdir(base, c, end, clamp(s, 0, 1));
        sites.push({ x: P[0], y: P[1], z: P[2], d: D });
      }
    }
    const wMean = (S.leaf.w[0] + S.leaf.w[1]) / 2;
    if (level === 0) {
      const nLeaf = Math.max(1, Math.round(S.leavesPerCluster * k));
      for (const s of sites) emitLeafCluster(B, rng, S, crown, tree, s, nLeaf, S.leafFlex, (r) => leafColor(S, hue, r, 14), 'birch');
      emitCardsDense(B, rng, S, crown, sites, sites.length * 0.5, wMean * 4.4, S.clusterAspect, 0, (r) => leafColor(S, hue, r, 14), tree);
    } else {
      const countMul = level === 2 ? 0.7 : 1;
      const size = wMean * (level === 2 ? 5.6 : 4.4);
      emitCardsDense(B, rng, S, crown, sites, 110 * k * countMul, size, S.clusterAspect, level === 2 ? 1 : 0, (r) => leafColor(S, hue, r, 14), tree);
    }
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
    B.litterLeaf(x, y, z, Math.cos(yaw) * tilt, 1, Math.sin(yaw) * tilt, -Math.sin(yaw), (rng() - 0.5) * 0.2, Math.cos(yaw), lerp(S.leaf.w[0], S.leaf.w[1], rng()), rng(), 0.6, 0, col, LITTER_TREE);
  }
}

/** 生成一片森林。q 为细节系数（画质档位），tier 决定叶片 LOD 与细枝级别。 */
export function buildForest(speciesId, q = 1, water = false, tier = 'high') {
  const S = SPECIES[speciesId];
  const rng = mulberry32(hashString(speciesId) + 11);
  const B = new Builder();
  BUILDERS[speciesId](B, rng, S, q, tier);
  litter(B, rng, S, q, water);
  return B.finish();
}
