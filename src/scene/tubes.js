// 弯曲枝干生成：二次贝塞尔采样 + 沿折线用平行输运标架生成收细锥形管。
// 输出纯数组，由 forest.js 合并，再由 world.js 打包成 GPU 缓冲。

const TAU = Math.PI * 2;

const smooth01 = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export function createTubeBuffers() {
  return { position: [], normal: [], uv: [], tree: [], bark: [], barkRep: [], flow: [], index: [] };
}

export function bezier3(a, c, b, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([
      u * u * a[0] + 2 * u * t * c[0] + t * t * b[0],
      u * u * a[1] + 2 * u * t * c[1] + t * t * b[1],
      u * u * a[2] + 2 * u * t * c[2] + t * t * b[2],
    ]);
  }
  return out;
}

function normalize(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1e-6;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function emitTube(out, points, r0, r1, meta, opts = {}) {
  const radial = opts.radial ?? 6;
  const rootFlare = opts.rootFlare ?? 0.35;
  const n = points.length;
  if (n < 2) return;

  const s = [0];
  for (let i = 1; i < n; i++) {
    const a = points[i - 1];
    const b = points[i];
    s.push(s[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  const total = s[n - 1] || 1e-6;

  // 每个点的切线
  const tangents = [];
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    tangents.push(normalize([b[0] - a[0], b[1] - a[1], b[2] - a[2]]));
  }

  let normal = cross(Math.abs(tangents[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], tangents[0]);
  normal = normalize(normal);

  const base = out.position.length / 3;
  const [tx, ty, tz, th] = meta.tree;
  const flare = meta.flare ?? 0;
  // 环周整数重复次数按本管基准半径 r0 只算一次并供所有环共用：杜绝逐环半径变化导致环间插出非整数 reps 的 UV 接缝
  const barkTileW = opts.barkTileW ?? 0.55;
  const barkRep = Math.max(1, Math.floor((TAU * r0) / barkTileW + 0.5));

  for (let i = 0; i < n; i++) {
    const T = tangents[i];
    // 平行输运：把上一环法线投影到当前切线垂直平面
    const proj = normal[0] * T[0] + normal[1] * T[1] + normal[2] * T[2];
    let N = [normal[0] - T[0] * proj, normal[1] - T[1] * proj, normal[2] - T[2] * proj];
    const nl = Math.hypot(N[0], N[1], N[2]);
    if (nl < 1e-5) N = cross(Math.abs(T[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], T);
    normal = normalize(N);
    const B = cross(T, normal);
    const t = s[i] / total;
    const rootW = 1 - smooth01(t / 0.15);
    const baseR = opts.radiusAt ? opts.radiusAt(t) : r0 + (r1 - r0) * t;
    const radius = baseR * (1 + rootFlare * rootW);
    const p = points[i];
    // 每环生成 radial + 1 个顶点：接缝末端 u=1 与起点 u=0 位置重合，避免接缝四边形 u 反向回绕
    const stride = radial + 1;
    for (let k = 0; k <= radial; k++) {
      const ang = (k / radial) * TAU;
      const c = Math.cos(ang);
      const sn = Math.sin(ang);
      const dx = normal[0] * c + B[0] * sn;
      const dy = normal[1] * c + B[1] * sn;
      const dz = normal[2] * c + B[2] * sn;
      out.position.push(p[0] + dx * radius, p[1] + dy * radius, p[2] + dz * radius);
      out.normal.push(dx, dy, dz);
      out.uv.push(k / radial, s[i]);
      out.tree.push(tx, ty, tz, th);
      out.bark.push(meta.seed ?? 0, flare, radius, meta.culm ?? 1);
      out.barkRep.push(barkRep);
      // flow.y 只表示距树根（地面）的权重：枝条根节不该压暗，仅树根 2.5m 内做 AO
      const trunkRootW = 1 - smooth01((p[1] - ty) / 2.5);
      out.flow.push(t, trunkRootW);
    }
  }

  const stride = radial + 1;
  for (let i = 0; i < n - 1; i++) {
    for (let k = 0; k < radial; k++) {
      const a = base + i * stride + k;
      const b = a + 1;
      const c = a + stride;
      const d = b + stride;
      out.index.push(a, b, c, b, d, c);
    }
  }
}

export function finishTubeBuffers(out) {
  const count = out.position.length / 3;
  return {
    position: new Float32Array(out.position),
    normal: new Float32Array(out.normal),
    uv: new Float32Array(out.uv),
    tree: new Float32Array(out.tree),
    bark: new Float32Array(out.bark),
    barkRep: new Float32Array(out.barkRep),
    flow: new Float32Array(out.flow),
    index: new Uint32Array(out.index),
    count,
    indexCount: out.index.length,
  };
}
