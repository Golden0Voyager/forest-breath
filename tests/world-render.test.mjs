import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/scene/world.js';

function makeMockRenderer() {
  return {
    _rt: null,
    autoClear: true,
    clearCalls: 0,
    renderCalls: [],
    failDirect: false,
    setRenderTarget(rt) { this._rt = rt; },
    getRenderTarget() { return this._rt; },
    clear() { this.clearCalls++; },
    render(scene, cam) {
      if (this.failDirect) throw new Error('direct render failed');
      this.renderCalls.push({ rt: this._rt, autoClear: this.autoClear });
    },
  };
}

test('_renderFrameSafe：composer 中途改 target/autoClear 后抛错，兜底直渲前必须恢复 renderer 状态', () => {
  const renderer = makeMockRenderer();
  const staleRT = { tag: 'disposed-internal-rt' };
  let disposedComposer = false;
  const fakeComposer = {
    render() {
      // 模拟 RenderPass 等中途 pass 先把状态切到离屏 RT 与 autoClear=false 再抛错
      renderer.setRenderTarget(staleRT);
      renderer.autoClear = false;
      throw new Error('simulated mid-pass composer failure');
    },
    dispose() { disposedComposer = true; },
  };
  const w = Object.create(World.prototype);
  Object.assign(w, {
    renderer,
    q: { bloom: true },
    composer: fakeComposer,
    composerBundle: { composer: fakeComposer },
    scene: { tag: 'scene' },
    camera: { tag: 'cam' },
    sceneCfg: { visual: { bloom: 0.36 } },
  });

  w._renderFrameSafe();

  assert.equal(w.q.bloom, false, '失败后必须关闭 bloom');
  assert.equal(w.composer, null);
  assert.equal(w.composerBundle, null);
  assert.ok(disposedComposer, '必须释放 composer 内部资源');
  assert.equal(renderer.getRenderTarget(), null, '直渲前 renderTarget 必须重置为 null（默认画布）');
  assert.equal(renderer.autoClear, true, 'autoClear 必须恢复为 true');
  assert.equal(renderer.renderCalls.length, 1, '必须调用一次直接渲染');
  assert.equal(renderer.renderCalls[0].rt, null, '直接 render 调用时绑定目标必须为 null');
  assert.equal(renderer.renderCalls[0].autoClear, true, '直接 render 调用时 autoClear 必须为 true');
});

test('_renderFrameSafe：composer 正常时走 composer.render，不触发直渲回退', () => {
  const renderer = makeMockRenderer();
  let composerCalls = 0;
  const w = Object.create(World.prototype);
  Object.assign(w, {
    renderer,
    q: { bloom: true },
    composer: { render() { composerCalls++; } },
    composerBundle: { compositePass: { uniforms: { uExposure: { value: 0 }, uBloomStrength: { value: 0 } } } },
    scene: {},
    camera: {},
    sceneCfg: { visual: { bloom: 0.3 } },
  });
  w._renderFrameSafe();
  assert.equal(composerCalls, 1);
  assert.equal(renderer.renderCalls.length, 0);
  assert.equal(w.q.bloom, true);
});

test('_renderFrameSafe：composer 与直渲都失败时不向外抛异常（保持 RAF 循环存活）', () => {
  const renderer = makeMockRenderer();
  renderer.failDirect = true;
  const fakeComposer = {
    render() {
      renderer.setRenderTarget({ tag: 'bad' });
      renderer.autoClear = false;
      throw new Error('composer fail');
    },
  };
  const w = Object.create(World.prototype);
  Object.assign(w, {
    renderer,
    q: { bloom: true },
    composer: fakeComposer,
    composerBundle: { composer: fakeComposer },
    scene: {},
    camera: {},
    sceneCfg: { visual: { bloom: 0.3 } },
  });
  assert.doesNotThrow(() => w._renderFrameSafe());
  assert.equal(renderer.getRenderTarget(), null, '即使直渲失败也要把目标复位到默认画布');
});
