// 确定性随机数与各类控制/噪声缓冲。
// 所有声音都是实时合成的：不加载任何外部音频文件。

import { smooth } from '../util/math.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeRms(d, target) {
  let s = 0;
  for (let i = 0; i < d.length; i++) s += d[i] * d[i];
  const rms = Math.sqrt(s / d.length) || 1;
  const k = target / rms;
  for (let i = 0; i < d.length; i++) d[i] *= k;
}

/** 循环噪声（white / pink / brown），首尾交叉淡化以避免循环接缝。 */
export function noiseBuffer(ctx, seconds, kind, seed) {
  const sr = ctx.sampleRate;
  const len = Math.floor(seconds * sr);
  const fade = Math.floor(0.06 * sr);
  const total = len + fade;
  const g = new Float32Array(total);
  const rnd = mulberry32(seed);
  if (kind === 'white') {
    for (let i = 0; i < total; i++) g[i] = rnd() * 2 - 1;
  } else if (kind === 'pink') {
    // Paul Kellet 的粉噪滤波
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < total; i++) {
      const w = rnd() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      g[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
      b6 = w * 0.115926;
    }
  } else {
    let last = 0;
    for (let i = 0; i < total; i++) {
      const w = rnd() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      g[i] = last;
    }
  }
  normalizeRms(g, 0.3);
  const d = new Float32Array(len);
  for (let i = 0; i < len; i++) d[i] = g[i];
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    d[i] = g[i] * w + g[len + i] * (1 - w);
  }
  const buf = ctx.createBuffer(1, len, sr);
  buf.getChannelData(0).set(d);
  return buf;
}

/** 平滑随机曲线（首尾相接），取值约在 [-1, 1]，用作缓慢变化的控制信号。 */
export function smoothRandomBuffer(ctx, seconds, rateHz, seed) {
  const sr = ctx.sampleRate;
  const len = Math.floor(seconds * sr);
  const n = Math.max(2, Math.round(seconds * rateHz));
  const rnd = mulberry32(seed);
  const keys = new Float32Array(n + 1);
  for (let i = 0; i < n; i++) keys[i] = rnd() * 2 - 1;
  keys[n] = keys[0];
  const d = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const x = (i / len) * n;
    const k = Math.min(n - 1, Math.floor(x));
    const f = x - k;
    d[i] = keys[k] + (keys[k + 1] - keys[k]) * smooth(f);
  }
  const buf = ctx.createBuffer(1, len, sr);
  buf.getChannelData(0).set(d);
  return buf;
}

/**
 * 颗粒包络：泊松分布的随机脉冲，每个带极短起音和指数衰减。
 * 用来调制噪声增益，得到叶片翻动、水泡、雨点这类"颗粒感"。
 */
export function grainBuffer(ctx, seconds, { rate, decay, seed, minAmp = 0.2, maxAmp = 1, power = 2, attack = 0.0008 }) {
  const sr = ctx.sampleRate;
  const len = Math.floor(seconds * sr);
  const d = new Float32Array(len);
  const rnd = mulberry32(seed);
  let t = 0;
  const aN = Math.max(1, Math.floor(attack * sr));
  const c = decay * sr;
  for (;;) {
    t += -Math.log(1 - rnd()) / rate;
    if (t >= seconds) break;
    const amp = minAmp + (maxAmp - minAmp) * Math.pow(rnd(), power);
    const i0 = Math.floor(t * sr);
    const n = Math.floor(decay * 6 * sr);
    for (let j = 0; j < n; j++) {
      const idx = (i0 + j) % len;
      const env = Math.exp(-j / c) * Math.min(1, j / aN);
      d[idx] = Math.min(1.6, d[idx] + amp * env);
    }
  }
  const buf = ctx.createBuffer(1, len, sr);
  buf.getChannelData(0).set(d);
  return buf;
}

/** 程序生成的混响脉冲响应：稀疏的早期反射 + 逐渐变暗的尾音。 */
export function impulseResponse(ctx, seconds, seed) {
  const sr = ctx.sampleRate;
  const len = Math.floor(seconds * sr);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const rnd = mulberry32(seed + ch * 101);
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rnd() * 2 - 1;
      const env = Math.exp((-6.9 * t) / seconds);
      const a = 0.72 * Math.exp(-t * 2.4) + 0.07;
      lp += a * (w - lp);
      const early = t < 0.09 && rnd() < 0.003 ? w * 0.7 : 0;
      d[i] = lp * env * Math.min(1, t / 0.006) + early;
    }
    let e = 0;
    for (let i = 0; i < len; i++) e += d[i] * d[i];
    const k = 1 / Math.sqrt(e || 1);
    for (let i = 0; i < len; i++) d[i] *= k;
  }
  return buf;
}
