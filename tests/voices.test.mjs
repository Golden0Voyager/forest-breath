import test from 'node:test';
import assert from 'node:assert/strict';
import { BOWL_VOICE, bowlFrequencyPlan, bowlStrike, breathCue } from '../src/audio/voices.js';

function mockAudio() {
  const sources = [];
  const oscillators = [];
  const gains = [];
  const param = () => {
    const calls = [];
    const record = (method) => (...args) => {
      calls.push({ method, args });
    };
    return {
      value: 0,
      calls,
      setValueAtTime: record('setValueAtTime'),
      linearRampToValueAtTime: record('linearRampToValueAtTime'),
      exponentialRampToValueAtTime: record('exponentialRampToValueAtTime'),
      setTargetAtTime: record('setTargetAtTime'),
      cancelScheduledValues: record('cancelScheduledValues'),
    };
  };
  const node = () => ({
    disconnected: false,
    connect(target) { return target; },
    disconnect() { this.disconnected = true; },
  });
  const ctx = {
    currentTime: 0,
    createGain() {
      const g = { ...node(), gain: param() };
      gains.push(g);
      return g;
    },
    createBiquadFilter() { return { ...node(), frequency: param(), Q: param() }; },
    createOscillator() {
      const o = { ...node(), frequency: param(), start() {}, stop() {} };
      oscillators.push(o);
      return o;
    },
    createBufferSource() {
      const s = { ...node(), start() {}, stop() {} };
      sources.push(s);
      return s;
    },
  };
  const eng = {
    ctx,
    bus: { bowl: node() },
    breathBus: node(),
    buffers: { whiteA: {}, pinkA: {} },
    panner: () => node(),
    emit() {},
  };
  return { eng, gains, sources, oscillators };
}

test('噪声起音结束不得断开颂钵总线，最长泛音结束后才清理', () => {
  const { eng, gains, sources, oscillators } = mockAudio();
  bowlStrike(eng, 0, { x: 0, y: 1, z: -1 }, 220, 1);
  const bus = gains[0];
  assert.equal(sources.length, 1);
  assert.equal(oscillators.length, 8);
  sources[0].onended?.();
  assert.equal(bus.disconnected, false, '80ms 噪声结束不得切断泛音');
  oscillators[0].onended?.();
  assert.equal(bus.disconnected, true, '最长基频结束后释放共享节点');
});

test('清透颂钵使用柔和起音、低电平高阶泛音与长基频衰减', () => {
  assert.deepEqual(BOWL_VOICE.ratios, [1, 2.01, 3.9, 5.8]);
  assert.deepEqual(BOWL_VOICE.amps, [1, 0.38, 0.16, 0.055]);
  assert.equal(BOWL_VOICE.attack, 0.026);
  assert.equal(BOWL_VOICE.strikeFrequency, 1250);
  assert.equal(BOWL_VOICE.strikeLevel, 0.025);
  assert.ok(BOWL_VOICE.decays[0] >= 16);
  assert.ok(BOWL_VOICE.strikeFrequency < 2200);
  assert.ok(BOWL_VOICE.strikeLevel < 0.06);
});

test('bowlFrequencyPlan 对全部场景音高返回有限、递减的泛音计划', () => {
  for (const f0 of [60, 164.81, 220, 293.66, 800]) {
    const plan = bowlFrequencyPlan(f0);
    assert.equal(plan.length, 4);
    for (const part of plan) {
      assert.equal(part.frequencies.length, 2);
      for (const f of part.frequencies) assert.ok(Number.isFinite(f) && f > 0);
      assert.ok(Number.isFinite(part.gain) && part.gain > 0);
      assert.ok(Number.isFinite(part.decay) && part.decay > 0);
    }
    assert.ok(plan[0].gain > plan[3].gain);
    assert.ok(plan[0].decay > plan[3].decay);
  }
});

test('吸气后屏息与呼气后屏息都保持静音，不创建任何提示音节点', () => {
  const { eng, gains, sources, oscillators } = mockAudio();
  assert.equal(breathCue(eng, 0, 'holdIn', 4), null);
  assert.equal(breathCue(eng, 0, 'holdOut', 4), null);
  assert.equal(sources.length, 0, '屏息不应创建缓冲源');
  assert.equal(oscillators.length, 0, '屏息不应创建振荡器');
  assert.equal(gains.length, 0, '屏息不应创建增益节点');
});

test('呼吸提示音可取消：独立增益淡出到 0 且重复调用只生效一次', () => {
  const { eng, gains } = mockAudio();
  const stop = breathCue(eng, 0, 'in', 4);
  assert.equal(typeof stop, 'function');
  const cue = gains[0];
  assert.ok(cue, '提示音应经过独立增益节点');

  stop();
  stop();

  const fades = cue.gain.calls.filter((call) => call.method === 'setTargetAtTime' && call.args[0] === 0);
  assert.equal(fades.length, 1, '取消只应执行一次淡出');
  assert.ok(
    cue.gain.calls.some((call) => call.method === 'cancelScheduledValues'),
    '取消前应清除已排程的增益变化',
  );
});

test('吸气与呼气仍会生成呼吸提示音', () => {
  for (const kind of ['in', 'out']) {
    const { eng, sources, oscillators } = mockAudio();
    breathCue(eng, 0, kind, 4);
    assert.equal(sources.length, 1, `${kind} 应创建缓冲源`);
    assert.equal(oscillators.length, 1, `${kind} 应创建振荡器`);
  }
});
