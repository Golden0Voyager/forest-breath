// 地形：一条蜿蜒的溪谷从镜头前伸向林深处。
// 地面网格的高度在这里用 JS 算好，树、草、落叶都据此摆放。

import { smoothstep } from '../util/math.js';

// 溪流中心线：从镜头右侧 3 米处绕过，在正前方 10 米处横过视线，向林深处蜿蜒
export const creekX = (z) => 3.0 * Math.sin((z + 10) * 0.16);

function hash(ix, iz) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz);
  const b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1);
  const d = hash(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x, z) {
  let a = 0.5;
  let s = 0;
  for (let i = 0; i < 4; i++) {
    s += a * vnoise(x, z);
    x = x * 2.03 + 17.3;
    z = z * 2.03 + 9.1;
    a *= 0.5;
  }
  return s;
}

export const WATER_LEVEL = -0.2;

/** 地面高度：缓坡 + 溪谷。镜头附近压平，保证视线稳定。 */
export function groundY(x, z) {
  const r = Math.hypot(x, z);
  const flat = smoothstep(7, 2.5, r);
  let h = ((fbm(x * 0.045 + 3.1, z * 0.045 + 3.1) - 0.47) * 1.6 + (fbm(x * 0.35 + 11, z * 0.35 + 11) - 0.47) * 0.25) * (1 - flat * 0.85);
  h -= smoothstep(2.6, 0.9, Math.abs(x - creekX(z))) * 0.55;
  return h;
}

/** 近密远疏的地面网格（纯 JS 计算高度与法线，无 Three 依赖）：中心在 x=0, z=-6，近处间距 ~0.3m、外圈数米。 */
export function buildGroundGeometry(segments = 112, halfSize = 120) {
  const cols = segments + 1;
  const count = cols * cols;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);

  const mapT = (t, span) => {
    const at = Math.abs(t);
    return Math.sign(t) * (0.14 * at + 0.86 * Math.pow(at, 2.2)) * span;
  };

  const xs = new Float32Array(cols);
  const zs = new Float32Array(cols);
  for (let i = 0; i < cols; i++) {
    const t = (i / segments) * 2 - 1;
    xs[i] = mapT(t, halfSize);
    // z 密心放在 -6（镜头前方）：t<0 伸向远方 -z，span=halfSize+6；t>0 身后 +z，span=halfSize-6
    zs[i] = -6 + mapT(t, t < 0 ? halfSize + 6 : halfSize - 6);
  }

  for (let r = 0; r < cols; r++) {
    const z = zs[r];
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const x = xs[c];
      position[i * 3] = x;
      position[i * 3 + 1] = groundY(x, z);
      position[i * 3 + 2] = z;
      uv[i * 2] = c / segments;
      uv[i * 2 + 1] = r / segments;
    }
  }

  const index = new Uint32Array(segments * segments * 6);
  let k = 0;
  for (let r = 0; r < segments; r++) {
    for (let c = 0; c < segments; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const cc = a + cols;
      const d = cc + 1;
      // x 随 col 增大、z 随 row 增大：(c-a)×(b-a) 的 y 分量 = dz*dx > 0（朝上外绕）
      index[k++] = a;
      index[k++] = cc;
      index[k++] = b;
      index[k++] = b;
      index[k++] = cc;
      index[k++] = d;

      for (const [p0, p1, p2] of [[a, cc, b], [b, cc, d]]) {
        const i0 = p0 * 3, i1 = p1 * 3, i2 = p2 * 3;
        const ux = position[i1] - position[i0], uy = position[i1 + 1] - position[i0 + 1], uz = position[i1 + 2] - position[i0 + 2];
        const vx = position[i2] - position[i0], vy = position[i2 + 1] - position[i0 + 1], vz = position[i2 + 2] - position[i0 + 2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        normal[i0] += nx; normal[i0 + 1] += ny; normal[i0 + 2] += nz;
        normal[i1] += nx; normal[i1 + 1] += ny; normal[i1 + 2] += nz;
        normal[i2] += nx; normal[i2 + 1] += ny; normal[i2 + 2] += nz;
      }
    }
  }

  for (let i = 0; i < count; i++) {
    const j = i * 3;
    const l = Math.hypot(normal[j], normal[j + 1], normal[j + 2]) || 1;
    normal[j] /= l;
    normal[j + 1] /= l;
    normal[j + 2] /= l;
  }

  return { position, normal, uv, index };
}

/** 水面几何纯数据：顶点高度 WATER_LEVEL，带单位朝上法线 (0,1,0)，供复用 GROUND_VERT 时安全归一化且与原网格顶点/UV/索引一致。 */
export function waterGeometryData() {
  const position = [];
  const normal = [];
  const uv = [];
  const index = [];
  const wn = 90;
  for (let i = 0; i <= wn; i++) {
    const z = 10 + (-80 - 10) * (i / wn);
    const cx = creekX(z);
    position.push(cx - 2.8, WATER_LEVEL, z, cx + 2.8, WATER_LEVEL, z);
    normal.push(0, 1, 0, 0, 1, 0);
    uv.push(0, i / wn, 1, i / wn);
    if (i < wn) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  return { position, normal, uv, index };
}
