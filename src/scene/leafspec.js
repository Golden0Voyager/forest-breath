// 纯叶形与叶簇喷雾规格：不含 Three / DOM 依赖，textures.js 与 forest.js 共用的唯一真源。
// 约定：
// - LEAF_PRIMITIVES 为 [0,1] 单位画布坐标折线原语（polyPath），'body' 为闭合填充轮廓，'vein'/'stem' 为线。
// - LEAF_BBOX 由 'body' 点列精确取 min/max。
// - clusterSpec 的 leaves[i].span = 画叶宽度占卡片世界宽 size 的比例（松为针束扇宽占比），
//   bladeRatio = 画叶长宽比（松为针长/针束扇宽），因此卡上画叶物理宽严格为 size*span、长为 size*span*bladeRatio。

import { mulberry32 } from '../audio/buffers.js';

const DEG = Math.PI / 180;

export const CARD_ASPECT = { bamboo: 0.9, pine: 1.0, maple: 1.05, birch: 1.25, broadleaf: 1.1 };
export const BLADE_RATIO = { maple: 0.96, birch: 1.55, bamboo: 6.8, broadleaf: 1.75, pine: 1.0 };

const TARGET_BODY_BOX = {
  maple: { w: 0.88, h: 0.84 },
  birch: { w: 0.68, h: 0.94 },
  bamboo: { w: 0.52, h: 0.95 },
  broadleaf: { w: 0.68, h: 0.93 },
  pine: { w: 0.8, h: 0.88 },
};

const TARGET_D0_BLADE_W = {
  maple: [0.115, 0.155],
  birch: [0.036, 0.05],
  bamboo: [0.018, 0.025],
  broadleaf: [0.075, 0.105],
};

const TARGET_SPAN = { maple: 0.14, birch: 0.042, bamboo: 0.022, broadleaf: 0.08, pine: 0.088 };
const SPAN_RANGE = { maple: [0.145, 0.175], birch: [0.056, 0.068], bamboo: [0.026, 0.032], broadleaf: [0.08, 0.09], pine: [0.105, 0.125] };
const SPRAY_BLADE_RATIO = { maple: [0.92, 1.0], birch: [1.45, 1.6], bamboo: [5.9, 6.9], broadleaf: [1.6, 1.8], pine: [1.95, 2.25] };
// 细枝锚点横向展布收窄系数：让喷雾原始枝框纵横比贴合卡窗（高度铺满而不压成横向扁片），叶片自身形状不变
const SHOOT_SPREAD = { maple: 0.65, birch: 0.5, bamboo: 0.7, pine: 0.68, broadleaf: 0.62 };

function cubic(p0, p1, p2, p3, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return out;
}

function polyline(pts, role = 'body', extra = {}) {
  return { op: 'polyPath', role, closed: role === 'body', pts, ...extra };
}

function rawMaple() {
  // 经典掌状 5 裂枫叶：宽阔三角形裂片（肩部 ±0.38*span 处半径 0.86R）、U 形裂口、裂尖小锯齿
  const J = [0, -0.05];
  const P = (deg, r) => [J[0] + r * Math.sin(deg * DEG), J[1] + r * Math.cos(deg * DEG)];
  const lobes = [
    { a: -104, r: 0.36, span: 40 },
    { a: -56, r: 0.64, span: 45 },
    { a: 0, r: 0.8, span: 50 },
    { a: 56, r: 0.64, span: 45 },
    { a: 104, r: 0.36, span: 40 },
  ];
  // 裂片间谷深比例：中央深裂但不断裂成细针（谷半径约 0.30–0.34 相对总长 0.8）
  const valleys = [0.3, 0.32, 0.32, 0.3];
  const outline = [];
  // 左外基角起点（左小裂外侧）
  outline.push(P(lobes[0].a - 0.5 * lobes[0].span, valleys[0] * 0.95));
  lobes.forEach((L, i) => {
    const vPrev = i === 0 ? valleys[0] * 0.95 : valleys[i - 1];
    const vNext = i === lobes.length - 1 ? valleys[valleys.length - 1] * 0.95 : valleys[i];
    const s = L.span;
    const r = L.r;
    // 从谷到肩到齿尖的宽阔裂片轮廓点列
    outline.push(P(L.a - 0.5 * s, vPrev));
    outline.push(P(L.a - 0.39 * s, r * 0.72));
    outline.push(P(L.a - 0.32 * s, r * 0.82));
    outline.push(P(L.a - 0.27 * s, r * 0.79)); // 小齿凹
    outline.push(P(L.a - 0.21 * s, r * 0.9)); // 小齿尖
    outline.push(P(L.a - 0.12 * s, r * 0.93));
    outline.push(P(L.a, r)); // 主裂尖
    outline.push(P(L.a + 0.12 * s, r * 0.93));
    outline.push(P(L.a + 0.21 * s, r * 0.9));
    outline.push(P(L.a + 0.27 * s, r * 0.79));
    outline.push(P(L.a + 0.32 * s, r * 0.82));
    outline.push(P(L.a + 0.39 * s, r * 0.72));
    outline.push(P(L.a + 0.5 * s, vNext));
  });
  const prims = [polyline(outline, 'body')];
  for (const L of lobes) {
    prims.push(polyline([J, P(L.a, L.r * 0.9)], 'vein', { width: 0.012 }));
    for (const f of [0.42, 0.64]) {
      const base = P(L.a, L.r * f);
      const sideLen = L.r * (0.26 - f * 0.1);
      for (const sg of [-1, 1]) {
        const tip = P(L.a + sg * 24, L.r * f + sideLen);
        prims.push(polyline([base, tip], 'vein', { width: 0.006 }));
      }
    }
  }
  prims.push(polyline([[J[0], J[1] + 0.02], [0, -0.2]], 'stem', { width: 0.018 }));
  return prims;
}

function rawOvate({ sharp, teeth, veins, basalRound = 0.2 }) {
  const n = teeth ? 28 : 36;
  const w = (t) => Math.pow(Math.sin(Math.PI * Math.pow(t, sharp)), 0.82) * (basalRound + (1 - basalRound) * Math.min(1, t * 3));
  const right = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const k = teeth ? (i % 2 === 1 ? 1.0 : 0.95) : 1.0;
    right.push([w(t) * k, t]);
  }
  const outline = [...right.map(([x, y]) => [x, y]), ...right.slice(1, -1).reverse().map(([x, y]) => [-x, y])];
  const prims = [polyline(outline, 'body')];
  prims.push(polyline([[0, 0.015], [0, 0.985]], 'vein', { width: 0.013 }));
  for (let i = 0; i < veins; i++) {
    const t = 0.1 + (0.72 * i) / veins;
    const y = t;
    const ww = w(t) * 0.9;
    for (const sgn of [-1, 1]) {
      prims.push(polyline([[0, y], [sgn * ww * 0.48, y + 0.06], [sgn * ww, y + 0.16]], 'vein', { width: 0.007 }));
      if (i % 2 === 0) prims.push(polyline([[0, y + 0.03], [sgn * ww * 0.6, y + 0.08], [sgn * ww * 0.78, y + 0.12]], 'vein', { width: 0.0045 }));
    }
  }
  prims.push(polyline([[0, 0.005], [0, -0.04]], 'stem', { width: 0.014 }));
  return prims;
}

function rawBamboo() {
  // 狭长披针叶：叶尖在 +y (0.5)，基部在 -y (-0.5)，横向往两侧弓出
  const tip = [0, 0.5];
  const base = [0, -0.5];
  const left = cubic(tip, [-0.34, 0.28], [-0.34, -0.2], base, 28);
  const right = cubic(base, [0.34, -0.2], [0.34, 0.28], tip, 28).slice(1, -1);
  const outline = [...left, ...right];
  const prims = [polyline(outline, 'body')];
  prims.push(polyline([[0, -0.49], [0, 0.49]], 'vein', { width: 0.012 }));
  for (const off of [-0.13, 0.13]) {
    prims.push(polyline([[0, -0.44], [off * 2.2, -0.1], [off * 2.0, 0.22], [0, 0.45]], 'vein', { width: 0.006 }));
  }
  prims.push(polyline([[0, -0.5], [0, -0.54]], 'stem', { width: 0.012 }));
  return prims;
}

function rawPineFascicle() {
  // 松针束小枝单元：一条细枝轴两侧交替着生 20 根细长微弯松针（针与针留宽空气缝，细长比 >30，绝不焊成掌状阔叶）。
  // 角度下宽上收：下部针向外横展，上部针朝枝梢斜上合拢，与真实松梢生长形态一致。
  const prims = [];
  const nSide = 10;
  const yStart = -0.4;
  const yEnd = 0.12;
  const makeNeedle = (bx, by, ang, len, w0, bend) => {
    const ux = Math.sin(ang), uy = Math.cos(ang);
    const px = -uy, py = ux;
    const P = (f, off) => [bx + ux * len * f + px * (off + bend * f * f), by + uy * len * f + py * (off + bend * f * f)];
    return [P(0, w0), P(0.5, w0 * 0.72), P(0.86, w0 * 0.3), P(1, 0), P(0.86, -w0 * 0.3), P(0.5, -w0 * 0.72), P(0, -w0)];
  };
  for (const sg of [-1, 1]) {
    for (let i = 0; i < nSide; i++) {
      const t = i / (nSide - 1);
      const y0 = yStart + (yEnd - yStart) * t + (sg > 0 ? 0.025 : 0);
      const ang = sg * (66 + (34 - 66) * t) * DEG;
      const len = 0.52 + (0.66 - 0.52) * Math.sin(Math.PI * (0.15 + 0.7 * t));
      prims.push(polyline(makeNeedle(sg * 0.008, y0, ang, len, 0.011, sg * 0.04), 'body'));
    }
  }
  prims.push(polyline([[0, -0.43], [0, 0.17]], 'stem', { width: 0.018 }));
  return prims;
}

const BUILDERS = {
  maple: rawMaple,
  birch: () => rawOvate({ sharp: 0.62, teeth: true, veins: 7 }),
  bamboo: rawBamboo,
  broadleaf: () => rawOvate({ sharp: 0.78, teeth: false, veins: 8, basalRound: 0.12 }),
  pine: rawPineFascicle,
};

function buildLeafSpec(shape) {
  const prims = BUILDERS[shape]();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of prims) {
    if (p.role !== 'body') continue;
    for (const [x, y] of p.pts) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  const rawW = maxX - minX;
  const rawH = maxY - minY;
  const target = TARGET_BODY_BOX[shape];
  const sx = target.w / rawW;
  const sy = target.h / rawH;
  const tx = 0.5 - target.w / 2 - minX * sx;
  const ty = 0.5 - target.h / 2 - minY * sy;
  const mapPt = ([x, y]) => [x * sx + tx, y * sy + ty];
  const normPrims = prims.map((p) => ({
    op: 'polyPath',
    role: p.role,
    closed: p.closed,
    pts: p.pts.map(mapPt),
    width: p.width ? p.width * (sx + sy) * 0.5 : undefined,
  }));
  return { prims: normPrims, bbox: { x0: 0.5 - target.w / 2, y0: 0.5 - target.h / 2, x1: 0.5 + target.w / 2, y1: 0.5 + target.h / 2, w: target.w, h: target.h, cx: 0.5, cy: 0.5 } };
}

const leafSpecs = {};
for (const s of Object.keys(BUILDERS)) leafSpecs[s] = buildLeafSpec(s);

export const LEAF_BBOX = Object.fromEntries(Object.entries(leafSpecs).map(([k, v]) => [k, v.bbox]));

export function LEAF_PRIMITIVES(shape) {
  return leafSpecs[shape].prims;
}

export const D0_QUAD = Object.fromEntries(
  Object.keys(BUILDERS).map((s) => {
    if (s === 'pine') return [s, { w: [0.42, 0.58], aspect: 1.0 }];
    const bb = LEAF_BBOX[s];
    const bw = TARGET_D0_BLADE_W[s];
    return [s, { w: [bw[0] / bb.w, bw[1] / bb.w], aspect: (BLADE_RATIO[s] * bb.w) / bb.h }];
  }),
);

// ---------- 叶簇喷雾布局 ----------

const clusterCache = new Map();

const hashSeed = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

function makeLeaf(physicalX, physicalY, rot, span, bladeRatio, rng, depth, aspect) {
  return {
    x: physicalX,
    y: physicalY / aspect,
    rot,
    span,
    bladeRatio,
    tiltX: (rng() - 0.5) * 0.56,
    tiltY: (rng() - 0.5) * 0.42,
    _depth: depth,
  };
}

// 纯相似变换铺满窗口：先算叶与细枝整体包围盒中心平移到窗口中心，再按同一比例 k 同时缩放位置与 span（保持枝叶相对角度、间距与附着完全不变），
// 精确解线性约束使所有旋转叶外接盒与细枝端点恰好落在 ±0.494 内，避免原点在根部时缩放把整团压在中下部棉球化。
function fitSprayToWindow(twigsPhys, leaves, aspect) {
  const items = [];
  for (const l of leaves) {
    const c = Math.abs(Math.cos(l.rot)), sn = Math.abs(Math.sin(l.rot));
    const hx = 0.5 * (c * l.span + sn * l.span * l.bladeRatio);
    const hy = (0.5 * (sn * l.span + c * l.span * l.bladeRatio)) / aspect;
    items.push({ x: l.x, y: l.y, rx: hx, ry: hy });
  }
  const twItems = twigsPhys.map((t) => {
    const mW = Math.max(0.004, t.w * 0.65);
    const mY = mW / aspect;
    return {
      x0: t.x0, y0: t.y0 / aspect, x1: t.x1, y1: t.y1 / aspect, mX: mW, mY,
      w: t.w,
    };
  });
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const it of items) {
    minX = Math.min(minX, it.x - it.rx); maxX = Math.max(maxX, it.x + it.rx);
    minY = Math.min(minY, it.y - it.ry); maxY = Math.max(maxY, it.y + it.ry);
  }
  for (const t of twItems) {
    minX = Math.min(minX, t.x0 - t.mX, t.x1 - t.mX); maxX = Math.max(maxX, t.x0 + t.mX, t.x1 + t.mX);
    minY = Math.min(minY, t.y0 - t.mY, t.y1 - t.mY); maxY = Math.max(maxY, t.y0 + t.mY, t.y1 + t.mY);
  }
  const bcx = (minX + maxX) * 0.5;
  const bcy = (minY + maxY) * 0.5;
  let k = 1.25;
  for (const it of items) {
    k = Math.min(k, 0.48 / Math.max(1e-6, Math.abs(it.x - bcx) + it.rx));
    k = Math.min(k, 0.48 / Math.max(1e-6, Math.abs(it.y - bcy) + it.ry));
  }
  for (const t of twItems) {
    k = Math.min(k, 0.48 / Math.max(1e-6, Math.abs(t.x0 - bcx) + t.mX));
    k = Math.min(k, 0.48 / Math.max(1e-6, Math.abs(t.x1 - bcx) + t.mX));
    k = Math.min(k, 0.48 / Math.max(1e-6, Math.abs(t.y0 - bcy) + t.mY));
    k = Math.min(k, 0.48 / Math.max(1e-6, Math.abs(t.y1 - bcy) + t.mY));
  }

  const outTwigs = twigsPhys.map((t, i) => {
    const tw = twItems[i];
    return {
      x0: (tw.x0 - bcx) * k,
      y0: (tw.y0 - bcy) * k,
      x1: (tw.x1 - bcx) * k,
      y1: (tw.y1 - bcy) * k,
      w: t.w * k,
    };
  });
  for (const l of leaves) {
    l.x = (l.x - bcx) * k;
    l.y = (l.y - bcy) * k;
    l.span = l.span * k;
  }
  return outTwigs;
}

function finalizeCluster(shape, twigsPhys, leaves, rng) {
  const aspect = CARD_ASPECT[shape];
  leaves.sort((a, b) => a._depth - b._depth);
  const n = leaves.length;
  for (let i = 0; i < n; i++) {
    const l = leaves[i];
    l.shade = 0.54 + (0.44 * i) / Math.max(1, n - 1);
    delete l._depth;
  }
  // twigsPhys 存的是物理坐标（x 为窗宽物理单位、y 为卡宽物理高度单位），在这里统一做一次 aspect 转换
  const twigs = fitSprayToWindow(twigsPhys, leaves, aspect);

  const du = 0.94 / Math.max(1, aspect);
  const dv = du * aspect;
  const crop = [0.5 - du / 2, 0.5 - dv / 2, du, dv];
  const meanSpan = leaves.reduce((a, l) => a + l.span, 0) / leaves.length;
  const targetSpan = TARGET_SPAN[shape];
  const baseCardW = targetSpan / meanSpan;
  return { twigs, leaves, crop, meanSpan, targetSpan, baseCardW };
}

function buildSprayGeneric(shape, rng, opts) {
  const aspect = CARD_ASPECT[shape];
  const spread = SHOOT_SPREAD[shape] ?? 1;
  const [s0, s1] = SPAN_RANGE[shape];
  const [b0, b1] = SPRAY_BLADE_RATIO[shape];
  const span = () => s0 + rng() * (s1 - s0);
  const br = () => b0 + rng() * (b1 - b0);
  const twigs = [];
  const leaves = [];
  const rootX = opts.rootX ?? 0;
  const rootY = -0.42 * aspect;

  // opts.shoots: [{ angle (相对竖直 +y 方向角，弧度), len (窗高比例长度), bend, subCount, leavesPerTwig }]
  for (const sh of opts.shoots) {
    // 主枝折线分 3 段微弯（横向相对 rootX 按 spread 收束，保证细枝端点与叶片附着同步收束不脱节）
    const segs = 3;
    const rawPts = [];
    let px = rootX + (sh.dx0 ?? 0) * aspect;
    let py = rootY + (sh.dy0 ?? 0) * aspect;
    let dir = sh.angle;
    rawPts.push([px, py]);
    for (let k = 1; k <= segs; k++) {
      dir += (sh.curve ?? 0) * (k / segs);
      const segLen = (sh.len * aspect) / segs;
      px += Math.sin(dir) * segLen;
      py += Math.cos(dir) * segLen;
      rawPts.push([px, py]);
    }
    const pts = rawPts.map(([rx, ry]) => [rootX + (rx - rootX) * spread, ry]);
    for (let k = 0; k < segs; k++) {
      twigs.push({ x0: pts[k][0], y0: pts[k][1], x1: pts[k + 1][0], y1: pts[k + 1][1], w: sh.w || 0.006 });
    }
    // 沿主枝布置互生或对生叶（全段 t∈[tStart,0.96] 覆盖内部空隙）
    const pairMode = sh.opposite;
    const nMain = sh.mainLeaves;
    for (let i = 0; i < nMain; i++) {
      const t = (sh.tStart ?? 0.18) + ((0.96 - (sh.tStart ?? 0.18)) * i) / Math.max(1, nMain - 1);
      const ft = t * segs;
      const si = Math.min(segs - 1, Math.floor(ft));
      const u = ft - si;
      const bx = pts[si][0] + (pts[si + 1][0] - pts[si][0]) * u;
      const by = pts[si][1] + (pts[si + 1][1] - pts[si][1]) * u;
      const branchAng = Math.atan2(pts[si + 1][0] - pts[si][0], pts[si + 1][1] - pts[si][1]); // 相对 +y 方向角
      if (pairMode) {
        for (const side of [-1, 1]) {
          const rot = branchAng + side * (0.68 + rng() * 0.38);
          leaves.push(makeLeaf(bx, by, rot, span(), br(), rng, rng(), aspect));
        }
      } else {
        const side = sh.altMode === 'fan' ? 0 : i % 2 === 0 ? 1 : -1;
        let rot;
        if (sh.altMode === 'fan') {
          // 竹扇形：由 sh.fanCenter 给出中心 rot 与扇宽
          const f = (i / Math.max(1, nMain - 1)) - 0.5;
          rot = sh.fanCenter + f * (sh.fanWidth ?? 1.8) + (rng() - 0.5) * 0.24;
        } else if (sh.altMode === 'pineFan') {
          // 松针束沿所在枝轴向前两侧扇形着生（叶尖朝外上方，不朝后指向根部）
          const f = (i / Math.max(1, nMain - 1)) - 0.5;
          rot = branchAng + f * (sh.fanWidth ?? 2.0) + (rng() - 0.5) * 0.26;
        } else {
          rot = branchAng + side * (0.62 + rng() * 0.42);
          if (sh.downward) rot = Math.PI + side * (0.25 + rng() * 0.45);
        }
        leaves.push(makeLeaf(bx, by, rot, span(), br(), rng, rng(), aspect));
      }
    }

    // 侧小枝从主枝向外分出，带小叶补齐枝间空隙
    for (let sIdx = 0; sIdx < sh.subCount; sIdx++) {
      const tS = 0.35 + (0.55 * (sIdx + 0.3 + rng() * 0.3)) / Math.max(1, sh.subCount);
      const ft = tS * segs;
      const si = Math.min(segs - 1, Math.floor(ft));
      const u = ft - si;
      const bx = pts[si][0] + (pts[si + 1][0] - pts[si][0]) * u;
      const by = pts[si][1] + (pts[si + 1][1] - pts[si][1]) * u;
      const branchAng = Math.atan2(pts[si + 1][0] - pts[si][0], pts[si + 1][1] - pts[si][1]);
      const side = sIdx % 2 === 0 ? 1 : -1;
      const subAng = branchAng + side * (0.6 + rng() * 0.35);
      const subLen = sh.subLen * aspect * (0.85 + rng() * 0.3);
      const ex = bx + Math.sin(subAng) * subLen * spread;
      const ey = by + Math.cos(subAng) * subLen;
      twigs.push({ x0: bx, y0: by, x1: ex, y1: ey, w: (sh.w || 0.006) * 0.7 });
      const nSub = sh.subLeaves;
      for (let j = 0; j < nSub; j++) {
        const uj = 0.25 + (0.7 * j) / Math.max(1, nSub - 1);
        const lx = bx + (ex - bx) * uj;
        const ly = by + (ey - by) * uj;
        if (pairMode) {
          for (const sd of [-1, 1]) leaves.push(makeLeaf(lx, ly, subAng + sd * (0.7 + rng() * 0.3), span(), br(), rng, rng(), aspect));
        } else {
          const sd = j % 2 === 0 ? 1 : -1;
          const rot = sh.downward ? Math.PI + sd * (0.2 + rng() * 0.5) : sh.altMode === 'fan' ? sh.fanCenter + ((j / Math.max(1, nSub - 1)) - 0.5) * (sh.fanWidth ?? 1.8) : sh.altMode === 'pineFan' ? subAng + ((j / Math.max(1, nSub - 1)) - 0.5) * (sh.fanWidth ?? 2.0) * 0.85 + (rng() - 0.5) * 0.24 : subAng + sd * (0.6 + rng() * 0.4);
          leaves.push(makeLeaf(lx, ly, rot, span(), br(), rng, rng(), aspect));
        }
      }
    }
  }
  return finalizeCluster(shape, twigs, leaves, rng);
}

function buildMapleSpray(rng) {
  return buildSprayGeneric('maple', rng, {
    shoots: [
      { angle: -0.72, len: 0.86, curve: -0.12, opposite: true, mainLeaves: 5, subCount: 2, subLeaves: 2, subLen: 0.24 },
      { angle: -0.32, len: 0.96, curve: 0.06, opposite: true, mainLeaves: 5, subCount: 2, subLeaves: 2, subLen: 0.22 },
      { angle: 0.06, len: 0.98, curve: 0.05, opposite: true, mainLeaves: 5, subCount: 2, subLeaves: 2, subLen: 0.22 },
      { angle: 0.42, len: 0.92, curve: 0.1, opposite: true, mainLeaves: 5, subCount: 2, subLeaves: 2, subLen: 0.22 },
      { angle: 0.82, len: 0.8, curve: 0.14, opposite: true, mainLeaves: 5, subCount: 2, subLeaves: 2, subLen: 0.22 },
    ],
  });
}

function buildBirchSpray(rng) {
  return buildSprayGeneric('birch', rng, {
    shoots: [
      { angle: -0.65, len: 0.7, curve: -0.25, dx0: -0.08, mainLeaves: 20, subCount: 3, subLeaves: 4, subLen: 0.2, downward: true },
      { angle: -0.28, len: 0.85, curve: -0.2, dx0: -0.04, mainLeaves: 20, subCount: 3, subLeaves: 4, subLen: 0.22, downward: true },
      { angle: 0.05, len: 0.88, curve: 0.12, dx0: 0.0, mainLeaves: 20, subCount: 3, subLeaves: 4, subLen: 0.22, downward: true },
      { angle: 0.36, len: 0.82, curve: 0.2, dx0: 0.04, mainLeaves: 20, subCount: 3, subLeaves: 4, subLen: 0.22, downward: true },
      { angle: 0.7, len: 0.68, curve: 0.24, dx0: 0.08, mainLeaves: 20, subCount: 3, subLeaves: 4, subLen: 0.2, downward: true },
    ],
  });
}

function buildBambooSpray(rng) {
  const shoots = [-0.72, -0.18, 0.32, 0.78].map((ang, i) => ({
    angle: ang,
    len: 1.02 - Math.abs(i - 1.5) * 0.06,
    curve: ang * 0.38,
    dx0: (i - 1.5) * 0.025,
    altMode: 'fan',
    mainLeaves: 7,
    subCount: 1,
    subLeaves: 3,
    subLen: 0.26,
    fanCenter: Math.PI + ang * 0.45,
    fanWidth: 1.25,
    tStart: 0.12,
  }));
  return buildSprayGeneric('bamboo', rng, { shoots });
}

function buildPineSpray(rng) {
  // 1 中央主梢 + 4 条向外辐射侧梢，针束沿各枝轴向前扇形着生，填满卡面不留大空角
  const cfg = [
    [-0.88, 0.76, -0.1, -0.03],
    [-0.46, 0.88, -0.05, -0.015],
    [-0.04, 0.94, 0.03, 0],
    [0.4, 0.88, 0.06, 0.015],
    [0.84, 0.76, 0.1, 0.03],
  ];
  return buildSprayGeneric('pine', rng, {
    shoots: cfg.map(([angle, len, curve, dx0]) => ({
      angle, len: len * 1.1, curve, dx0, mainLeaves: 8, subCount: 3, subLeaves: 2, subLen: 0.2, w: 0.007, altMode: 'pineFan', fanWidth: 2.0, tStart: 0.12,
    })),
  });
}

function buildBroadleafSpray(rng) {
  return buildSprayGeneric('broadleaf', rng, {
    shoots: [
      { angle: -0.75, len: 0.78, curve: -0.1, mainLeaves: 12, subCount: 3, subLeaves: 3, subLen: 0.22 },
      { angle: -0.34, len: 0.94, curve: -0.05, mainLeaves: 12, subCount: 3, subLeaves: 3, subLen: 0.22 },
      { angle: 0.04, len: 0.96, curve: 0.04, mainLeaves: 12, subCount: 3, subLeaves: 3, subLen: 0.22 },
      { angle: 0.4, len: 0.92, curve: 0.1, mainLeaves: 12, subCount: 3, subLeaves: 3, subLen: 0.22 },
      { angle: 0.8, len: 0.78, curve: 0.15, mainLeaves: 12, subCount: 3, subLeaves: 3, subLen: 0.22 },
    ],
  });
}

const CLUSTER_BUILDERS = {
  maple: buildMapleSpray,
  birch: buildBirchSpray,
  bamboo: buildBambooSpray,
  broadleaf: buildBroadleafSpray,
  pine: buildPineSpray,
};

export function clusterSpec(shape) {
  if (clusterCache.has(shape)) return clusterCache.get(shape);
  const rng = mulberry32(hashSeed(`cluster-v2:${shape}`));
  const spec = CLUSTER_BUILDERS[shape](rng);
  clusterCache.set(shape, spec);
  return spec;
}

export function baseCardWidth(shape) {
  return clusterSpec(shape).baseCardW;
}
