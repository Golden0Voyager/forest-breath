import test from 'node:test';
import assert from 'node:assert/strict';
import { groundShadowData, GROUND_SHADOW_RADIUS } from '../src/scene/shadows.js';

test('groundShadowData：无树全亮，树冠投影中心变暗，远角保持全亮', () => {
  const sun = [0, 1, 0];
  const empty = groundShadowData([], sun);
  assert.equal(empty.length, 256 * 256);
  assert.ok(empty.every((v) => v === 255));

  const tree = { x: 0, y: 0, z: 0, h: 10, crown: { x: 0, y: 10, z: 0, r: 3 } };
  const data = groundShadowData([tree], sun);
  const at = (x, z) => {
    const size = 256;
    const ix = Math.min(size - 1, Math.max(0, Math.floor((x / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size)));
    const iz = Math.min(size - 1, Math.max(0, Math.floor((z / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size)));
    return data[iz * size + ix];
  };
  assert.ok(at(0, 0) < 160, '树冠正下方应被树影压暗');
  assert.equal(at(35, 35), 255, '远处角落应不受影响');
});

test('groundShadowData：斜射太阳把树影推离树根', () => {
  const sun = [0.6, 0.6, 0];
  const tree = { x: 0, y: 0, z: 0, h: 8, crown: { x: 0, y: 8, z: 0, r: 2.5 } };
  const data = groundShadowData([tree], sun);
  const size = 256;
  const at = (x, z) => {
    const ix = Math.floor((x / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size);
    const iz = Math.floor((z / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size);
    return data[iz * size + ix];
  };
  assert.ok(at(-8, 0) < 200);
  assert.ok(at(-8, 0) < at(8, 0));
});
