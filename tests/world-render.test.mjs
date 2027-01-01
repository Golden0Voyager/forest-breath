import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/scene/world.js';
import fs from 'node:fs';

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

test('_shouldSkipPreheat：暂停、切场景 pending、薄雾 fade>0.05 或空闲预算不足时让位', () => {
  const w = Object.assign(Object.create(World.prototype), { paused: false, pending: null, fade: 0 });
  assert.equal(w._shouldSkipPreheat({ timeRemaining: () => 500 }), false, '正常运行且有充足空闲预算时不让位');
  assert.equal(w._shouldSkipPreheat(), false, 'setTimeout 回退无 deadline 时正常运行');

  w.paused = true;
  assert.equal(w._shouldSkipPreheat({ timeRemaining: () => 500 }), true, '暂停时必须让位');
  w.paused = false; w.pending = { id: 'pine' };
  assert.equal(w._shouldSkipPreheat({ timeRemaining: () => 500 }), true, 'pending 切场景排队中必须让位');
  w.pending = null; w.fade = 0.1;
  assert.equal(w._shouldSkipPreheat({ timeRemaining: () => 500 }), true, '薄雾 fade > 0.05 时必须让位');
  w.fade = 0;
  assert.equal(w._shouldSkipPreheat({ timeRemaining: () => 30 }), true, '空闲预算 <60ms 不足以安全生成整批纹理时让位');
});

test('_scheduleTexturePreheat 在暂停时不生成纹理、不改 _preheatScheduled 死锁且稍后重排', () => {
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  let idleCb = null, createCalls = 0;
  const timeouts = [];
  try {
    globalThis.window = { requestIdleCallback: (cb) => { idleCb = cb; return 1; } };
    globalThis.document = { hidden: false, createElement: () => { createCalls++; return {}; } };
    const w = Object.assign(Object.create(World.prototype), {
      _preheatScheduled: false, paused: true, pending: null, fade: 0, tier: 'high',
      renderer: { initTexture: () => { throw new Error('暂停时不应上传纹理'); } },
    });
    w._scheduleTexturePreheat();
    assert.equal(typeof idleCb, 'function', '已注册空闲回调');
    // 拦截 setTimeout 防后台定时器外泄
    const origST = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms) => { timeouts.push({ fn, ms }); return 1; };
    try {
      idleCb({ timeRemaining: () => 500 });
    } finally {
      globalThis.setTimeout = origST;
    }
    assert.equal(createCalls, 0, '暂停期间回调不得调用 canvas 生成纹理');
    assert.equal(w._preheatScheduled, false, '跳过后 _preheatScheduled 必须复位为 false 以便后续再调度');
    assert.ok(timeouts.length === 1 && timeouts[0].ms >= 300, '暂停跳过后应延迟重排而非立即热空转');
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  }
});

test('composer 初始化与 bloom 质量标志语义一致（_syncBloomFlag 跟随 pixelRatio 阈值且 _applyScene 调用）', () => {
  assert.ok(World.toString().includes('this.composer = null'), 'World 构造器须显式初始化 this.composer = null');
  const w = { q: { pixelRatio: 2, bloom: false } };
  for (const [pr, expected] of [[2, true], [1.5, true], [1.49, false], [1.0, false]]) {
    w.q.pixelRatio = pr; w.q.bloom = !expected;
    World.prototype._syncBloomFlag.call(w);
    assert.equal(w.q.bloom, expected, `pixelRatio=${pr} 时 q.bloom 应为 ${expected}`);
  }
  assert.ok(World.prototype._applyScene.toString().includes('this._syncBloomFlag()'), '_applyScene 必须调用 _syncBloomFlag 使 _composerFailed 与 q.bloom 同步复位');

  const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes('world.paused = paused'), 'main.js togglePlay 必须把暂停状态同步到 world.paused');
  assert.ok(mainSrc.includes('world.paused = false'), 'main.js restart 必须把 world.paused 复位为 false');
});

test('_applyScene 仅对竹林启用滑翔滚叶', () => {
  const src = World.prototype._applyScene.toString();
  const assignment = "f.uFallBamboo.value = vis.species === 'bamboo' ? 1 : 0;";
  const at = src.indexOf(assignment);
  assert.ok(at >= 0, '_applyScene 必须按 vis.species 设置 uFallBamboo');
  const uniformsAt = src.indexOf('const f = M.falling.uniforms;');
  const speedAt = src.indexOf('f.uFallSpeed.value = vis.fall.speed;');
  assert.ok(at > uniformsAt && at < speedAt, '竹种开关必须与落叶 uniforms 一起更新');
});
