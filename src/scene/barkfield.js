// 四方严格连续的程序化树皮高度/色调/空腔 AO 场（纯 CPU，无 Three/DOM 依赖）。
// 入口先把 u、v 归一到 [0,1)，所有噪声晶格周期为整数，因此内部整数格点索引始终落在 [0, px) 内，
// 用条件回绕代替慢速浮点 %；按树种拆小循环便于 V8 内联 hash/noise，1024² 生成控制在几十毫秒。

const TAU = Math.PI * 2;
const COS_N = 4096;
const COS_TAB = new Float32Array(COS_N);
for (let i = 0; i < COS_N; i++) COS_TAB[i] = Math.cos((i / COS_N) * TAU);
const fastCos = (phaseTurns) => COS_TAB[Math.floor((phaseTurns - Math.floor(phaseTurns)) * COS_N)];
const EXP_N = 2048;
const EXP_TAB = new Float32Array(EXP_N);
for (let i = 0; i < EXP_N; i++) EXP_TAB[i] = Math.exp((-12 * i) / EXP_N);
const fastExpNeg = (x) => (x >= 12 ? 0 : EXP_TAB[(x * (EXP_N / 12)) | 0]);

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

function sstep(e0, e1, x) {
  let t = (x - e0) / (e1 - e0);
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return t * t * (3 - 2 * t);
}

// 4096 项浮点哈希表：索引运算全为小整数 Smi（避免 V8 31 位 Smi 被 Math.imul 32 位溢出装箱导致去优化）
const HT = new Float32Array(4096);
for (let i = 0; i < 4096; i++) {
  let h = Math.imul(i ^ 0x9e3779b9, 1103515245) + 12345;
  h = (h ^ (h >>> 15)) & 0x7fffffff;
  HT[i] = (h % 65536) / 65536;
}

function hash2i(ix, iy) {
  return HT[((ix * 1619) ^ (iy * 31337)) & 4095];
}

// 前提：x ∈ [0, px) 且 y ∈ [0, py)（由入口 u, v ∈ [0,1) 保证）
function pnoise(x, y, px, py) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ix >= px ? ix - px : ix;
  const y0 = iy >= py ? iy - py : iy;
  const x1 = x0 + 1 === px ? 0 : x0 + 1;
  const y1 = y0 + 1 === py ? 0 : y0 + 1;
  const a = hash2i(x0, y0);
  const b = hash2i(x1, y0);
  const c = hash2i(x0, y1);
  const d = hash2i(x1, y1);
  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uy;
}

const PINE_CX = 7;
const PINE_CY = 11;
const PINE_JX = new Float32Array(PINE_CX * PINE_CY);
const PINE_JY = new Float32Array(PINE_CX * PINE_CY);
for (let cy = 0; cy < PINE_CY; cy++) {
  for (let cx = 0; cx < PINE_CX; cx++) {
    const i = cy * PINE_CX + cx;
    PINE_JX[i] = 0.18 + 0.64 * hash2i(cx + 31, cy + 17);
    PINE_JY[i] = 0.18 + 0.64 * hash2i(cx + 73, cy + 59);
  }
}

// 竹高度与明暗（withNodes=false 时去节生成侧枝皮）
function bambooSample(u, v, withNodes, H, T, A, idx) {
  const d0 = v - Math.floor(v + 0.5);
  const dH = v - 0.5 - Math.floor(v);
  const phase = Math.abs(d0) < Math.abs(dH) ? d0 : dH;
  const ap = phase < 0 ? -phase : phase;
  const fiber = pnoise(u * 110, v * 3, 110, 3);
  const fine = pnoise(u * 230, v * 6, 230, 6);
  const spot = sstep(0.8, 0.9, pnoise(u * 34, v * 17, 34, 17));
  const fade = 1 - sstep(0.16, 0.2, ap);
  const groove = withNodes ? fastExpNeg((phase * phase) / 0.00007) : 0;
  const powder = withNodes ? sstep(0.012, 0.038, phase) * (1 - sstep(0.06, 0.17, phase)) * fade : 0;
  const sheath = withNodes ? sstep(-0.15, -0.07, phase) * (1 - sstep(-0.045, -0.012, phase)) : 0;
  H[idx] = 0.5 + fiber * 0.14 + fine * 0.05 - groove * 0.65 + powder * 0.22 + sheath * 0.14 - spot * 0.08;
  let tone = 0.2 + fiber * 0.16 + (fine - 0.5) * 0.08;
  tone += (0.9 - tone) * Math.min(1, groove * 0.9);
  tone += (0.46 - tone) * Math.min(1, powder * 0.85);
  tone += (0.55 - tone) * sheath * 0.5;
  tone += spot * 0.25;
  T[idx] = clamp01(tone);
  A[idx] = clamp01(1 - groove * 0.36 - sheath * 0.12 - spot * 0.12);
}

function pineSample(u, v, H, T, A, idx) {
  const gx = u * PINE_CX;
  const gy = v * PINE_CY;
  const cx = Math.floor(gx);
  const cy = Math.floor(gy);
  let d1sq = 1e9;
  let d2sq = 1e9;
  for (let dy = -1; dy <= 1; dy++) {
    const yy = cy + dy;
    const wy = yy < 0 ? PINE_CY - 1 : yy >= PINE_CY ? 0 : yy;
    const rowJ = wy * PINE_CX;
    for (let dx = -1; dx <= 1; dx++) {
      const xx = cx + dx;
      const wx = xx < 0 ? PINE_CX - 1 : xx >= PINE_CX ? 0 : xx;
      const ex = xx + PINE_JX[rowJ + wx] - gx;
      const ey = yy + PINE_JY[rowJ + wx] - gy;
      const dsq = ex * ex + ey * ey;
      if (dsq < d1sq) {
        d2sq = d1sq;
        d1sq = dsq;
      } else if (dsq < d2sq) {
        d2sq = dsq;
      }
    }
  }
  const edge = Math.sqrt(d2sq) - Math.sqrt(d1sq);
  const plate = sstep(0.02, 0.2, edge);
  const crack = 1 - sstep(0.03, 0.11, edge);
  const grain = pnoise(u * 80, v * 80, 80, 80);
  const mottle = pnoise(u * 12, v * 12, 12, 12);
  H[idx] = 0.2 + plate * 0.5 + (grain - 0.5) * 0.14;
  T[idx] = clamp01(0.48 - crack * 0.22 + (mottle - 0.5) * 0.14);
  A[idx] = clamp01(0.55 + plate * 0.42);
}

function mapleSample(u, v, H, T, A, idx) {
  const warp = (pnoise(u * 8, v * 3, 8, 3) - 0.5) * 0.11;
  const f1 = fastCos(24 * (u + warp));
  const f2 = fastCos(58 * (u - warp * 0.7));
  const mod = pnoise(u * 6, v * 10, 6, 10);
  const fur = clamp01((0.65 * (f1 * 0.5 + 0.5) + 0.35 * (f2 * 0.5 + 0.5)) * (0.7 + 0.5 * mod));
  const crack = sstep(0.86, 0.94, pnoise(u * 44, v * 30, 44, 30));
  H[idx] = 0.25 + fur * 0.55 + fur * fur * 0.06 - crack * 0.22;
  T[idx] = clamp01(0.86 - fur * 0.62 + crack * 0.2);
  A[idx] = clamp01(0.56 + fur * 0.42 - crack * 0.1);
}

function birchSample(u, v, H, T, A, idx) {
  const dash = pnoise(u * 32, v * 210, 32, 210);
  const band = pnoise(u * 4, v * 40, 4, 40);
  const marks = sstep(0.72, 0.8, dash * 0.68 + band * 0.38);
  const scar = sstep(0.78, 0.88, pnoise(u * 6, v * 18, 6, 18));
  const peel = sstep(0.95, 0.985, pnoise(u * 3, v * 260, 3, 260));
  H[idx] = 0.62 - marks * 0.16 - scar * 0.26 - peel * 0.1;
  T[idx] = clamp01(0.12 + marks * 0.74 + scar * 0.66 + peel * 0.35);
  A[idx] = clamp01(0.92 - marks * 0.06 - scar * 0.25 - peel * 0.1);
}

function broadleafSample(u, v, H, T, A, idx) {
  const b1 = pnoise(u * 10, v * 7, 10, 7);
  const b2 = pnoise(u * 32, v * 22, 32, 22);
  const ridge = sstep(0.34, 0.56, b1 * 0.78 + b2 * 0.22);
  const lich = sstep(0.68, 0.8, pnoise(u * 18, v * 18, 18, 18));
  H[idx] = 0.25 + ridge * 0.55 + lich * 0.06;
  T[idx] = clamp01(0.3 + ridge * 0.46 - lich * 0.18);
  A[idx] = clamp01(0.56 + ridge * 0.42);
}

function computeField(species, size, withNodes) {
  const N = size * size;
  const H = new Float32Array(N);
  const T = new Float32Array(N);
  const A = new Float32Array(N);
  const uArr = new Float32Array(size);
  for (let x = 0; x < size; x++) uArr[x] = x / size;
  if (species === 'bamboo') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      let idx = y * size;
      for (let x = 0; x < size; x++, idx++) bambooSample(uArr[x], v, withNodes, H, T, A, idx);
    }
  } else if (species === 'pine') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      let idx = y * size;
      for (let x = 0; x < size; x++, idx++) pineSample(uArr[x], v, H, T, A, idx);
    }
  } else if (species === 'maple') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      let idx = y * size;
      for (let x = 0; x < size; x++, idx++) mapleSample(uArr[x], v, H, T, A, idx);
    }
  } else if (species === 'birch') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      let idx = y * size;
      for (let x = 0; x < size; x++, idx++) birchSample(uArr[x], v, H, T, A, idx);
    }
  } else {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      let idx = y * size;
      for (let x = 0; x < size; x++, idx++) broadleafSample(uArr[x], v, H, T, A, idx);
    }
  }
  return { H, T, A };
}

/** 纯函数：把周期高度数组打包成法线 RG、色调 B、AO A（环绕中心差分）。导出以便测试直接验证环绕正确性。 */
export function heightToNormalRGBA(H, T, A, size, normScale = 3) {
  const data = new Uint8Array(size * size * 4);
  const normK = 0.5 * normScale * size * 0.04;
  for (let y = 0; y < size; y++) {
    const yu = y === size - 1 ? 0 : y + 1;
    const yd = y === 0 ? size - 1 : y - 1;
    const row = y * size;
    const rowU = yu * size;
    const rowD = yd * size;
    for (let x = 0; x < size; x++) {
      const xl = x === 0 ? size - 1 : x - 1;
      const xr = x === size - 1 ? 0 : x + 1;
      let nx = -(H[row + xr] - H[row + xl]) * normK;
      let ny = -(H[rowU + x] - H[rowD + x]) * normK;
      if (nx < -0.9) nx = -0.9;
      else if (nx > 0.9) nx = 0.9;
      if (ny < -0.9) ny = -0.9;
      else if (ny > 0.9) ny = 0.9;
      const invL = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const i = (row + x) * 4;
      data[i] = Math.floor((nx * invL * 0.5 + 0.5) * 255 + 0.5);
      data[i + 1] = Math.floor((ny * invL * 0.5 + 0.5) * 255 + 0.5);
      data[i + 2] = Math.floor(clamp01(T[row + x]) * 255 + 0.5);
      data[i + 3] = Math.floor(Math.max(0.51, A[row + x]) * 255 + 0.5);
    }
  }
  return data;
}

const fieldCache = new Map();

function packField(species, size, withNodes) {
  const key = `${species}:${size}:${withNodes ? 1 : 0}`;
  if (fieldCache.has(key)) return fieldCache.get(key);
  const { H, T, A } = computeField(species, size, withNodes);
  const scales = { bamboo: 3.2, pine: 2.6, maple: 3.4, birch: 2.2, broadleaf: 3.2 };
  const out = { size, data: heightToNormalRGBA(H, T, A, size, scales[species] ?? 3.0) };
  fieldCache.set(key, out);
  return out;
}

const scratchH = new Float32Array(1);
const scratchT = new Float32Array(1);
const scratchA = new Float32Array(1);

export function barkHeightAt(species, u, v) {
  const uu = u - Math.floor(u);
  const vv = v - Math.floor(v);
  if (species === 'bamboo') bambooSample(uu, vv, true, scratchH, scratchT, scratchA, 0);
  else if (species === 'pine') pineSample(uu, vv, scratchH, scratchT, scratchA, 0);
  else if (species === 'maple') mapleSample(uu, vv, scratchH, scratchT, scratchA, 0);
  else if (species === 'birch') birchSample(uu, vv, scratchH, scratchT, scratchA, 0);
  else broadleafSample(uu, vv, scratchH, scratchT, scratchA, 0);
  return scratchH[0];
}

export function barkTileHeight(species) {
  return species === 'bamboo' ? 1.1 : 1.4;
}

export function barkFieldData(species, size = 1024) {
  return packField(species, size, true);
}

/** 侧枝树皮高度场：竹去掉竹节环（嫩绿平滑纤维），其余树种复用主树皮数据。 */
export function barkTwigFieldData(species, size = 1024) {
  if (species !== 'bamboo') return barkFieldData(species, size);
  return packField(species, size, false);
}
