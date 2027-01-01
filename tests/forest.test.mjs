import test from 'node:test';
import assert from 'node:assert/strict';
import { buildForest, SPECIES, crownAO, lodTier, pointAtArcLength, bambooBranchBases } from '../src/scene/forest.js';
import { creekX } from '../src/scene/terrain.js';
import { SCENES } from '../src/config/scenes.js';
import { CARD_ASPECT, clusterSpec } from '../src/scene/leafspec.js';

const ALL = Object.keys(SPECIES);
const finite = (arr) => { for (const v of arr) assert.ok(Number.isFinite(v), `存在非有限数值 ${v}`); };

const TRUNK_BUDGET = { pine: 95000, bamboo: 62000, maple: 34000, birch: 36000, broadleaf: 43000 };
const CLUSTER_BUDGET = { maple: 11200, pine: 17000, bamboo: 16000, birch: 21500, broadleaf: 12500 };
const MEDIUM_CLUSTER_CAP = { maple: 6800, pine: 7000, bamboo: 10800, birch: 9500, broadleaf: 9100 };
// 来自修订后 spec 的字面量（不引用源码导出对象做自证分母）：
const LITERAL_MEAN_SPAN = { maple: 0.14184, birch: 0.06579, bamboo: 0.024448628664995177, broadleaf: 0.07975, pine: 0.09138 };
const LITERAL_TARGET_SPAN = { maple: 0.14, birch: 0.042, bamboo: 0.022, broadleaf: 0.08, pine: 0.088 };
const LEAF_BUDGET = { maple: 8000, pine: 0, bamboo: 15000, birch: 12000, broadleaf: 8000 };

test('lodTier 按距离分三档', () => {
  assert.equal(lodTier(5), 0);
  assert.equal(lodTier(16), 1);
  assert.equal(lodTier(40), 2);
});

test('crownAO 范围正确且外层顶部比中心亮', () => {
  const c = { x: 0, y: 10, z: 0, r: 3 };
  const inner = crownAO(c, 0, 10, 0);
  const outer = crownAO(c, 0, 13, 0);
  assert.ok(inner >= 0.35 && inner <= 1);
  assert.ok(outer >= 0.35 && outer <= 1);
  assert.ok(outer > inner);
});

for (const id of ALL) {
  test(`${id}: high 档结构、管体与实例硬预算、自遮蔽 ao 层次`, () => {
    const d = buildForest(id, 1, false, 'high', [0.3, 0.8, -0.5]);
    assert.ok(d.trees.length > 0);
    assert.ok(d.trunks.count > 0 && d.trunks.index.length > 0);
    assert.equal(d.trunks.position.length, d.trunks.count * 3);
    assert.equal(d.trunks.bark.length, d.trunks.count * 4);
    finite(d.trunks.position);
    finite(d.trunks.normal);
    finite(d.trunks.bark);
    let maxI = 0;
    for (const i of d.trunks.index) maxI = Math.max(maxI, i);
    assert.ok(maxI < d.trunks.count);
    assert.ok(d.clusters.count > 0);

    assert.ok(d.trunks.count <= TRUNK_BUDGET[id], `${id} 管体顶点 ${d.trunks.count} 超预算 ${TRUNK_BUDGET[id]}`);
    assert.ok(d.clusters.count <= CLUSTER_BUDGET[id], `${id} 卡片 ${d.clusters.count} 超预算 ${CLUSTER_BUDGET[id]}`);
    assert.ok(d.leaves.count <= LEAF_BUDGET[id], `${id} D0 叶片 ${d.leaves.count} 超预算 ${LEAF_BUDGET[id]}`);

    if (id === 'pine') {
      assert.equal(d.leaves.count, 0);
      assert.ok(d.clusters.kind.some((k) => k === 2), '松近景应有 kind=2 针束交叉卡');
    } else {
      assert.ok(d.leaves.count > 0);
      assert.ok(![...d.clusters.kind].includes(2), '非松树种不应有 kind=2');
    }

    // ao 范围与冠层明暗层次（自遮蔽拉开内外膛差异）
    const allAO = [];
    for (let i = 0; i < d.leaves.count; i++) {
      const ao = d.leaves.params[i * 4 + 2];
      assert.ok(ao >= 0.15 - 1e-6 && ao <= 1, `叶片 ao 越界 ${ao}`);
      allAO.push(ao);
    }
    for (let i = 0; i < d.clusters.count; i++) {
      const ao = d.clusters.params[i * 4 + 3];
      assert.ok(ao >= 0.15 - 1e-6 && ao <= 1, `卡片 ao 越界 ${ao}`);
      allAO.push(ao);
    }
    assert.ok(Math.max(...allAO) > 0.85, `${id} 缺少明亮向阳外冠 ao=${Math.max(...allAO)}`);
    assert.ok(Math.min(...allAO) < 0.6, `${id} 缺少背阴内膛 ao=${Math.min(...allAO)}`);

    assert.equal(d.stats.tubeVerts, d.trunks.count);
  });

  test(`${id}: medium/low 档无 D0 叶片与实时交叉卡，kind 仅 0/1`, () => {
    for (const tier of ['medium', 'low']) {
      const d = buildForest(id, tier === 'low' ? 0.45 : 0.75, false, tier);
      assert.equal(d.leaves.count, 0);
      assert.ok(d.clusters.count > 0);
      for (const k of d.clusters.kind) assert.ok(k === 0 || k === 1, `${id} ${tier} 不应出现 kind=${k}`);
      if (tier === 'medium') {
        assert.ok(d.clusters.count <= MEDIUM_CLUSTER_CAP[id], `${id} medium 卡片数 ${d.clusters.count} 超保守预算 ${MEDIUM_CLUSTER_CAP[id]}（移动端外溢）`);
      }
    }
  });

  test(`${id}: 确定性、参数有限、crown 契约、溪沟排除与 q=0 保底`, () => {
    const a = buildForest(id, 1, false, 'high');
    const b = buildForest(id, 1, false, 'high');
    assert.deepEqual(a.leaves.center, b.leaves.center);
    assert.deepEqual(a.clusters.center, b.clusters.center);
    assert.ok(a.litter.count > 0);
    finite(a.litter.center);
    finite(a.leaves.params);
    finite(a.clusters.params);
    for (const t of a.trees) {
      assert.ok(t.crown && t.crown.r > 0);
      for (const k of ['x', 'y', 'z', 'r']) assert.ok(Number.isFinite(t.crown[k]));
    }
    for (let i = 0; i < a.litter.count; i++) {
      assert.equal(a.litter.params[i * 4 + 3], 0, '地面落叶 flex 必须为 0');
    }
    // 溪沟落叶排除在有溪水的 water=true 场景生效
    const w = buildForest(id, 1, true, 'high');
    for (let i = 0; i < w.litter.count; i++) {
      const x = w.litter.center[i * 3];
      const z = w.litter.center[i * 3 + 2];
      assert.ok(Math.abs(x - creekX(z)) >= 2.4, 'water=true 时溪沟内不应摆落叶');
    }
    const z = buildForest(id, 0, true, 'low');
    assert.ok(z.clusters.count > 0, 'q=0 时树冠也不能完全光秃');
  });

  test(`${id}: 卡片 aspect 统一 CARD_ASPECT、朝向正交不退化、kind 物理画叶宽比达标`, () => {
    const d = buildForest(id, 1, false, 'high', [0.3, 0.8, -0.5]);
    const aspectWant = CARD_ASPECT[id];
    const spec = clusterSpec(id);

    const meanSpansByKind = new Map();
    const byKind = new Map();
    for (let i = 0; i < d.clusters.count; i++) {
      const k = d.clusters.kind[i];
      assert.ok(k === 0 || k === 1 || k === 2 || k === 3, `非法 kind ${k}`);
      assert.ok(Math.abs(d.clusters.params[i * 4 + 1] - aspectWant) < 1e-6, '卡 aspect 必须等于 CARD_ASPECT');

      const ax = d.clusters.axis[i * 3];
      const ay = d.clusters.axis[i * 3 + 1];
      const az = d.clusters.axis[i * 3 + 2];
      const nx = d.clusters.normal[i * 3];
      const ny = d.clusters.normal[i * 3 + 1];
      const nz = d.clusters.normal[i * 3 + 2];
      const la = Math.hypot(ax, ay, az) || 1;
      const ln = Math.hypot(nx, ny, nz) || 1;
      const dot = Math.abs((ax * nx + ay * ny + az * nz) / (la * ln));
      assert.ok(dot < 0.92, `卡片长轴与法线过于平行 dot=${dot}`);

      if (!byKind.has(k)) byKind.set(k, []);
      byKind.get(k).push(d.clusters.params[i * 4]);
    }

    // meanSpan 与源码规格偏差必须在微小容差内（否则说明布局 span 被改动，须先同步 spec 与测试字面量）
    assert.ok(Math.abs(spec.meanSpan - LITERAL_MEAN_SPAN[id]) < 0.002, `${id} meanSpan=${spec.meanSpan} 偏离 spec 字面量 ${LITERAL_MEAN_SPAN[id]}`);
    const meanSpanLit = LITERAL_MEAN_SPAN[id];
    const targetSpanLit = LITERAL_TARGET_SPAN[id];

    // 松近景 kind=2 交叉卡平均卡宽字面量上限（防大面片 overdraw）
    const crossSizes = byKind.get(2) || [];
    if (crossSizes.length) {
      const meanCrossSize = crossSizes.reduce((a, b) => a + b, 0) / crossSizes.length;
      assert.ok(meanCrossSize < 0.85, `松 kind=2 交叉卡平均卡宽 ${meanCrossSize} 过大（字面量上限 0.85m）`);
    }

    const ratioRange = { 0: [0.9, 1.12], 1: [1.1, 1.4], 3: [0.78, 1.0] };
    for (const k of [0, 1, 3]) {
      const arr = byKind.get(k) || [];
      if (!arr.length) continue;
      const avgDrawnW = (arr.reduce((s, v) => s + v, 0) / arr.length) * meanSpanLit;
      const ratio = avgDrawnW / targetSpanLit;
      assert.ok(ratio >= ratioRange[k][0] && ratio <= ratioRange[k][1], `${id} kind=${k} 画叶宽比 ${ratio} 不在 ${ratioRange[k]}`);
    }
  });
}

test('SPECIES 已移除 clusterAspect 且 D0 叶宽用新真实尺寸', () => {
  for (const id of ALL) assert.ok(!('clusterAspect' in SPECIES[id]), `${id} 不应再保留 clusterAspect`);
  assert.ok(SPECIES.maple.leaf.w[1] < 0.2, '枫叶 D0 网格宽应缩小');
  assert.ok(SPECIES.birch.leaf.w[1] < 0.1, '桦叶 D0 网格宽应明显缩小');
});

test('pointAtArcLength 精确线性插值与 bambooBranchBases 落在 0.55m 整数倍节位', () => {
  const pts = [];
  const arcS = [];
  for (let i = 0; i <= 10; i++) {
    pts.push([0, -0.5 + i, 0]);
    arcS.push(i);
  }
  const mid = pointAtArcLength(pts, arcS, 3.25);
  assert.ok(Math.abs(mid[1] - (-0.5 + 3.25)) < 1e-12);
  assert.deepEqual(pointAtArcLength(pts, arcS, -5), pts[0]);
  assert.deepEqual(pointAtArcLength(pts, arcS, 999), pts[pts.length - 1]);

  const bases = bambooBranchBases(pts, arcS, 0, 11);
  assert.ok(bases.length >= 5);
  for (let i = 0; i < bases.length; i++) {
    const b = bases[i];
    assert.ok(Math.abs(b.s / 0.55 - Math.round(b.s / 0.55)) < 1e-9);
    assert.ok(Math.abs(b.y - (b.s - 0.5)) < 1e-9);
    assert.ok((b.y - 0) / 11 >= 0.4 - 1e-9 && (b.y - 0) / 11 <= 0.97 + 1e-9);
    if (i > 0) assert.ok(b.s > bases[i - 1].s, '基点按 s 升序');
  }
});

test('竹侧枝 culmFlag=0 而竹秆为 1；非竹树种全为 1', () => {
  const b = buildForest('bamboo', 1, false, 'high').trunks.bark;
  let hasZero = false;
  let hasOne = false;
  for (let i = 3; i < b.length; i += 4) {
    if (b[i] === 0) hasZero = true;
    if (b[i] === 1) hasOne = true;
  }
  assert.ok(hasZero && hasOne, '竹应同时包含竹秆(culm=1)与侧枝(culm=0)');
  for (const id of ['pine', 'maple', 'birch', 'broadleaf']) {
    const bark = buildForest(id, 1, false, 'high').trunks.bark;
    for (let i = 3; i < bark.length; i += 4) assert.equal(bark[i], 1, `${id} culmFlag 应全为 1`);
  }
});

test('emitCardsDense 沿细枝线段均匀铺卡：锚点负载均衡、无水平悬空环、无线段内堆叠', async () => {
  const { emitCardsDense } = await import('../src/scene/forest.js');
  assert.equal(typeof emitCardsDense, 'function', 'emitCardsDense 须导出以便纯 Node 验证');
  const emitted = [];
  const B = {
    cardAspect: 1,
    countScale: 1,
    cluster(x, y, z, nx, ny, nz, ax, ay, az, size, aspect, phase, ao, col, tree, kind) {
      emitted.push({ x, y, z, size, kind });
    },
  };
  // 40 条互不重叠的真实细枝段（随机朝向），每条段长 0.6m
  let seed = 12345;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const sites = [];
  for (let i = 0; i < 40; i++) {
    const cx = (i % 8) * 2.0, cz = Math.floor(i / 8) * 2.0, cy = 5;
    const a = rand() * Math.PI * 2;
    const dx = Math.cos(a) * 0.3, dz = Math.sin(a) * 0.3;
    sites.push({ x: cx, y: cy, z: cz, d: [dx / 0.3, -0.2, dz / 0.3], seg: [cx - dx, cy, cz - dz, cx + dx, cy, cz + dz] });
  }
  const crown = { x: 7, y: 6, z: 4, r: 10 };
  const colorFn = () => [0.2, 0.4, 0.1];
  const tree = { x: 7, y: 0, z: 4, h: 10 };
  const targetPerSite = 4;
  emitCardsDense(B, rand, crown, sites, sites.length * targetPerSite, 0.5, 0, colorFn, tree, 0.15);

  assert.equal(emitted.length, sites.length * targetPerSite);
  // 按到各线段距离归属源锚点
  const distToSeg = (x, y, z, sg) => {
    const ax = sg[3] - sg[0], ay = sg[4] - sg[1], az = sg[5] - sg[2];
    const l2 = ax * ax + ay * ay + az * az || 1e-12;
    const u = Math.max(0, Math.min(1, ((x - sg[0]) * ax + (y - sg[1]) * ay + (z - sg[2]) * az) / l2));
    return { d: Math.hypot(x - (sg[0] + ax * u), y - (sg[1] + ay * u), z - (sg[2] + az * u)), u };
  };
  const perSite = Array.from({ length: sites.length }, () => []);
  let maxDist = 0;
  for (const c of emitted) {
    let best = -1, bestD = Infinity, bestU = 0;
    for (let i = 0; i < sites.length; i++) {
      const r = distToSeg(c.x, c.y, c.z, sites[i].seg);
      if (r.d < bestD) { bestD = r.d; best = i; bestU = r.u; }
    }
    maxDist = Math.max(maxDist, bestD);
    perSite[best].push(bestU);
  }
  const counts = perSite.map((a) => a.length);
  assert.ok(Math.min(...counts) >= targetPerSite - 1 && Math.max(...counts) <= targetPerSite + 1,
    `各锚点分卡不均（出现空枝或局部堆叠）: min=${Math.min(...counts)} max=${Math.max(...counts)}`);
  assert.ok(maxDist <= 0.12, `卡片偏离细枝线段过远 maxDist=${maxDist.toFixed(3)}m（不得甩到 0.3m 外的水平环上）`);
  // 同一锚点的多张卡必须沿线段展开而非挤在一点
  for (let i = 0; i < perSite.length; i++) {
    const us = perSite[i];
    if (us.length < 3) continue;
    const spanU = Math.max(...us) - Math.min(...us);
    assert.ok(spanU >= 0.45, `锚点 ${i} 的 ${us.length} 张卡挤在线段局部（u 跨度仅 ${spanU.toFixed(2)}）`);
  }
});

test('簇卡叶尖世界朝向物理正确：桦/竹叶尖朝下，枫/松/阔叶叶尖不朝下翻转', () => {
  const vNorm = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const tipYBounds = {
    birch: [-Infinity, -0.25],
    bamboo: [-Infinity, -0.2],
    maple: [-0.12, Infinity],
    pine: [-0.12, Infinity],
    broadleaf: [-0.12, Infinity],
  };
  for (const [id, [lo, hi]] of Object.entries(tipYBounds)) {
    const d = buildForest(id, 1, false, 'high');
    const sp = clusterSpec(id);
    let sumTipY = 0;
    for (let i = 0; i < d.clusters.count; i++) {
      const ax = vNorm(d.clusters.axis[i * 3], d.clusters.axis[i * 3 + 1], d.clusters.axis[i * 3 + 2]);
      const n = vNorm(d.clusters.normal[i * 3], d.clusters.normal[i * 3 + 1], d.clusters.normal[i * 3 + 2]);
      const dn = ax[0] * n[0] + ax[1] * n[1] + ax[2] * n[2];
      const b = vNorm(ax[0] - n[0] * dn, ax[1] - n[1] * dn, ax[2] - n[2] * dn);
      const t = cross(b, n);
      let vy = 0;
      for (const l of sp.leaves) vy += t[1] * Math.sin(l.rot) + b[1] * Math.cos(l.rot);
      sumTipY += vy / sp.leaves.length;
    }
    const meanTipY = sumTipY / d.clusters.count;
    assert.ok(meanTipY > lo && meanTipY < hi, `${id} 簇卡平均叶尖世界 y=${meanTipY.toFixed(3)} 不在 (${lo}, ${hi}) 内`);
  }
});

test('松地面落叶用独立 litterQuadW 物理尺寸（针束斑 13–20cm 而非 34–58cm 大卡），且 flex 恒为 0', () => {
  const d = buildForest('pine', 1, true, 'high');
  const lit = d.litter;
  assert.ok(lit.count > 0, '松地面落叶应非空');
  assert.equal(lit.params.length, lit.count * 4);
  for (let i = 0; i < lit.count; i++) {
    const size = lit.params[i * 4];
    const flex = lit.params[i * 4 + 3];
    assert.ok(size >= 0.13 && size <= 0.2, `松地面落叶 size=${size.toFixed(3)} 不在 [0.13, 0.20]m 内`);
    assert.equal(flex, 0, '地面落叶 flex 必须恒为 0（不参与风摆/实时阴影）');
  }
});

test('清透空灵叶色范围覆盖五种树种', () => {
  const expected = {
    bamboo: { hue: [78, 110], sat: [0.36, 0.56], lit: [0.34, 0.5] },
    pine: { hue: [128, 154], sat: [0.28, 0.44], lit: [0.26, 0.38] },
    maple: { hue: [8, 50], sat: [0.68, 0.84], lit: [0.46, 0.6] },
    birch: { hue: [56, 84], sat: [0.52, 0.72], lit: [0.48, 0.62] },
    broadleaf: { hue: [104, 142], sat: [0.36, 0.54], lit: [0.24, 0.38] },
  };
  for (const [id, leaf] of Object.entries(expected)) {
    assert.deepEqual(SPECIES[id].leaf.hue, leaf.hue, `${id} hue`);
    assert.deepEqual(SPECIES[id].leaf.sat, leaf.sat, `${id} sat`);
    assert.deepEqual(SPECIES[id].leaf.lit, leaf.lit, `${id} lit`);
  }
});

test('五场景使用清透雾密度、曝光与 bloom 参数', () => {
  const expected = {
    bamboo: [0.0175, 0.98, 0.28],
    pine: [0.024, 1.02, 0.22],
    maple: [0.0145, 1.02, 0.3],
    birch: [0.0105, 1.02, 0.24],
    broadleaf: [0.025, 1.1, 0.5],
  };
  for (const sc of SCENES) {
    const [density, exposure, bloom] = expected[sc.id];
    assert.equal(sc.visual.fog.density, density, `${sc.id} fog density`);
    assert.equal(sc.visual.exposure, exposure, `${sc.id} exposure`);
    assert.equal(sc.visual.bloom, bloom, `${sc.id} bloom`);
  }
});
