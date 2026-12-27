// 音频引擎：所有声音层的宿主。
// - 持续层（风/叶/雨/溪/虫/长音）常驻，切换场景时只改变音色与音量，不重建节点；
// - 一次性事件（鸟、蛙、钵、竹碰、雨滴、雷）按"前瞻调度"提前排进时间线；
// - 阵风强度 gustAt(t) 是音画共用的同一个量：声音随它起伏，树冠也随它摇摆；
// - 事件通过 emit 通知画面（鸟飞过、萤火闪烁、落叶与颂钵）。

import { LAYERS, sceneById } from '../config/scenes.js';
import { mulberry32, noiseBuffer, smoothRandomBuffer, grainBuffer, impulseResponse } from './buffers.js';
import { WindLayer, LeavesLayer, RainLayer, StreamLayer, InsectsLayer, PadLayer, LEAF_VOICES } from './layers.js';
import { birdCall, frogCroak, bowlStrike, bambooKnock, rainDrip, thunderRumble, breathCue } from './voices.js';

// 各层总线增益：把各层响度拉齐（数值由离线渲染实测校准）
const LAYER_GAIN = { leaves: 1.5, wind: 1.0, rain: 1.0, stream: 0.85, birds: 0.5, insects: 0.28, bowl: 1.0 };
// 各层送入混响的量
const REVERB_SEND = { leaves: 0.12, wind: 0.05, rain: 0.1, stream: 0.15, birds: 0.5, insects: 0.28, bowl: 0.65 };

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (x) => x * x * (3 - 2 * x);
const _fwd = { x: 0, y: 0, z: -1 };
const _up = { x: 0, y: 1, z: 0 };

export class AudioEngine {
  constructor({ context = null, seed = 20261223 } = {}) {
    this.ctx = context;
    this.offline = !!context;
    this.seed = seed;
    this.rng = mulberry32(seed);
    this.started = false;
    this.paused = false;
    this.handlers = {};
    this.levels = {};
    for (const l of LAYERS) this.levels[l.id] = 0;
    this.master = 0.8;
    this.wind = 0.5;
    this.gust = 0.3;
    this.voice = LEAF_VOICES.bamboo;
    this.scene = null;
    this.bumps = [];
    this.next = {};
    this.horizon = 1.6;
    this._modT = -1;
    this._timer = null;
    this.vis = { gust: 0.3, wind: 0.5, rain: 0, insects: 0, leaves: 0, birds: 0, stream: 0, level: 0 };
    this._td = null;
  }

  on(type, fn) {
    (this.handlers[type] ||= []).push(fn);
    return this;
  }

  emit(type, data) {
    const list = this.handlers[type];
    if (list) for (const fn of list) fn(data);
  }

  /** 必须在用户手势（点击）里调用，浏览器才允许出声。启动失败返回 false。 */
  start() {
    if (this.started) return true;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    try {
      if (!this.ctx) this.ctx = new Ctx({ latencyHint: 'playback' });
      if (!this.offline && this.ctx.state === 'suspended') this.ctx.resume();
    } catch (err) {
      console.error(err);
      return false;
    }
    this._build();
    this.started = true;
    if (!this.offline) {
      // 调度跑在定时器上：切到后台或锁屏时声音依旧连续
      this._timer = setInterval(() => this._tick(), 250);
      this._tick();
    }
    return true;
  }

  _build() {
    const ctx = this.ctx;
    const s = this.seed;
    this.buffers = {
      whiteA: noiseBuffer(ctx, 4.0, 'white', s + 1),
      whiteB: noiseBuffer(ctx, 5.3, 'white', s + 2),
      pinkA: noiseBuffer(ctx, 6.1, 'pink', s + 3),
      pinkB: noiseBuffer(ctx, 7.3, 'pink', s + 4),
      brown: noiseBuffer(ctx, 6.7, 'brown', s + 5),
      smoothA: smoothRandomBuffer(ctx, 11, 0.35, s + 6),
      smoothB: smoothRandomBuffer(ctx, 9, 1.7, s + 7),
      smoothC: smoothRandomBuffer(ctx, 7, 6, s + 8),
      grainLeaf: grainBuffer(ctx, 8, { rate: 22, decay: 0.014, seed: s + 10, power: 1.6 }),
      grainBubble: grainBuffer(ctx, 6, { rate: 16, decay: 0.045, seed: s + 11, power: 1.2, minAmp: 0.15 }),
      grainRain: grainBuffer(ctx, 5, { rate: 220, decay: 0.0035, seed: s + 12, power: 2.2, minAmp: 0.1 }),
      grainDrip: grainBuffer(ctx, 7, { rate: 30, decay: 0.02, seed: s + 13, power: 2.5, minAmp: 0.1 }),
    };

    // 主链：总线 → 总音量 → 闪避/淡出 → 压缩 → 限幅 → 软削波 → 分析 → 输出
    this.dry = ctx.createGain();
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = impulseResponse(ctx, 3.2, s + 20);
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.85;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.master;
    this.duck = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.01;
    comp.release.value = 0.3;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -4;
    limit.knee.value = 0;
    limit.ratio.value = 20;
    limit.attack.value = 0.002;
    limit.release.value = 0.12;
    const pre = ctx.createGain();
    pre.gain.value = 0.5;
    const clip = ctx.createWaveShaper();
    const curve = new Float32Array(1025);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(2 * (i / 512 - 1));
    clip.curve = curve;
    clip.oversample = '2x';
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;
    this._td = new Float32Array(this.analyser.fftSize);

    this.dry.connect(this.masterGain);
    this.reverb.connect(this.wet).connect(this.masterGain);
    this.masterGain.connect(this.duck).connect(comp).connect(limit).connect(pre).connect(clip);
    clip.connect(this.analyser).connect(ctx.destination);

    this.bus = {};
    for (const l of LAYERS) {
      const g = ctx.createGain();
      g.gain.value = 0;
      const send = ctx.createGain();
      send.gain.value = REVERB_SEND[l.id];
      g.connect(this.dry);
      g.connect(send).connect(this.reverb);
      this.bus[l.id] = g;
    }
    this.breathBus = ctx.createGain();
    this.breathBus.gain.value = 0.55;
    const bSend = ctx.createGain();
    bSend.gain.value = 0.5;
    this.breathBus.connect(this.dry);
    this.breathBus.connect(bSend).connect(this.reverb);

    this.windL = new WindLayer(this);
    this.leavesL = new LeavesLayer(this);
    this.rainL = new RainLayer(this);
    this.streamL = new StreamLayer(this);
    this.insectsL = new InsectsLayer(this);
    this.padL = new PadLayer(this);
    this.streamL.out.connect(this.bus.stream);
    this.windL.out.connect(this.bus.wind);
    this.leavesL.out.connect(this.bus.leaves);
    this.rainL.out.connect(this.bus.rain);
    this.insectsL.out.connect(this.bus.insects);
    this.padL.out.connect(this.bus.bowl);
  }

  /** 循环播放的缓冲源，从随机位置起播以避免各路同相。 */
  loop(buffer, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(0, this.rng() * (buffer.duration - 0.2));
    return s;
  }

  panner(pos, { model = 'HRTF', ref = 3, max = 70 } = {}) {
    const p = this.ctx.createPanner();
    p.panningModel = model;
    p.distanceModel = 'linear';
    p.refDistance = ref;
    p.maxDistance = max;
    p.rolloffFactor = 1;
    if (p.positionX) {
      p.positionX.value = pos.x;
      p.positionY.value = pos.y;
      p.positionZ.value = pos.z;
    } else {
      p.setPosition(pos.x, pos.y, pos.z);
    }
    return p;
  }

  setListener(pos, forward, up) {
    const l = this.ctx.listener;
    if (l.positionX) {
      l.positionX.value = pos.x;
      l.positionY.value = pos.y;
      l.positionZ.value = pos.z;
      l.forwardX.value = forward.x;
      l.forwardY.value = forward.y;
      l.forwardZ.value = forward.z;
      l.upX.value = up.x;
      l.upY.value = up.y;
      l.upZ.value = up.z;
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
  }

  /** 阵风强度 0–1：缓慢的起伏 + 随机游走 + 偶尔的强阵风。画面读取同一个值。 */
  gustAt(t) {
    let g =
      0.14 +
      0.34 * (0.5 + 0.5 * Math.sin(t * 0.19 + 1.3)) * (0.5 + 0.5 * Math.sin(t * 0.071 + 0.4)) +
      0.2 * (0.5 + 0.5 * Math.sin(t * 0.47 + 2.1)) +
      0.16 * (0.5 + 0.5 * Math.sin(t * 0.9 + 0.7) * Math.sin(t * 0.33));
    for (const b of this.bumps) {
      const x = t - b.t0;
      if (x <= 0) continue;
      g += b.amp * (x < b.rise ? smooth(x / b.rise) : Math.exp(-(x - b.rise) / b.fall));
    }
    return clamp01(g);
  }

  /** 某一声部当前的音量（0–1）：就是用户滑块的值，场景预设只决定滑块的初始位置。 */
  effective(id) {
    return this.levels[id];
  }

  setScene(id, { instant = false } = {}) {
    const sc = sceneById(id);
    this.scene = sc;
    const a = sc.audio;
    for (const l of LAYERS) this.levels[l.id] = a.layers[l.id] ?? 0;
    this.wind = a.wind;
    this.voice = LEAF_VOICES[a.leafVoice];
    const now = this.ctx.currentTime;
    this.leavesL.setVoice(this.voice, now);
    this.padL.setRoot(a.bowlNote, now);
    this.insectsL.cricketCount = a.crickets;
    this.insectsL.useTrillers = a.trillers;
    this._applyLayerGains(instant ? 0.005 : 0.9);
    this._resetSchedule(now);
    if (!instant) {
      // 轻微压低再放开：听感上像"穿过一层薄雾"
      const g = this.duck.gain;
      g.cancelScheduledValues(now);
      g.setTargetAtTime(0.35, now, 0.5);
      g.setTargetAtTime(1, now + 1.6, 1.2);
    }
    this._syncVis();
  }

  setLayer(id, v) {
    if (!(id in this.levels)) return;
    this.levels[id] = clamp01(v);
    if (this.started) this._applyLayerGains(0.25);
    this._syncVis();
  }

  setMaster(v) {
    this.master = clamp01(v);
    if (this.started) this.masterGain.gain.setTargetAtTime(this.master, this.ctx.currentTime, 0.15);
  }

  setWind(v) {
    this.wind = clamp01(v);
    this._syncVis();
  }

  _applyLayerGains(tc) {
    const now = this.ctx.currentTime;
    for (const l of LAYERS) {
      const v = this.levels[l.id];
      // 平方律：低音量时滑块调节更精细；各场景预设的响度平衡也是按这条曲线校准的
      this.bus[l.id].gain.setTargetAtTime(v * v * LAYER_GAIN[l.id], now, tc);
    }
  }

  _resetSchedule(t) {
    const r = this.rng;
    this.next = {
      bump: t + 2 + r() * 6,
      knock: t + 1 + r() * 3,
      bird: t + 1.5 + r() * 2.5,
      drip: t + r(),
      thunder: t + 14 + r() * 20,
      frog: t + 2 + r() * 4,
      bowl: t + 5 + r() * 5,
    };
    this.bumps = this.bumps.filter((b) => b.t0 > t);
  }

  _exp(rate) {
    return Math.min(40, Math.max(0.03, -Math.log(1 - this.rng()) / rate));
  }

  _around(rMin, rMax, yMin, yMax) {
    const a = this.rng() * Math.PI * 2;
    const r = rMin + this.rng() * (rMax - rMin);
    return { x: Math.cos(a) * r, y: yMin + this.rng() * (yMax - yMin), z: Math.sin(a) * r };
  }

  _run(key, from, to, fn) {
    let t = this.next[key];
    if (t === undefined || t < from) t = from + this.rng() * 0.4;
    let guard = 0;
    while (t < to && guard++ < 600) t += fn(t);
    this.next[key] = t;
  }

  _bird(t) {
    const a = this.scene.audio;
    const r = this.rng;
    const species = a.birds[Math.floor(r() * a.birds.length)];
    const az0 = r() * Math.PI * 2;
    const sweep = (0.35 + r() * 0.7) * (r() < 0.5 ? -1 : 1);
    const dist = 11 + r() * 19;
    const h = 6.5 + r() * 8;
    const from = { x: Math.cos(az0) * dist, y: h, z: Math.sin(az0) * dist };
    const az1 = az0 + sweep;
    const dist1 = dist * (0.8 + r() * 0.5);
    const to = { x: Math.cos(az1) * dist1, y: h + (r() - 0.5) * 3, z: Math.sin(az1) * dist1 };
    birdCall(this, t, species, from, to, r);
  }

  /** 把 [from, to) 区间内的事件排进时间线。 */
  schedule(from, to) {
    const sc = this.scene;
    if (!sc) return;
    const a = sc.audio;
    const rng = this.rng;
    const windK = 0.3 + 0.7 * this.wind;

    this.bumps = this.bumps.filter((b) => b.t0 + b.rise + b.fall * 6 > from - 1);
    this._run('bump', from, to, (t) => {
      this.bumps.push({ t0: t, amp: 0.22 + rng() * 0.38, rise: 1.8 + rng() * 2.2, fall: 2.5 + rng() * 3.5 });
      return 11 + rng() * 15;
    });

    if (this.effective('leaves') > 0.02 && this.voice.knock) {
      this._run('knock', from, to, (t) => {
        const g = this.gustAt(t) * windK;
        if (g > 0.12) bambooKnock(this, t, this._around(4, 16, 0.5, 9), rng, 0.35 + 0.65 * g);
        return this._exp(0.12 + 2.4 * Math.pow(g, 1.5));
      });
    }
    if (this.effective('birds') > 0.02) {
      this._run('bird', from, to, (t) => {
        this._bird(t);
        return this._exp(1 / a.birdEvery);
      });
    }
    const rain = this.effective('rain');
    if (rain > 0.02) {
      this._run('drip', from, to, (t) => {
        rainDrip(this, t, this._around(1.5, 9, 0, 3), rng, 0.4 + rng() * 0.6);
        return this._exp(1.6 + 3.2 * rain);
      });
      if (rain > 0.35) {
        this._run('thunder', from, to, (t) => {
          thunderRumble(this, t, rng);
          return 40 + rng() * 50;
        });
      }
    }
    if (this.effective('insects') > 0.02) {
      this.insectsL.schedule(from, to);
      if (a.frogs) {
        this._run('frog', from, to, (t) => {
          frogCroak(this, t, this._around(6, 20, 0.1, 0.6), rng);
          return this._exp(0.45);
        });
      }
    }
    if (this.effective('bowl') > 0.02) {
      this._run('bowl', from, to, (t) => {
        // 自动敲响的颂钵固定在呼吸光球的位置：光环从画面中央扩散开
        bowlStrike(this, t, { x: (rng() - 0.5) * 0.5, y: 1.45, z: -4.5 }, a.bowlNote, 0.75);
        return 26 + rng() * 22;
      });
    }
  }

  applyModulation(t, tc) {
    const g = this.gustAt(t);
    this.gust = g;
    this.windL.apply(t, g, this.gustAt(t + 1.7), this.wind, tc);
    this.leavesL.apply(t, g, this.wind, this.voice, tc);
    this.rainL.apply(t, this.effective('rain'), tc);
    this.streamL.apply(t, this.effective('stream'), tc);
  }

  _tick() {
    if (!this.started || this.paused) return;
    const now = this.ctx.currentTime;
    if (now - this._modT >= 0.05) {
      this.applyModulation(now + 0.02, 0.09);
      this._modT = now;
    }
    this.schedule(now, now + this.horizon);
    this._syncVis();
  }

  _syncVis() {
    const v = this.vis;
    v.gust = this.gust;
    v.wind = this.wind;
    v.rain = this.effective('rain');
    v.insects = this.effective('insects');
    v.leaves = this.effective('leaves');
    v.birds = this.effective('birds');
    v.stream = this.effective('stream');
  }

  /** 每帧调用：更新听者（声像随视线转动）与电平。 */
  update(camera) {
    if (!this.started || this.offline) return;
    if (camera) {
      // 从相机矩阵取前向（-Z 列）与上向（Y 列），不依赖 three.js
      const e = camera.matrixWorld.elements;
      _fwd.x = -e[8];
      _fwd.y = -e[9];
      _fwd.z = -e[10];
      _up.x = e[4];
      _up.y = e[5];
      _up.z = e[6];
      this.setListener(camera.position, _fwd, _up);
    }
    this.analyser.getFloatTimeDomainData(this._td);
    let s = 0;
    for (let i = 0; i < this._td.length; i++) s += this._td[i] * this._td[i];
    this.vis.level = Math.sqrt(s / this._td.length);
  }

  get now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  /** 用户轻点树木：颂钵在那个位置响起。 */
  strikeBowl(pos, amp = 1) {
    if (!this.started || !this.scene) return;
    bowlStrike(this, this.ctx.currentTime + 0.03, pos, this.scene.audio.bowlNote, amp);
  }

  breath(kind, dur) {
    if (!this.started || this.paused) return;
    breathCue(this, this.ctx.currentTime + 0.02, kind, dur);
  }

  fadeTo(v, seconds) {
    if (!this.started) return;
    const g = this.duck.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(v, now, Math.max(0.02, seconds / 4));
  }

  pause() {
    if (!this.started || this.offline || this.paused) return;
    this.paused = true;
    this.fadeTo(0, 0.5);
    this._pauseTimer = setTimeout(() => this.ctx.suspend(), 700);
  }

  resume() {
    if (!this.started || this.offline || !this.paused) return;
    this.paused = false;
    clearTimeout(this._pauseTimer);
    this.ctx.resume();
    this.fadeTo(1, 1.5);
  }
}

/** 离线渲染一段音频（用于自检：测电平、峰值、频谱特征）。 */
export async function renderOffline({ scene = 'bamboo', seconds = 12, sampleRate = 44100, seed = 7, levels = null, wind = null } = {}) {
  const ctx = new OfflineAudioContext(2, Math.floor(seconds * sampleRate), sampleRate);
  const eng = new AudioEngine({ context: ctx, seed });
  eng.start();
  eng.setScene(scene, { instant: true });
  if (levels) for (const k of Object.keys(levels)) eng.levels[k] = levels[k];
  if (wind !== null) eng.wind = wind;
  eng._applyLayerGains(0.002);
  eng.schedule(0, seconds);
  for (let t = 0; t < seconds; t += 0.05) eng.applyModulation(t, 0.09);
  const buffer = await ctx.startRendering();
  return { buffer, engine: eng };
}
