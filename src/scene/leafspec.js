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

const TARGET_SPAN = { maple: 0.12, birch: 0.042, bamboo: 0.021, broadleaf: 0.085, pine: 0.042 };
const SPAN_RANGE = { maple: [0.17, 0.21], birch: [0.088, 0.112], bamboo: [0.055, 0.068], broadleaf: [0.14, 0.17], pine: [0.085, 0.12] };
const SPRAY_BLADE_RATIO = { maple: [0.9, 1.0], birch: [1.45, 1.6], bamboo: [5.8, 6.8], broadleaf: [1.6, 1.8], pine: [2.6, 3.1] };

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
  const n = 36;
  const w = (t) => Math.pow(Math.sin(Math.PI * Math.pow(t, sharp)), 0.82) * (basalRound + (1 - basalRound) * Math.min(1, t * 3));
  const right = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const k = teeth ? (i % 2 === 1 ? 1.0 : 0.84) : 1.0;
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
  // 一个针叶束：基部小鞘点发出 5 根略弯渐细针，针为闭合窄多边形（无需描边宽度计算 bbox）
  const base = [0, -0.38];
  const prims = [];
  const angles = [-23, -11, 0, 11, 23];
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i] * DEG + (i % 2 ? 0.03 : -0.02);
    const len = 0.78 - Math.abs(angles[i]) * 0.004;
    const ux = Math.sin(a);
    const uy = Math.cos(a);
    const px = -uy;
    const py = ux;
    const w0 = 0.024;
    const left = [
      [base[0] + px * w0, base[1] + py * w0],
      [base[0] + ux * len * 0.45 + px * w0 * 0.8, base[1] + uy * len * 0.45 + py * w0 * 0.8],
      [base[0] + ux * len * 0.85 + px * w0 * 0.35, base[1] + uy * len * 0.85 + py * w0 * 0.35],
    ];
    const tip = [base[0] + ux * len, base[1] + uy * len];
    const rightEdge = [
      [base[0] + ux * len * 0.85 - px * w0 * 0.35, base[1] + uy * len * 0.85 - py * w0 * 0.35],
      [base[0] + ux * len * 0.45 - px * w0 * 0.8, base[1] + uy * len * 0.45 - py * w0 * 0.8],
      [base[0] - px * w0, base[1] - py * w0],
    ];
    prims.push(polyline([...left, tip, ...rightEdge], 'body'));
  }
  prims.push(polyline([[0, -0.42], [0, -0.32]], 'stem', { width: 0.05 }));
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

function fitPositions(leaves, aspect) {
  // 只平移/向中心缩放位置 (x, y)，绝不改 span 与 bladeRatio，使旋转外接盒落在 [-0.5,0.5] 窗口内
  let k = 1;
  for (let iter = 0; iter < 80; iter++) {
    let ok = true;
    for (const l of leaves) {
      const c = Math.abs(Math.cos(l.rot));
      const s = Math.abs(Math.sin(l.rot));
      const hx = 0.5 * (c * l.span + s * l.span * l.bladeRatio);
      const hy = (0.5 * (s * l.span + c * l.span * l.bladeRatio)) / aspect;
      if (Math.abs(l.x * k) + hx > 0.494 || Math.abs(l.y * k) + hy > 0.494) ok = false;
    }
    if (ok) break;
    k *= 0.95;
  }
  for (const l of leaves) {
    l.x = l.x * k;
    l.y = l.y * k;
  }
}

function makeLeaf(physicalX, physicalY, rot, span, bladeRatio, rng, depth, aspect) {
  return {
    x: physicalX,
    // y 存窗高分数（绘制时 py = cy_mid - y*H_win 精确还原物理高度坐标 physicalY）
    y: physicalY / aspect,
    rot,
    span,
    bladeRatio,
    tiltX: (rng() - 0.5) * 0.56,
    tiltY: (rng() - 0.5) * 0.42,
    _depth: depth,
  };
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
  const twigs = twigsPhys.map((t) => ({ x0: t.x0, y0: t.y0 / aspect, x1: t.x1, y1: t.y1 / aspect, w: t.w }));
  fitPositions(leaves, aspect);

  const du = 0.94 / Math.max(1, aspect);
  const dv = du * aspect;
  const crop = [0.5 - du / 2, 0.5 - dv / 2, du, dv];
  const meanSpan = leaves.reduce((a, l) => a + l.span, 0) / leaves.length;
  const targetSpan = TARGET_SPAN[shape];
  const baseCardW = targetSpan / meanSpan;
  return { twigs, leaves, crop, meanSpan, targetSpan, baseCardW };
}

function buildMapleSpray(rng) {
  const aspect = CARD_ASPECT.maple;
  const twigs = [];
  const leaves = [];
  const [s0, s1] = SPAN_RANGE.maple;
  const [b0, b1] = SPRAY_BLADE_RATIO.maple;
  const span = () => s0 + rng() * (s1 - s0);
  const br = () => b0 + rng() * (b1 - b0);

  // 主枝弧线（物理坐标，y 向上，单位卡宽）
  const mainPts = [[-0.08, -0.38 * aspect], [-0.05, -0.14 * aspect], [0.01, 0.12 * aspect], [0.04, 0.34 * aspect]];
  for (let i = 0; i < mainPts.length - 1; i++) twigs.push({ x0: mainPts[i][0], y0: mainPts[i][1], x1: mainPts[i + 1][0], y1: mainPts[i + 1][1], w: 0.009 - i * 0.0015 });

  // 对生叶序：主枝 5 对 + 2 条侧枝各 2 对 = 10 + 8 = 18 片
  const nodeAt = (seg, t) => {
    const a = mainPts[seg];
    const b = mainPts[seg + 1];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const nodes = [nodeAt(0, 0.35), nodeAt(0, 0.9), nodeAt(1, 0.45), nodeAt(1, 0.95), nodeAt(2, 0.5)];
  for (const [px, py] of nodes) {
    const baseAng = 0.72 + rng() * 0.28;
    for (const side of [-1, 1]) {
      const a = baseAng + (rng() - 0.5) * 0.2;
      const rot = side * a;
      const len = 0.19 * 0.95;
      leaves.push(makeLeaf(px + Math.sin(rot) * len * 0.42, py + Math.cos(rot) * len * 0.42, rot, span(), br(), rng, rng(), aspect));
    }
  }
  const laterals = [
    { from: [-0.05, -0.14 * aspect], to: [-0.33, 0.12 * aspect] },
    { from: [-0.03, 0.0], to: [0.34, 0.22 * aspect] },
    { from: [0.0, 0.14 * aspect], to: [-0.24, 0.32 * aspect] },
  ];
  for (const L of laterals) {
    twigs.push({ x0: L.from[0], y0: L.from[1], x1: L.to[0], y1: L.to[1], w: 0.007 });
    const sideOut = L.to[0] < L.from[0] ? -1 : 1;
    for (const tt of [0.42, 0.82]) {
      const px = L.from[0] + (L.to[0] - L.from[0]) * tt;
      const py = L.from[1] + (L.to[1] - L.from[1]) * tt;
      for (const sgn of [-1, 1]) {
        const rot = sideOut * (0.3 + rng() * 0.5) + sgn * 0.66;
        const len = 0.18;
        leaves.push(makeLeaf(px + Math.sin(rot) * len * 0.42, py + Math.cos(rot) * len * 0.42, rot, span(), br(), rng, rng(), aspect));
      }
    }
  }
  // 当前主枝 10 + 侧枝 12 = 22，再补顶部 2 对（4 片）凑 26 片
  const topNode = nodeAt(2, 0.92);
  for (const side of [-1, 1]) {
    const rot = side * (0.5 + rng() * 0.25);
    leaves.push(makeLeaf(topNode[0] + Math.sin(rot) * 0.06, topNode[1] + Math.cos(rot) * 0.06, rot, span(), br(), rng, rng(), aspect));
    leaves.push(makeLeaf(topNode[0] + Math.sin(rot) * 0.09, topNode[1] + Math.cos(rot) * 0.09 + 0.04, rot * 1.15, span(), br(), rng, rng(), aspect));
  }
  return finalizeCluster('maple', twigs, leaves, rng);
}

function buildBirchSpray(rng) {
  const aspect = CARD_ASPECT.birch;
  const twigs = [];
  const leaves = [];
  const [s0, s1] = SPAN_RANGE.birch;
  const [b0, b1] = SPRAY_BLADE_RATIO.birch;
  const span = () => s0 + rng() * (s1 - s0);
  const br = () => b0 + rng() * (b1 - b0);

  // 1 条拱形主枝 + 4 条下垂细枝；小叶互生交替排列
  twigs.push({ x0: -0.06, y0: 0.42 * aspect, x1: 0.04, y1: 0.36 * aspect, w: 0.008 });
  const branchlets = [
    { x0: -0.28, y0: 0.22 * aspect, x1: -0.34, y1: -0.2 * aspect, n: 6 },
    { x0: -0.16, y0: 0.28 * aspect, x1: -0.18, y1: -0.28 * aspect, n: 6 },
    { x0: -0.02, y0: 0.32 * aspect, x1: -0.03, y1: -0.3 * aspect, n: 6 },
    { x0: 0.12, y0: 0.3 * aspect, x1: 0.14, y1: -0.28 * aspect, n: 6 },
    { x0: 0.26, y0: 0.22 * aspect, x1: 0.33, y1: -0.2 * aspect, n: 6 },
    { x0: 0.03, y0: 0.38 * aspect, x1: 0.05, y1: -0.12 * aspect, n: 6 },
  ];
  for (const B of branchlets) {
    twigs.push({ x0: B.x0, y0: B.y0, x1: B.x1, y1: B.y1, w: 0.0055 });
    for (let j = 0; j < B.n; j++) {
      const t = 0.16 + (0.8 * j) / Math.max(1, B.n - 1);
      const px = B.x0 + (B.x1 - B.x0) * t;
      const py = B.y0 + (B.y1 - B.y0) * t;
      const side = j % 2 === 0 ? 1 : -1;
      const phi = 0.25 + rng() * 0.5;
      const rot = side > 0 ? Math.PI - phi : Math.PI + phi;
      const off = 0.036;
      const cx = px + Math.sin(rot) * off + side * 0.016;
      const cy = py + Math.cos(rot) * off;
      leaves.push(makeLeaf(cx, cy, rot, span(), br(), rng, rng(), aspect));
    }
  }
  return finalizeCluster('birch', twigs, leaves, rng);
}

function buildBambooSpray(rng) {
  const aspect = CARD_ASPECT.bamboo;
  const twigs = [];
  const leaves = [];
  const [s0, s1] = SPAN_RANGE.bamboo;
  const [b0, b1] = SPRAY_BLADE_RATIO.bamboo;
  const span = () => s0 + rng() * (s1 - s0);
  const br = () => b0 + rng() * (b1 - b0);

  // 4 条枝梢，每条枝梢一侧扇形下垂 9 片披针叶（4×9=36 片）形成丰满竹枝喷雾
  const origins = [[-0.07, 0.32 * aspect], [-0.02, 0.36 * aspect], [0.03, 0.34 * aspect], [0.08, 0.3 * aspect]];
  const tips = [[-0.34, 0.04 * aspect], [-0.11, -0.02 * aspect], [0.12, -0.02 * aspect], [0.34, 0.06 * aspect]];
  for (let b = 0; b < 4; b++) {
    const [ox, oy] = origins[b];
    const [tx, ty] = tips[b];
    const mx = (ox + tx) * 0.5;
    const my = (oy + ty) * 0.5 + 0.06 * aspect;
    twigs.push({ x0: ox, y0: oy, x1: mx, y1: my, w: 0.005 });
    twigs.push({ x0: mx, y0: my, x1: tx, y1: ty, w: 0.004 });
    for (let i = 0; i < 9; i++) {
      const t = 0.2 + (0.8 * i) / 8;
      const px = ox + (tx - ox) * t;
      const py = (oy + (ty - oy) * t) + Math.sin(t * Math.PI) * 0.04 * aspect;
      const a = ((i / 8) - 0.5) * 2.1 + (b - 1.5) * 0.16 + (rng() - 0.5) * 0.2;
      const rot = Math.PI + a;
      leaves.push(makeLeaf(px, py - 0.02, rot, span(), br(), rng, rng(), aspect));
    }
  }
  return finalizeCluster('bamboo', twigs, leaves, rng);
}

function buildBroadleafSpray(rng) {
  const aspect = CARD_ASPECT.broadleaf;
  const twigs = [];
  const leaves = [];
  const [s0, s1] = SPAN_RANGE.broadleaf;
  const [b0, b1] = SPRAY_BLADE_RATIO.broadleaf;
  const span = () => s0 + rng() * (s1 - s0);
  const br = () => b0 + rng() * (b1 - b0);

  const shoots = [
    { x0: -0.04, y0: -0.38 * aspect, x1: 0.02, y1: 0.36 * aspect, n: 10 },
    { x0: -0.02, y0: -0.1 * aspect, x1: -0.33, y1: 0.18 * aspect, n: 5 },
    { x0: 0.0, y0: 0.04 * aspect, x1: 0.33, y1: 0.28 * aspect, n: 5 },
    { x0: 0.01, y0: 0.18 * aspect, x1: -0.22, y1: 0.38 * aspect, n: 5 },
  ];
  // 8 + 4*3 = 20 片互生叶
  for (let s = 0; s < shoots.length; s++) {
    const sh = shoots[s];
    twigs.push({ x0: sh.x0, y0: sh.y0, x1: sh.x1, y1: sh.y1, w: s === 0 ? 0.008 : 0.006 });
    for (let j = 0; j < sh.n; j++) {
      const t = 0.2 + (0.78 * j) / Math.max(1, sh.n - 1);
      const px = sh.x0 + (sh.x1 - sh.x0) * t;
      const py = sh.y0 + (sh.y1 - sh.y0) * t;
      const side = j % 2 === 0 ? 1 : -1;
      const rot = side * (0.58 + rng() * 0.5) + (s === 0 ? 0 : (s === 1 ? -0.25 : s === 2 ? 0.25 : 0));
      const off = 0.075;
      leaves.push(makeLeaf(px + Math.sin(rot) * off, py + Math.cos(rot) * off, rot, span(), br(), rng, rng(), aspect));
    }
  }
  return finalizeCluster('broadleaf', twigs, leaves, rng);
}

function buildPineSpray(rng) {
  const aspect = CARD_ASPECT.pine;
  const twigs = [];
  const leaves = [];
  const [s0, s1] = SPAN_RANGE.pine;
  const [b0, b1] = SPRAY_BLADE_RATIO.pine;
  const span = () => s0 + rng() * (s1 - s0);
  const br = () => b0 + rng() * (b1 - b0);

  // 主枝轴 + 5 条短侧枝，针束沿枝两侧扇形着生（共 8 + 7 + 7? 固定 22 束）
  const mainA = [0, -0.38 * aspect];
  const mainB = [0.03, 0.38 * aspect];
  twigs.push({ x0: mainA[0], y0: mainA[1], x1: mainB[0], y1: mainB[1], w: 0.012 });
  const addFascicle = (px, py, dirAngle, jitter = 0.25) => {
    const rot = dirAngle + (rng() - 0.5) * jitter * 2;
    const len = 0.04;
    leaves.push(makeLeaf(px + Math.sin(rot) * len, py + Math.cos(rot) * len, rot, span(), br(), rng, rng(), aspect));
  };
  for (let i = 0; i < 10; i++) {
    const t = 0.1 + (0.82 * i) / 9;
    const px = mainA[0] + (mainB[0] - mainA[0]) * t;
    const py = mainA[1] + (mainB[1] - mainA[1]) * t;
    const side = i % 2 === 0 ? 1 : -1;
    addFascicle(px, py, side * (0.55 + rng() * 0.35));
  }
  const laterals = [
    { t: 0.26, side: -1 },
    { t: 0.34, side: 1 },
    { t: 0.54, side: -1 },
    { t: 0.62, side: 1 },
    { t: 0.8, side: -1 },
  ];
  for (const L of laterals) {
    const px = mainA[0] + (mainB[0] - mainA[0]) * L.t;
    const py = mainA[1] + (mainB[1] - mainA[1]) * L.t;
    const ang = L.side * (0.85 + rng() * 0.2);
    const len = 0.2 + rng() * 0.05;
    const ex = px + Math.sin(ang) * len;
    const ey = py + Math.cos(ang) * len;
    twigs.push({ x0: px, y0: py, x1: ex, y1: ey, w: 0.007 });
    for (let j = 0; j < 4; j++) {
      const u = 0.3 + (0.7 * j) / 3;
      addFascicle(px + (ex - px) * u, py + (ey - py) * u, ang + (j - 1.5) * 0.32);
    }
  }
  return finalizeCluster('pine', twigs, leaves, rng);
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
