import test from 'node:test';
import assert from 'node:assert/strict';
import { bowlStrike } from '../src/audio/voices.js';

function mockAudio() {
  const sources = [];
  const oscillators = [];
  const gains = [];
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    setTargetAtTime() {},
  });
  const node = () => ({
    disconnected: false,
    connect(target) { return target; },
    disconnect() { this.disconnected = true; },
  });
  const ctx = {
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
    buffers: { whiteA: {} },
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
