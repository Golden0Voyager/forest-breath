// 一次性的声音事件：鸟鸣、蛙声、颂钵、竹竿相碰、雨滴、远雷、呼吸提示。
// 每个事件都会通过 eng.emit 通知画面，让声音与视觉落在同一处。

import { gain, biquad } from './layers.js';
import { clamp } from '../util/math.js';

/** birdCall 支持的鸟鸣音色，供配置自检使用。 */
export const BIRD_VOICES = ['warbler', 'tit', 'trill', 'flute', 'cuckoo', 'owl', 'chirp'];

const WAVES = new WeakMap();
function whistleWave(ctx) {
  let w = WAVES.get(ctx);
  if (!w) {
    w = ctx.createPeriodicWave(new Float32Array([0, 0, 0, 0]), new Float32Array([0, 1, 0.16, 0.05]));
    WAVES.set(ctx, w);
  }
  return w;
}

const cleanup = (src, nodes) => {
  src.onended = () => {
    for (const n of nodes) {
      try {
        n.disconnect();
      } catch {
        /* 已断开 */
      }
    }
  };
};

function movePanner(pan, from, to, t0, t1) {
  if (pan.positionX) {
    pan.positionX.setValueAtTime(from.x, t0);
    pan.positionY.setValueAtTime(from.y, t0);
    pan.positionZ.setValueAtTime(from.z, t0);
    pan.positionX.linearRampToValueAtTime(to.x, t1);
    pan.positionY.linearRampToValueAtTime(to.y, t1);
    pan.positionZ.linearRampToValueAtTime(to.z, t1);
  } else {
    pan.setPosition(from.x, from.y, from.z);
  }
}

/** 鸟鸣：一支振荡器上排好一串音符，声像沿飞行路径移动。 */
export function birdCall(eng, t0, species, from, to, rng) {
  const ctx = eng.ctx;
  const osc = ctx.createOscillator();
  osc.setPeriodicWave(whistleWave(ctx));
  const f = osc.frequency;
  const vca = gain(ctx, 0);
  const g = vca.gain;
  let t = t0;
  let vibrato = 0;

  const note = (f0, f1, d, amp, gap = 0) => {
    const a = Math.min(0.012, d * 0.3);
    const r = Math.min(0.03, d * 0.45);
    f.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) f.exponentialRampToValueAtTime(f1, t + d);
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(amp, t + a);
    g.setValueAtTime(amp, t + d - r);
    g.linearRampToValueAtTime(0, t + d);
    t += d + gap;
  };

  switch (species) {
    case 'warbler': {
      const n = 4 + Math.floor(rng() * 5);
      let base = 2800 + rng() * 1800;
      for (let i = 0; i < n; i++) {
        const f0 = base * (0.85 + rng() * 0.4);
        const f1 = f0 * (0.8 + rng() * 0.45);
        note(f0, f1, 0.05 + rng() * 0.07, 0.5, 0.03 + rng() * 0.05);
        base = clamp(base * (0.9 + rng() * 0.2), 2400, 5600);
      }
      break;
    }
    case 'tit': {
      const hi = 4000 + rng() * 500;
      note(hi, hi * 0.97, 0.24, 0.5, 0.1);
      note(hi * 0.81, hi * 0.8, 0.32, 0.45);
      break;
    }
    case 'trill': {
      const n = 10 + Math.floor(rng() * 10);
      const base = 4800 + rng() * 900;
      const step = 0.045 + rng() * 0.015;
      for (let i = 0; i < n; i++) {
        const ff = base * (1 + 0.06 * Math.sin(i * 1.7));
        note(ff, ff * 0.94, step * 0.6, 0.4, step * 0.4);
      }
      break;
    }
    case 'flute': {
      const n = 3 + Math.floor(rng() * 3);
      let base = 1700 + rng() * 700;
      for (let i = 0; i < n; i++) {
        note(base, base * (0.82 + rng() * 0.4), 0.16 + rng() * 0.14, 0.55, 0.06 + rng() * 0.08);
        base = clamp(base * (0.85 + rng() * 0.35), 1500, 2900);
      }
      vibrato = 0.02;
      break;
    }
    case 'cuckoo': {
      note(760, 745, 0.17, 0.5, 0.12);
      note(610, 600, 0.26, 0.5);
      break;
    }
    case 'owl': {
      const base = 330 + rng() * 50;
      note(base, base * 0.96, 0.28, 0.6, 0.14);
      note(base * 1.02, base * 0.95, 0.2, 0.55, 0.08);
      note(base * 0.98, base * 0.9, 0.42, 0.6);
      vibrato = 0.012;
      break;
    }
    case 'chirp': {
      const base = 3200 + rng() * 800;
      note(base, base * 0.81, 0.09, 0.4);
      break;
    }
    default:
      note(3200 + rng() * 800, 2600, 0.09, 0.4);
  }

  const dur = t - t0;
  const dist = Math.hypot(from.x, from.z);
  const lp = biquad(ctx, 'lowpass', dist > 22 ? 4200 : 7500, 0.5);
  const pan = eng.panner(from, { model: 'HRTF' });
  movePanner(pan, from, to, t0, t0 + Math.max(dur, 0.8));
  osc.connect(lp).connect(vca).connect(pan).connect(eng.bus.birds);
  const extra = [];
  if (vibrato) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5 + rng() * 2;
    const lg = gain(ctx, 3000 * vibrato);
    lfo.connect(lg).connect(f);
    lfo.start(t0);
    lfo.stop(t0 + dur + 0.1);
    extra.push(lfo, lg);
  }
  osc.start(t0);
  osc.stop(t0 + dur + 0.1);
  cleanup(osc, [lp, vca, pan, ...extra]);
  eng.emit('bird', { t: t0, dur, from, to, species });
  return dur;
}

/** 蛙鸣：低频锯齿波经调幅的"呱—呱"。 */
export function frogCroak(eng, t, pos, rng) {
  const ctx = eng.ctx;
  const base = 430 + rng() * 260;
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  const lp = biquad(ctx, 'lowpass', 1500, 2);
  const am = gain(ctx, 0.5);
  const lfo = ctx.createOscillator();
  lfo.type = 'square';
  lfo.frequency.value = 24 + rng() * 12;
  const lg = gain(ctx, 0.5);
  lfo.connect(lg).connect(am.gain);
  const vca = gain(ctx, 0);
  const f = osc.frequency;
  const g = vca.gain;
  const part = (t0, mult, d, amp) => {
    f.setValueAtTime(base * mult * 0.92, t0);
    f.linearRampToValueAtTime(base * mult, t0 + d * 0.5);
    f.linearRampToValueAtTime(base * mult * 0.95, t0 + d);
    g.setValueAtTime(0, t0);
    g.linearRampToValueAtTime(amp, t0 + 0.015);
    g.setValueAtTime(amp, t0 + d - 0.04);
    g.linearRampToValueAtTime(0, t0 + d);
  };
  part(t, 1, 0.14 + rng() * 0.06, 0.5);
  part(t + 0.24 + rng() * 0.06, 1.22, 0.2 + rng() * 0.08, 0.6);
  const end = t + 0.75;
  const pan = eng.panner(pos, { model: 'HRTF' });
  osc.connect(lp).connect(am).connect(vca).connect(pan).connect(eng.bus.insects);
  osc.start(t);
  lfo.start(t);
  osc.stop(end);
  lfo.stop(end);
  cleanup(osc, [lp, am, vca, pan, lg, lfo]);
  eng.emit('frog', { t, pos });
}

/** 颂钵音色：非谐泛音列、柔和木质起音与各分音的衰减时间。 */
export const BOWL_VOICE = Object.freeze({
  ratios: Object.freeze([1, 2.01, 3.9, 5.8]),
  amps: Object.freeze([1, 0.38, 0.16, 0.055]),
  decays: Object.freeze([16, 11, 6.5, 3.2]),
  level: 0.085,
  attack: 0.026,
  beat: 0.18,
  strikeFrequency: 1250,
  strikeQ: 0.75,
  strikeLevel: 0.025,
  strikeAttack: 0.006,
  strikeDecay: 0.075,
});

/** 由基频生成四组成对拍频的泛音计划；频率、增益与衰减均为有限正值。 */
export function bowlFrequencyPlan(f0) {
  const base = clamp(f0, 60, 800);
  return BOWL_VOICE.ratios.map((ratio, i) => ({
    frequencies: [-1, 1].map((det) => base * ratio + det * BOWL_VOICE.beat * (1 + i * 0.5)),
    gain: BOWL_VOICE.amps[i] * BOWL_VOICE.level,
    decay: BOWL_VOICE.decays[i],
  }));
}

/** 颂钵：非谐泛音 + 成对拍频，悠长衰减。 */
export function bowlStrike(eng, t, pos, f0, amp = 1) {
  const ctx = eng.ctx;
  const bus = gain(ctx, 1);
  const pan = eng.panner(pos, { model: 'HRTF' });
  const plan = bowlFrequencyPlan(f0);
  const nodes = [bus, pan];
  let longest = null;
  plan.forEach((part, i) => {
    for (const frequency of part.frequencies) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = frequency;
      const g = gain(ctx, 0);
      const a = part.gain * amp;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(a, t + BOWL_VOICE.attack + i * 0.006);
      g.gain.setTargetAtTime(0, t + 0.08, part.decay / 6.9);
      o.connect(g).connect(bus);
      o.start(t);
      o.stop(t + part.decay * 1.2 + 0.5);
      if (!longest || part.decay > longest.decay) longest = { node: o, decay: part.decay };
      nodes.push(g);
    }
  });
  // 敲击瞬间的"叮"
  const src = ctx.createBufferSource();
  src.buffer = eng.buffers.whiteA;
  const bp = biquad(ctx, 'bandpass', BOWL_VOICE.strikeFrequency, BOWL_VOICE.strikeQ);
  const sg = gain(ctx, 0);
  sg.gain.setValueAtTime(0, t);
  sg.gain.linearRampToValueAtTime(BOWL_VOICE.strikeLevel * amp, t + BOWL_VOICE.strikeAttack);
  sg.gain.exponentialRampToValueAtTime(0.0001, t + BOWL_VOICE.strikeDecay);
  src.connect(bp).connect(sg).connect(bus);
  src.start(t, 0.5, BOWL_VOICE.strikeDecay + 0.02);
  nodes.push(bp, sg);
  bus.connect(pan).connect(eng.bus.bowl);
  cleanup(longest.node, nodes);
  eng.emit('bowl', { t, pos, f0 });
}

/** 竹竿相碰：窄带共振的短促"笃"。 */
export function bambooKnock(eng, t, pos, rng, strength = 1) {
  const ctx = eng.ctx;
  const src = ctx.createBufferSource();
  src.buffer = eng.buffers.whiteA;
  const f0 = 420 + rng() * 620;
  const bp1 = biquad(ctx, 'bandpass', f0, 38);
  const bp2 = biquad(ctx, 'bandpass', f0 * 2.63, 22);
  const vca = gain(ctx, 0);
  const vca2 = gain(ctx, 0);
  const d = 0.06 + rng() * 0.08;
  const amp = (1.0 + rng() * 1.0) * strength;
  for (const [v, a] of [[vca, amp], [vca2, amp * 0.45]]) {
    v.gain.setValueAtTime(0, t);
    v.gain.linearRampToValueAtTime(a, t + 0.0015);
    v.gain.exponentialRampToValueAtTime(0.0001, t + d);
    v.gain.setValueAtTime(0, t + d + 0.01);
  }
  const pan = eng.panner(pos, { model: 'HRTF' });
  src.connect(bp1).connect(vca).connect(pan);
  src.connect(bp2).connect(vca2).connect(pan);
  pan.connect(eng.bus.leaves);
  src.start(t, rng() * 3, d + 0.05);
  cleanup(src, [bp1, bp2, vca, vca2, pan]);
  eng.emit('knock', { t, pos, strength });
}

/** 近处的雨滴：音高快速下滑的短促"嗒"。 */
export function rainDrip(eng, t, pos, rng, amp = 1) {
  const ctx = eng.ctx;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  const f0 = 1100 + rng() * 2200;
  const d = 0.025 + rng() * 0.04;
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(f0 * (0.5 + rng() * 0.2), t + d);
  const vca = gain(ctx, 0);
  vca.gain.setValueAtTime(0, t);
  vca.gain.linearRampToValueAtTime(0.22 * amp, t + 0.002);
  vca.gain.exponentialRampToValueAtTime(0.0001, t + d);
  const pan = eng.panner(pos, { model: 'equalpower' });
  osc.connect(vca).connect(pan).connect(eng.bus.rain);
  osc.start(t);
  osc.stop(t + d + 0.02);
  cleanup(osc, [vca, pan]);
}

/** 远雷：低通棕噪的缓慢起伏。 */
export function thunderRumble(eng, t, rng) {
  const ctx = eng.ctx;
  const src = ctx.createBufferSource();
  src.buffer = eng.buffers.brown;
  src.loop = true;
  const lp = biquad(ctx, 'lowpass', 150, 0.7);
  const vca = gain(ctx, 0);
  const g = vca.gain;
  const a = 0.9 + rng() * 0.6;
  const d = 5 + rng() * 3;
  g.setValueAtTime(0, t);
  g.linearRampToValueAtTime(a, t + 0.5);
  g.linearRampToValueAtTime(a * 0.45, t + 1.4);
  g.linearRampToValueAtTime(a * 0.8, t + 2.3);
  g.linearRampToValueAtTime(a * 0.3, t + 3.6);
  g.linearRampToValueAtTime(0, t + d);
  src.connect(lp).connect(vca).connect(eng.bus.rain);
  src.start(t, rng() * 4);
  src.stop(t + d + 0.1);
  cleanup(src, [lp, vca]);
  eng.emit('thunder', { t, dur: d });
}

/** 呼吸提示：气息般的噪声起伏 + 极轻的滑音。两种屏息都保持静音。 */
export function breathCue(eng, t, kind, dur) {
  if (kind !== 'in' && kind !== 'out') return null;
  const ctx = eng.ctx;
  // 每次提示音走独立增益：重启节奏时可以只淡出旧提示，不影响其他声音。
  const cue = gain(ctx, 1);
  const src = ctx.createBufferSource();
  src.buffer = eng.buffers.pinkA;
  src.loop = true;
  const bp = biquad(ctx, 'bandpass', kind === 'in' ? 520 : 900, 0.7);
  const vca = gain(ctx, 0);
  const g = vca.gain;
  const peak = kind === 'in' ? 0.55 : 0.42;
  g.setValueAtTime(0, t);
  g.linearRampToValueAtTime(peak, t + dur * 0.45);
  g.linearRampToValueAtTime(0, t + dur);
  if (kind === 'in') {
    bp.frequency.setValueAtTime(480, t);
    bp.frequency.linearRampToValueAtTime(1100, t + dur);
  } else {
    bp.frequency.setValueAtTime(950, t);
    bp.frequency.linearRampToValueAtTime(420, t + dur);
  }
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  const og = gain(ctx, 0);
  const f = osc.frequency;
  if (kind === 'in') {
    f.setValueAtTime(196, t);
    f.linearRampToValueAtTime(220, t + dur);
  } else {
    f.setValueAtTime(220, t);
    f.linearRampToValueAtTime(174.61, t + dur);
  }
  og.gain.setValueAtTime(0, t);
  og.gain.linearRampToValueAtTime(0.05, t + dur * 0.4);
  og.gain.linearRampToValueAtTime(0, t + dur);
  src.connect(bp).connect(vca).connect(cue);
  osc.connect(og).connect(cue);
  cue.connect(eng.breathBus);
  src.start(t, 1.3);
  src.stop(t + dur + 0.1);
  osc.start(t);
  osc.stop(t + dur + 0.1);
  cleanup(src, [bp, vca, og, osc, cue]);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const now = ctx.currentTime;
    cue.gain.cancelScheduledValues(now);
    cue.gain.setTargetAtTime(0, now, 0.04);
  };
}
