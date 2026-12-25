// 持续性的声音层：风、叶、雨、溪流、虫鸣、长音。
// 每一层都只负责"发声"，音量由 AudioEngine 的总线统一控制。

import { mulberry32 } from './buffers.js';

export const gain = (ctx, v = 1) => {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
};

export const biquad = (ctx, type, f, q = 0.707) => {
  const b = ctx.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  return b;
};

/** 不同树叶的音色：频段、颗粒密度与"干湿"程度都不一样。 */
export const LEAF_VOICES = {
  // 竹叶：清亮、细碎，伴随竹竿相碰的空响
  bamboo: { hp: 1400, bp: 4300, q: 0.7, base: 0.5, pow: 1.3, grainRate: 1.25, grainBand: 6800, grain: 0.85, body: 0.22, knock: true },
  // 松针：雨打针叶是一片细密的高频"沙——"
  pine: { hp: 2600, bp: 7400, q: 0.5, base: 0.34, pow: 1.0, grainRate: 2.6, grainBand: 9000, grain: 0.55, body: 0.3, knock: false },
  // 干枫叶：偏低、干脆，叶柄相碰有"噼啪"声
  maple: { hp: 650, bp: 2700, q: 0.8, base: 0.5, pow: 1.7, grainRate: 0.62, grainBand: 4300, grain: 0.9, body: 0.42, knock: false },
  // 桦树叶：薄而轻，高频 flutter
  birch: { hp: 1900, bp: 5400, q: 0.9, base: 0.42, pow: 1.4, grainRate: 1.5, grainBand: 7600, grain: 0.8, body: 0.2, knock: false },
  // 阔叶：厚实、宽频的"哗哗"
  broadleaf: { hp: 850, bp: 3300, q: 0.6, base: 0.5, pow: 1.5, grainRate: 1.1, grainBand: 5200, grain: 0.9, body: 0.4, knock: false },
};

/** 风：左右两路低通粉噪做"气流"，一路窄带共振做"呼啸"。 */
export class WindLayer {
  constructor(eng) {
    const ctx = eng.ctx;
    const B = eng.buffers;
    this.out = gain(ctx, 1);
    this.body = [];
    for (const [buf, pan, rate] of [[B.pinkA, -0.5, 1], [B.pinkB, 0.5, 0.93]]) {
      const src = eng.loop(buf, rate);
      const hp = biquad(ctx, 'highpass', 70, 0.5);
      const lp = biquad(ctx, 'lowpass', 260, 0.6);
      const vca = gain(ctx, 0);
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      src.connect(hp).connect(lp).connect(vca).connect(p).connect(this.out);
      this.body.push({ lp, vca });
    }
    this.whSrc = eng.loop(B.pinkB, 1.21);
    this.whBP = biquad(ctx, 'bandpass', 620, 2.6);
    this.whVca = gain(ctx, 0);
    this.whSrc.connect(this.whBP).connect(this.whVca).connect(this.out);
    const mod = eng.loop(B.smoothA, 1.4);
    const modG = gain(ctx, 150);
    mod.connect(modG).connect(this.whBP.frequency);

    this.hiSrc = eng.loop(B.whiteA, 0.7);
    this.hiBP = biquad(ctx, 'bandpass', 1400, 0.5);
    this.hiVca = gain(ctx, 0);
    this.hiSrc.connect(this.hiBP).connect(this.hiVca).connect(this.out);
  }

  apply(t, g, g2, wind, tc) {
    const k = 0.3 + 0.7 * wind;
    const a = g * k;
    const b = g2 * k;
    this.body[0].lp.frequency.setTargetAtTime(240 + 760 * a, t, tc);
    this.body[0].vca.gain.setTargetAtTime(0.04 + 0.7 * a, t, tc);
    this.body[1].lp.frequency.setTargetAtTime(240 + 760 * b, t, tc);
    this.body[1].vca.gain.setTargetAtTime(0.04 + 0.7 * b, t, tc);
    this.whVca.gain.setTargetAtTime(1.6 * a * a, t, tc * 1.5);
    this.hiBP.frequency.setTargetAtTime(900 + 1400 * a, t, tc);
    this.hiVca.gain.setTargetAtTime(0.2 * a * a, t, tc);
  }
}

/** 树叶：连续的沙沙声 + 颗粒包络调制的"翻动"声 + 树冠的低频轰响。 */
export class LeavesLayer {
  constructor(eng) {
    const ctx = eng.ctx;
    const B = eng.buffers;
    this.out = gain(ctx, 1);

    this.src = eng.loop(B.whiteA);
    this.hp = biquad(ctx, 'highpass', 1400, 0.5);
    this.bp = biquad(ctx, 'bandpass', 4300, 0.7);
    this.vca = gain(ctx, 0);
    const panA = ctx.createStereoPanner();
    panA.pan.value = -0.3;
    this.src.connect(this.hp).connect(this.bp).connect(this.vca).connect(panA).connect(this.out);
    const shim = eng.loop(B.smoothB, 1.3);
    this.shimDepth = gain(ctx, 0);
    shim.connect(this.shimDepth).connect(this.vca.gain);

    this.gEnv = eng.loop(B.grainLeaf, 1);
    this.gDepth = gain(ctx, 0);
    this.gSrc = eng.loop(B.whiteB, 0.9);
    this.gBP = biquad(ctx, 'bandpass', 6800, 1.1);
    this.gVca = gain(ctx, 0);
    const panB = ctx.createStereoPanner();
    panB.pan.value = 0.35;
    this.gEnv.connect(this.gDepth).connect(this.gVca.gain);
    this.gSrc.connect(this.gBP).connect(this.gVca).connect(panB).connect(this.out);

    this.lSrc = eng.loop(B.pinkA, 1.31);
    this.lBP = biquad(ctx, 'bandpass', 820, 0.5);
    this.lVca = gain(ctx, 0);
    this.lSrc.connect(this.lBP).connect(this.lVca).connect(this.out);
  }

  setVoice(v, t) {
    const tc = 0.9;
    this.hp.frequency.setTargetAtTime(v.hp, t, tc);
    this.bp.frequency.setTargetAtTime(v.bp, t, tc);
    this.bp.Q.setTargetAtTime(v.q, t, tc);
    this.gBP.frequency.setTargetAtTime(v.grainBand, t, tc);
    this.gEnv.playbackRate.setTargetAtTime(v.grainRate, t, tc);
  }

  apply(t, g, wind, v, tc) {
    const k = 0.35 + 0.65 * wind;
    const a = g * k;
    this.vca.gain.setTargetAtTime(v.base * (0.06 + 0.9 * Math.pow(a, v.pow)), t, tc);
    this.shimDepth.gain.setTargetAtTime(v.base * 0.3 * a, t, tc);
    this.gDepth.gain.setTargetAtTime(v.grain * (0.04 + 1.1 * a), t, tc);
    this.lVca.gain.setTargetAtTime(v.body * a * a, t, tc);
  }
}

/** 雨：高频雨丝 + 雨打叶片的颗粒声 + 大颗雨滴 + 地表的低沉雨声。 */
export class RainLayer {
  constructor(eng) {
    const ctx = eng.ctx;
    const B = eng.buffers;
    this.out = gain(ctx, 1);
    this.hiss = [];
    for (const [buf, pan, rate] of [[B.whiteA, -0.6, 1], [B.whiteB, 0.6, 1.07]]) {
      const src = eng.loop(buf, rate);
      const hp = biquad(ctx, 'highpass', 2400, 0.5);
      const lp = biquad(ctx, 'lowpass', 9000, 0.5);
      const vca = gain(ctx, 0);
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      src.connect(hp).connect(lp).connect(vca).connect(p).connect(this.out);
      this.hiss.push(vca);
    }

    const pSrc = eng.loop(B.whiteB, 0.83);
    const pBP = biquad(ctx, 'bandpass', 1900, 0.7);
    const patter = gain(ctx, 0);
    const pEnv = eng.loop(B.grainRain);
    this.pDepth = gain(ctx, 0);
    pEnv.connect(this.pDepth).connect(patter.gain);
    pSrc.connect(pBP).connect(patter).connect(this.out);

    const dSrc = eng.loop(B.pinkA, 1.4);
    const dBP = biquad(ctx, 'bandpass', 750, 0.9);
    const drops = gain(ctx, 0);
    const dEnv = eng.loop(B.grainDrip);
    this.dDepth = gain(ctx, 0);
    dEnv.connect(this.dDepth).connect(drops.gain);
    dSrc.connect(dBP).connect(drops).connect(this.out);

    const lSrc = eng.loop(B.pinkB, 0.9);
    const lLP = biquad(ctx, 'lowpass', 520, 0.5);
    this.low = gain(ctx, 0);
    lSrc.connect(lLP).connect(this.low).connect(this.out);
  }

  apply(t, x, tc) {
    for (const v of this.hiss) v.gain.setTargetAtTime(0.14 + 0.26 * x, t, tc);
    this.pDepth.gain.setTargetAtTime(0.3 + 0.8 * x, t, tc);
    this.dDepth.gain.setTargetAtTime(0.25 + 0.7 * x, t, tc);
    this.low.gain.setTargetAtTime(0.04 + 0.08 * x, t, tc);
  }
}

/** 溪流：多路中心频率随机游走的共振峰，叠加出"咕噜咕噜"的水声。 */
export class StreamLayer {
  constructor(eng) {
    const ctx = eng.ctx;
    const B = eng.buffers;
    const rng = mulberry32(eng.seed + 77);
    this.out = gain(ctx, 1);
    const sum = gain(ctx, 1);
    const smooths = [B.smoothB, B.smoothC, B.smoothA];
    for (let i = 0; i < 6; i++) {
      const f0 = 380 + i * 330 + rng() * 160;
      const bp = biquad(ctx, 'bandpass', f0, 5 + rng() * 4);
      const src = eng.loop(i % 2 ? B.whiteA : B.whiteB, 0.8 + rng() * 0.5);
      const vca = gain(ctx, 0.12);
      const fm = eng.loop(smooths[i % 3], 0.7 + rng() * 0.8);
      const fmG = gain(ctx, f0 * 0.45);
      fm.connect(fmG).connect(bp.frequency);
      const am = eng.loop(B.grainBubble, 0.6 + rng() * 0.9);
      const amG = gain(ctx, 0.85);
      am.connect(amG).connect(vca.gain);
      src.connect(bp).connect(vca).connect(sum);
    }
    const lp = biquad(ctx, 'lowpass', 6500, 0.5);
    const hp = biquad(ctx, 'highpass', 260, 0.5);
    sum.connect(lp).connect(hp).connect(this.out);

    const bed = eng.loop(B.pinkB, 1.6);
    const bedBP = biquad(ctx, 'bandpass', 1300, 0.5);
    const bedVca = gain(ctx, 0.16);
    bed.connect(bedBP).connect(bedVca).connect(this.out);

    const low = eng.loop(B.brown, 1.3);
    const lowBP = biquad(ctx, 'bandpass', 210, 1.2);
    const lowVca = gain(ctx, 0.3);
    const lowMod = eng.loop(B.smoothC, 0.5);
    const lowModG = gain(ctx, 0.22);
    lowMod.connect(lowModG).connect(lowVca.gain);
    low.connect(lowBP).connect(lowVca).connect(this.out);
  }

  apply() {
    // 形态由控制信号自行游走，这里无需逐帧调整
  }
}

/** 虫鸣：若干只蟋蟀（脉冲式 chirp）与树蟋（连续颤音），各自占据空间中的一个位置。 */
export class InsectsLayer {
  constructor(eng) {
    this.eng = eng;
    const ctx = eng.ctx;
    const rng = mulberry32(eng.seed + 400);
    this.out = gain(ctx, 1);
    this.crickets = [];
    for (let i = 0; i < 5; i++) this.crickets.push(this._makeCricket(i, rng));
    this.trillers = [this._makeTriller(0, rng), this._makeTriller(1, rng)];
    this.cricketCount = 5;
    this.useTrillers = true;
  }

  _makeCricket(i, rng) {
    const ctx = this.eng.ctx;
    const ang = rng() * Math.PI * 2;
    const dist = 5 + rng() * 16;
    const pos = { x: Math.cos(ang) * dist, y: 0.4 + rng() * 1.5, z: Math.sin(ang) * dist };
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 4200 + rng() * 1000;
    const vca = gain(ctx, 0);
    const pan = this.eng.panner(pos, { model: 'equalpower' });
    osc.connect(vca).connect(pan).connect(this.out);
    osc.start(0);
    return {
      i, pos, vca,
      amp: 0.3 + rng() * 0.35,
      period: 0.5 + rng() * 0.6,
      pulses: 3 + Math.floor(rng() * 3),
      on: 0.011 + rng() * 0.007,
      gap: 0.014 + rng() * 0.012,
      next: 0,
      restUntil: 0,
    };
  }

  _makeTriller(i, rng) {
    const ctx = this.eng.ctx;
    const ang = rng() * Math.PI * 2;
    const dist = 9 + rng() * 14;
    const pos = { x: Math.cos(ang) * dist, y: 2 + rng() * 4, z: Math.sin(ang) * dist };
    const osc = ctx.createOscillator();
    osc.frequency.value = 2900 + rng() * 500;
    const am = gain(ctx, 0.5);
    const lfo = ctx.createOscillator();
    lfo.type = 'triangle';
    lfo.frequency.value = 42 + rng() * 16;
    const lfoG = gain(ctx, 0.5);
    lfo.connect(lfoG).connect(am.gain);
    const env = gain(ctx, 0);
    const pan = this.eng.panner(pos, { model: 'equalpower' });
    osc.connect(am).connect(env).connect(pan).connect(this.out);
    osc.start(0);
    lfo.start(0);
    return { i, pos, env, amp: 0.07 + rng() * 0.06, next: 0, onDur: 1.5 + rng() * 3, offDur: 1 + rng() * 3 };
  }

  /** 预先排好 [from, to) 区间内的鸣叫，画面据此同步闪烁。 */
  schedule(from, to) {
    const rng = this.eng.rng;
    for (const c of this.crickets) {
      if (c.i >= this.cricketCount) continue;
      if (c.next < from) c.next = from + rng() * 0.5;
      while (c.next < to) {
        const t = c.next;
        if (t >= c.restUntil) {
          const g = c.vca.gain;
          for (let p = 0; p < c.pulses; p++) {
            const a = t + p * (c.on + c.gap);
            g.setValueAtTime(0, a);
            g.linearRampToValueAtTime(c.amp, a + 0.003);
            g.setValueAtTime(c.amp, a + c.on - 0.003);
            g.linearRampToValueAtTime(0, a + c.on);
          }
          this.eng.emit('cricket', { index: c.i, t, pulses: c.pulses, pos: c.pos });
          if (rng() < 0.12) c.restUntil = t + 2 + rng() * 5;
        }
        c.next = t + c.period * (0.92 + rng() * 0.16);
      }
    }
    if (!this.useTrillers) return;
    for (const tr of this.trillers) {
      if (tr.next < from) tr.next = from + rng();
      while (tr.next < to) {
        const t = tr.next;
        const d = tr.onDur;
        const g = tr.env.gain;
        g.setValueAtTime(0, t);
        g.linearRampToValueAtTime(tr.amp, t + 0.25);
        g.setValueAtTime(tr.amp, t + d - 0.3);
        g.linearRampToValueAtTime(0, t + d);
        this.eng.emit('trill', { index: tr.i, t, dur: d, pos: tr.pos });
        tr.next = t + d + tr.offDur * (0.6 + rng() * 0.8);
      }
    }
  }
}

/** 冥想长音：根音、五度、八度与九度组成的缓慢起伏的和音。 */
export class PadLayer {
  constructor(eng) {
    const ctx = eng.ctx;
    this.out = gain(ctx, 0.2);
    this.root = 220;
    this.voices = [];
    const lp = biquad(ctx, 'lowpass', 950, 0.5);
    const spec = [
      [0.5, 'sine', 0.5],
      [1, 'sine', 0.42],
      [1.5, 'sine', 0.26],
      [2, 'triangle', 0.09],
      [2.25, 'sine', 0.07],
      [3, 'sine', 0.045],
    ];
    spec.forEach(([ratio, type, amp], i) => {
      for (const det of [-1, 1]) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = this.root * ratio;
        o.detune.value = det * (3 + i * 1.5);
        const g = gain(ctx, amp * 0.5);
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.05 + 0.027 * i + (det > 0 ? 0.011 : 0);
        const lg = gain(ctx, amp * 0.32);
        lfo.connect(lg).connect(g.gain);
        o.connect(g).connect(lp);
        o.start(0);
        lfo.start(0);
        this.voices.push({ o, ratio });
      }
    });
    lp.connect(this.out);
  }

  setRoot(freq, t) {
    this.root = freq;
    for (const v of this.voices) v.o.frequency.setTargetAtTime(freq * v.ratio, t, 1.6);
  }
}
