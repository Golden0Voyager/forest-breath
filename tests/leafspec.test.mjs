import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_ASPECT,
  BLADE_RATIO,
  LEAF_PRIMITIVES,
  LEAF_BBOX,
  D0_QUAD,
  clusterSpec,
  baseCardWidth,
} from '../src/scene/leafspec.js';

const SHAPES = ['bamboo', 'pine', 'maple', 'birch', 'broadleaf'];
const TARGET_BW = {
  maple: [0.115, 0.155],
  birch: [0.036, 0.05],
  bamboo: [0.018, 0.025],
  broadleaf: [0.075, 0.105],
};
const LEAF_COUNT_RANGE = { maple: [80, 100], birch: [145, 180], bamboo: [95, 125], pine: [50, 70], broadleaf: [90, 120] };
const MIN_BOX_AREA_FILL = { maple: 0.8, birch: 0.5, bamboo: 0.4, pine: 0.15, broadleaf: 0.5 };
const TARGET_SPAN = { maple: 0.14, birch: 0.042, bamboo: 0.022, broadleaf: 0.095, pine: 0.075 };
const BASE_W_RANGE = { maple: [0.7, 1.1], birch: [0.58, 0.8], bamboo: [0.58, 0.95], broadleaf: [0.95, 1.35], pine: [1.05, 1.5] };

const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;

for (const shape of SHAPES) {
  test(`${shape}: 叶形原语与 D0 网格尺寸公式自洽`, () => {
    const bb = LEAF_BBOX[shape];
    assert.ok(bb, '缺少 LEAF_BBOX');
    assert.ok(bb.w > 0.2 && bb.h > 0.5, `外接盒尺寸不合理 w=${bb.w} h=${bb.h}`);
    assert.ok(bb.cx >= 0.42 && bb.cx <= 0.58 && bb.cy >= 0.42 && bb.cy <= 0.58, '外接盒应居中');
    assert.ok(Math.abs(bb.x1 - bb.x0 - bb.w) < 1e-9 && Math.abs(bb.y1 - bb.y0 - bb.h) < 1e-9);

    const prims = LEAF_PRIMITIVES(shape);
    assert.ok(Array.isArray(prims) && prims.length > 0);
    assert.deepEqual(LEAF_PRIMITIVES(shape), prims, '叶形原语须确定性');
    const bodies = prims.filter((p) => p.role === 'body');
    assert.ok(bodies.length > 0, '必须有 body 原语');
    for (const p of prims) {
      assert.ok(Array.isArray(p.pts) && p.pts.length >= 2);
      for (const [x, y] of p.pts) {
        assert.ok(Number.isFinite(x) && Number.isFinite(y));
        assert.ok(x >= -0.05 && x <= 1.05 && y >= -0.05 && y <= 1.05, `原语坐标越界 (${x}, ${y})`);
      }
    }

    if (shape === 'pine') {
      assert.deepEqual(D0_QUAD.pine.w, [0.42, 0.58]);
    } else {
      const target = TARGET_BW[shape];
      for (const i of [0, 1]) {
        assert.ok(Math.abs(D0_QUAD[shape].w[i] * bb.w - target[i]) < 1e-9, 'D0 画叶物理宽不等于目标叶宽');
      }
      assert.ok(Math.abs((D0_QUAD[shape].aspect * bb.h) / bb.w - BLADE_RATIO[shape]) < 1e-9, 'D0 网格 aspect 拉伸比不精确');
    }
  });

  test(`${shape}: 叶簇喷雾布局确定性、裁切框比例与尺寸预算自洽`, () => {
    const spec = clusterSpec(shape);
    assert.deepEqual(clusterSpec(shape), spec, '喷雾布局须确定性');
    assert.ok(Array.isArray(spec.twigs) && spec.twigs.length > 0, '喷雾须包含细枝 twigs');
    for (const t of spec.twigs) {
      for (const k of ['x0', 'y0', 'x1', 'y1', 'w']) assert.ok(Number.isFinite(t[k]), `twig.${k} 非有限`);
      assert.ok(t.w > 0);
    }

    const [minN, maxN] = LEAF_COUNT_RANGE[shape];
    assert.ok(spec.leaves.length >= minN && spec.leaves.length <= maxN, `叶数 ${spec.leaves.length} 不在 [${minN}, ${maxN}]`);
    assert.equal(spec.targetSpan, TARGET_SPAN[shape]);
    assert.ok(Math.abs(spec.meanSpan - mean(spec.leaves.map((l) => l.span))) < 1e-9, 'meanSpan 不等于 leaves.span 均值');
    assert.ok(Math.abs(spec.baseCardW - spec.targetSpan / spec.meanSpan) < 1e-12, 'baseCardW 公式不符');
    assert.ok(Math.abs(baseCardWidth(shape) - spec.baseCardW) < 1e-12);
    assert.ok(spec.baseCardW >= BASE_W_RANGE[shape][0] && spec.baseCardW <= BASE_W_RANGE[shape][1], `baseCardW ${spec.baseCardW} 超区间 ${BASE_W_RANGE[shape]}`);

    const [u0, v0, du, dv] = spec.crop;
    for (const v of spec.crop) assert.ok(v >= 0 && v <= 1);
    assert.ok(u0 + du <= 1 && v0 + dv <= 1);
    assert.ok(Math.abs(u0 - (0.5 - du / 2)) < 1e-12);
    assert.ok(Math.abs(v0 - (0.5 - dv / 2)) < 1e-12);
    assert.ok(Math.abs(dv / du - CARD_ASPECT[shape]) < 1e-12, 'crop 像素宽高比须等于 CARD_ASPECT');

    // 每张卡上的每片叶旋转后不超出窗口 [-0.5,0.5]（x 按窗宽、y 按窗高计）
    for (const l of spec.leaves) {
      assert.ok(Math.abs(l.x) <= 0.5 && Math.abs(l.y) <= 0.5);
      const c = Math.abs(Math.cos(l.rot));
      const s = Math.abs(Math.sin(l.rot));
      const hx = 0.5 * (c * l.span + s * l.span * l.bladeRatio);
      const hy = (0.5 * (s * l.span + c * l.span * l.bladeRatio)) / CARD_ASPECT[shape];
      assert.ok(Math.abs(l.x) + hx <= 0.502, `叶旋转后超出左/右边界: |x|+hx=${Math.abs(l.x) + hx}`);
      assert.ok(Math.abs(l.y) + hy <= 0.502, `叶旋转后超出上/下边界: |y|+hy=${Math.abs(l.y) + hy}`);
      assert.ok(l.span > 0 && l.bladeRatio > 0);
      assert.ok(l.shade >= 0.5 && l.shade <= 1.0);
      assert.ok(l.tiltX >= -0.5 && l.tiltX <= 0.5 && l.tiltY >= -0.5 && l.tiltY <= 0.5);
    }

    // 单卡喷雾盒面积总填充率（物理叶长宽和窗尺寸归一）：保证喷雾内叶片密集重叠而非稀疏散点
    let areaSum = 0;
    for (const l of spec.leaves) {
      // 每片叶物理宽 = span（卡宽单位），物理高 = span*bladeRatio（卡宽单位），窗高 = CARD_ASPECT 卡宽单位
      areaSum += (l.span * l.span * l.bladeRatio) / CARD_ASPECT[shape];
    }
    assert.ok(areaSum >= MIN_BOX_AREA_FILL[shape], `${shape} 单卡布局叶面积填充度 ${areaSum.toFixed(3)} 过低（树冠会显稀）`);

    const shades = spec.leaves.map((l) => l.shade);
    assert.ok(Math.max(...shades) - Math.min(...shades) >= 0.15, '簇内明暗 shade 须有层次差异');
  });
}

test('竹与桦的叶尖方向体现下垂而非随机莲花座', () => {
  const bamboo = clusterSpec('bamboo').leaves;
  assert.ok(bamboo.filter((l) => Math.cos(l.rot) < -0.1).length / bamboo.length >= 0.8, '竹叶须 ≥80% 向下扇形');
  const birch = clusterSpec('birch').leaves;
  assert.ok(birch.filter((l) => Math.cos(l.rot) < 0).length / birch.length >= 0.7, '桦叶须 ≥70% 向下垂');
});

test('细枝 twigs 落在窗口内且与叶片附着位置一致（防 aspect 重复相除与枝叶脱节）', () => {
  // 点到线段距离（物理卡宽单位坐标系）
  const distToSeg = (px, py, x0, y0, x1, y1) => {
    const dx = x1 - x0, dy = y1 - y0;
    const l2 = dx * dx + dy * dy || 1e-12;
    const u = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l2));
    return Math.hypot(px - (x0 + u * dx), py - (y0 + u * dy));
  };
  for (const shape of SHAPES) {
    const spec = clusterSpec(shape);
    const aspect = CARD_ASPECT[shape];
    for (const tw of spec.twigs) {
      for (const k of ['x0', 'x1']) assert.ok(tw[k] >= -0.495 && tw[k] <= 0.495, `${shape} twig.${k}=${tw[k]} 越出窗口 [-0.495,0.495]`);
      for (const k of ['y0', 'y1']) assert.ok(tw[k] >= -0.495 && tw[k] <= 0.495, `${shape} twig.${k}=${tw[k]} 越出窗高分数 [-0.495,0.495]`);
    }
    let attached = 0;
    for (const l of spec.leaves) {
      const lx = l.x;
      const lyPhys = l.y * aspect; // l.y 为窗高分数 → 物理卡宽单位高度
      const maxDist = Math.max(0.07, l.span * l.bladeRatio * 0.62);
      let near = false;
      for (const tw of spec.twigs) {
        const d = distToSeg(lx, lyPhys, tw.x0, tw.y0 * aspect, tw.x1, tw.y1 * aspect);
        if (d <= maxDist) { near = true; break; }
      }
      if (near) attached++;
    }
    const frac = attached / spec.leaves.length;
    assert.ok(frac >= 0.92, `${shape} 仅 ${(frac * 100).toFixed(1)}% 叶片贴近细枝（要求 >=92%，说明枝叶脱节）`);
  }
});
