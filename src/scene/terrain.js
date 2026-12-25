// 地形：一条蜿蜒的溪谷从镜头前伸向林深处。
// 地面网格的高度在这里用 JS 算好，树、草、落叶都据此摆放。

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

/** 与 GLSL 的 smoothstep 相同（允许 a > b）。 */
export const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const WATER_LEVEL = -0.2;

/** 地面高度：缓坡 + 溪谷。镜头附近压平，保证视线稳定。 */
export function groundY(x, z) {
  const r = Math.hypot(x, z);
  const flat = sstep(7, 2.5, r);
  let h = ((fbm(x * 0.045 + 3.1, z * 0.045 + 3.1) - 0.47) * 1.6 + (fbm(x * 0.35 + 11, z * 0.35 + 11) - 0.47) * 0.25) * (1 - flat * 0.85);
  h -= sstep(2.6, 0.9, Math.abs(x - creekX(z))) * 0.55;
  return h;
}
