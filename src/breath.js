// 呼吸引导：吸气 → 吸气后屏息 → 呼气 → 呼气后屏息 的四阶段循环。
// 相位切换时回调，由 main.js 触发声音提示与文字。
// 时间轴与声音时钟同步；渐进延长只属于 longExhale，按完成的轮次解析计算。

import { smooth, clamp } from './util/math.js';

export const PHASE_ORDER = ['in', 'holdIn', 'out', 'holdOut'];

export const PHASE_NAMES = {
  in: '吸气',
  holdIn: '屏息',
  out: '呼气',
  holdOut: '屏息',
};

/** 设置界面里的完整段名，与圆环上的短标签分开。 */
export const SEGMENT_NAMES = {
  in: '吸气',
  holdIn: '吸气后屏息',
  out: '呼气',
  holdOut: '呼气后屏息',
};

export const BREATH_LIMITS = Object.freeze({
  in: Object.freeze({ min: 2, max: 12, step: 0.5 }),
  holdIn: Object.freeze({ min: 0, max: 10, step: 0.5 }),
  out: Object.freeze({ min: 2, max: 12, step: 0.5 }),
  holdOut: Object.freeze({ min: 0, max: 10, step: 0.5 }),
});

/** 方形呼吸联动时四段范围的交集。 */
export const LINKED_SQUARE_LIMIT = Object.freeze({ min: 2, max: 10, step: 0.5 });

/** 渐进：每完成 5 轮，呼气增加 0.5 秒，最多到 12 秒。 */
export const PROGRESSION = Object.freeze({
  every: 5,
  step: 0.5,
  defaultTarget: 8,
  maxTarget: 12,
});

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const snap = (v, step) => Math.round(v / step) * step;

function clampStep(v, limit) {
  return clamp(snap(clamp(v, limit.min, limit.max), limit.step), limit.min, limit.max);
}

const formatSeconds = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** 默认设置：四段时长 + 该模式专属的联动/渐进字段。 */
export function defaultSettings(pattern) {
  const d = pattern.default;
  const settings = {
    in: d.in,
    holdIn: d.holdIn,
    out: d.out,
    holdOut: d.holdOut,
  };
  if (pattern.tune.mode === 'square') settings.linked = true;
  if (pattern.tune.mode === 'longExhale') {
    settings.progression = {
      enabled: d.out < PROGRESSION.maxTarget,
      target: Math.min(PROGRESSION.maxTarget, Math.max(d.out, PROGRESSION.defaultTarget)),
    };
  }
  return settings;
}

/** 校验并补全存储里的设置；非法、越界、缺字段都回退默认或夹到边界。 */
export function normalizeSettings(pattern, raw) {
  const base = defaultSettings(pattern);
  if (!isRecord(raw)) return base;

  const tune = pattern.tune;
  const editable = new Set(tune.segments);
  const square = tune.mode === 'square';
  const linked = square ? raw.linked !== false : false;
  const settings = { ...base };

  for (const key of PHASE_ORDER) {
    if (!editable.has(key)) continue;
    if (!isFiniteNumber(raw[key])) continue;
    const limit = square && linked ? LINKED_SQUARE_LIMIT : BREATH_LIMITS[key];
    settings[key] = clampStep(raw[key], limit);
  }

  if (tune.mode === 'coherent') {
    const source = isFiniteNumber(raw.in) ? raw.in : isFiniteNumber(raw.out) ? raw.out : settings.in;
    const value = clampStep(source, BREATH_LIMITS.in);
    settings.in = value;
    settings.out = value;
  }

  if (square) {
    settings.linked = linked;
    if (linked) {
      let source = null;
      for (const key of PHASE_ORDER) {
        if (isFiniteNumber(raw[key])) {
          source = raw[key];
          break;
        }
      }
      const value = isFiniteNumber(source)
        ? clampStep(source, LINKED_SQUARE_LIMIT)
        : clampStep(settings.in, LINKED_SQUARE_LIMIT);
      for (const key of PHASE_ORDER) settings[key] = value;
    }
  }

  if (tune.mode === 'longExhale') {
    const rawProgression = isRecord(raw.progression) ? raw.progression : {};
    const out = settings.out;
    const fallback = Math.min(PROGRESSION.maxTarget, Math.max(out, PROGRESSION.defaultTarget));
    const target = isFiniteNumber(rawProgression.target)
      ? clampStep(rawProgression.target, { min: out, max: PROGRESSION.maxTarget, step: PROGRESSION.step })
      : fallback;
    settings.progression = {
      enabled: rawProgression.enabled !== false && out < PROGRESSION.maxTarget,
      target,
    };
  }

  return settings;
}

/** 菜单里的动态节奏标签：4-4-4-0、5.5-0-5.5-0。 */
export function rhythmLabel(settings) {
  return PHASE_ORDER.map((key) => formatSeconds(settings[key])).join('-');
}

export class BreathGuide {
  constructor(onPhase) {
    this.onPhase = onPhase;
    this.pattern = null;
    this.settings = null;
    this.startedAt = 0;
    this.phase = null;
    this.value = 0;
    this.round = 0;
    this.exhale = 0;
  }

  start(pattern, settings, now) {
    this.pattern = pattern;
    this.settings = settings;
    this.startedAt = now;
    this.phase = null;
    this.value = 0;
    this.round = 0;
    this.exhale = settings.out;
  }

  stop() {
    this.pattern = null;
    this.settings = null;
    this.phase = null;
    this.value = 0;
    this.round = 0;
    this.exhale = 0;
  }

  _progression() {
    const p = this.settings?.progression;
    return p && p.enabled ? p : null;
  }

  /** 第 round 轮（从 0 计，已完成 round 轮）的呼气时长。 */
  _exhaleAt(round) {
    const s = this.settings;
    const prog = this._progression();
    if (!prog) return s.out;
    const grown = s.out + PROGRESSION.step * Math.floor(round / PROGRESSION.every);
    return Math.min(prog.target, grown);
  }

  /** 四段中不随轮次变化的部分。 */
  _baseTime() {
    const s = this.settings;
    return s.in + s.holdIn + s.holdOut;
  }

  /** 前 count 轮的总时长；按“同呼气时长的 5 轮”成组累加，不逐轮循环。 */
  _cumulative(count) {
    if (count <= 0) return 0;
    const prog = this._progression();
    const base = this._baseTime();
    let total = 0;
    let round = 0;
    while (round < count) {
      const exhale = this._exhaleAt(round);
      if (!prog || exhale >= prog.target) {
        total += (count - round) * (base + exhale);
        break;
      }
      const groupEnd = Math.min(count, (Math.floor(round / PROGRESSION.every) + 1) * PROGRESSION.every);
      total += (groupEnd - round) * (base + exhale);
      round = groupEnd;
    }
    return total;
  }

  /** 用绝对时间定位轮次与圈内偏移：大跳转也不会逐轮补循环。 */
  _locate(elapsed) {
    if (!(elapsed > 0)) return { round: 0, offset: 0 };
    let hi = 1;
    while (this._cumulative(hi) <= elapsed) {
      hi *= 2;
      if (hi > Number.MAX_SAFE_INTEGER) return { round: Number.MAX_SAFE_INTEGER, offset: 0 };
    }
    let lo = Math.floor(hi / 2);
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (this._cumulative(mid) > elapsed) hi = mid;
      else lo = mid + 1;
    }
    const round = Math.max(0, lo - 1);
    return { round, offset: elapsed - this._cumulative(round) };
  }

  /** now：与声音同步的时钟（秒）。返回当前相位与进度。 */
  update(now) {
    const s = this.settings;
    if (!s) return null;

    const elapsed = Math.max(0, now - this.startedAt);
    let { round, offset } = this._locate(elapsed);
    let exhale = this._exhaleAt(round);
    const cycle = s.in + s.holdIn + exhale + s.holdOut;
    if (offset >= cycle) {
      round += 1;
      offset = 0;
      exhale = this._exhaleAt(round);
    }
    this.round = round;
    this.exhale = exhale;

    const durations = { in: s.in, holdIn: s.holdIn, out: exhale, holdOut: s.holdOut };
    const active = [];
    for (const key of PHASE_ORDER) {
      if (durations[key] > 0) active.push({ phase: key, dur: durations[key] });
    }

    let acc = 0;
    let current = active[active.length - 1];
    let k = 1;
    for (const segment of active) {
      if (offset < acc + segment.dur) {
        current = segment;
        k = (offset - acc) / segment.dur;
        break;
      }
      acc += segment.dur;
    }
    k = clamp(k, 0, 1);

    if (current.phase === 'in') this.value = smooth(k);
    else if (current.phase === 'holdIn') this.value = 1;
    else if (current.phase === 'out') this.value = 1 - smooth(k);
    else this.value = 0;

    if (current.phase !== this.phase) {
      this.phase = current.phase;
      this.onPhase(current.phase, current.dur);
    }

    return {
      phase: current.phase,
      k,
      dur: current.dur,
      value: this.value,
      round,
      exhale,
    };
  }
}
