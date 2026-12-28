import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/scene/world.js';
import { makeShared } from '../src/scene/glsl.js';
import { createShadowTarget } from '../src/scene/shadows.js';

function makeMockWorld(tier = 'high') {
  const shared = makeShared();
  // 无 WebGL 上下文下用带 dispose 标记的轻量对象模拟 depthTexture/RT，绑定身份用同一引用判断
  const fallbackTex = { isDepthTexture: true, tag: 'fallback' };
  const fallbackRT = { depthTexture: fallbackTex };
  const shadowRT = createShadowTarget(32);
  const shadowTex = shadowRT.depthTexture;
  return {
    w: {
      shared,
      tier,
      q: { shadows: true },
      shadowRT,
      shadowFallbackRT: fallbackRT,
      _applyShadowState: World.prototype._applyShadowState,
    },
    shadowTex,
    fallbackTex,
    shadowRT,
  };
}

test('_applyShadowState：high 且实时阴影开启时绑定 shadowRT.depthTexture 且不释放 RT', () => {
  const { w, shadowTex, shadowRT } = makeMockWorld('high');
  w.shared.uShadowMap.value = shadowTex;
  w._applyShadowState();
  assert.equal(w.shared.uShadowOn.value, 1);
  assert.equal(w.shared.uGroundShadowAmt.value, 0);
  assert.ok(Math.abs(w.shared.uDappleAmt.value - 0.35) < 1e-9);
  assert.equal(w.shared.uShadowMap.value, shadowTex);
  assert.equal(w.shadowRT, shadowRT);
  shadowRT.dispose();
});

test('_applyShadowState：中档/关闭 q.shadows 降级时必须切到常驻回退深度纹理并释放旧 shadowRT（先切绑定后释放）', () => {
  for (const tier of ['medium', 'high']) {
    const { w, shadowTex, fallbackTex, shadowRT } = makeMockWorld(tier);
    w.shared.uShadowMap.value = shadowTex;
    if (tier === 'high') w.q.shadows = false; // 模拟降级关闭 q.shadows
    const order = [];
    const origDtDispose = shadowRT.depthTexture.dispose.bind(shadowRT.depthTexture);
    shadowRT.depthTexture.dispose = () => {
      // 释放时 uniform 必须已经切离被释放纹理
      assert.notEqual(w.shared.uShadowMap.value, shadowTex, '释放旧深度纹理前必须先切走 uShadowMap 绑定');
      order.push('dt');
      origDtDispose();
    };
    w._applyShadowState();
    assert.equal(w.shared.uShadowOn.value, 0);
    assert.equal(w.shared.uGroundShadowAmt.value, 1);
    assert.equal(w.shared.uDappleAmt.value, 1);
    assert.equal(w.shared.uShadowMap.value, fallbackTex, '非实时阴影必须绑定 shadowFallbackRT.depthTexture');
    assert.equal(w.shadowRT, null, '旧 shadowRT 必须置空释放');
    assert.ok(order.includes('dt'), '旧 depthTexture 应被释放');
  }
});

test('_applyShadowState：high 但未烘焙出 shadowRT 时回退到常驻深度纹理', () => {
  const shared = makeShared();
  const fallbackTex = { tag: 'fb' };
  const w = {
    shared,
    tier: 'high',
    q: { shadows: true },
    shadowRT: null,
    shadowFallbackRT: { depthTexture: fallbackTex },
  };
  World.prototype._applyShadowState.call(w);
  assert.equal(shared.uShadowOn.value, 0);
  assert.equal(shared.uShadowMap.value, fallbackTex);
});
