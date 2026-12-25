// 呼吸引导：吸气 → 屏息 → 呼气的循环。
// 相位切换时回调，由 main.js 触发声音提示与文字。

const smooth = (x) => x * x * (3 - 2 * x);

export const PHASE_NAMES = { in: '吸气', hold: '屏息', out: '呼气' };

export class BreathGuide {
  constructor(onPhase) {
    this.onPhase = onPhase;
    this.pattern = null;
    this.t0 = 0;
    this.phase = null;
    this.value = 0;
  }

  start(pattern, now) {
    this.pattern = pattern;
    this.t0 = now;
    this.phase = null;
  }

  stop() {
    this.pattern = null;
    this.phase = null;
    this.value = 0;
  }

  /** now：与声音同步的时钟（秒）。返回当前相位与进度。 */
  update(now) {
    const p = this.pattern;
    if (!p) return null;
    const total = p.in + p.hold + p.out;
    const t = (((now - this.t0) % total) + total) % total;
    let phase;
    let k;
    let dur;
    if (t < p.in) {
      phase = 'in';
      k = t / p.in;
      dur = p.in;
      this.value = smooth(k);
    } else if (t < p.in + p.hold) {
      phase = 'hold';
      k = (t - p.in) / p.hold;
      dur = p.hold;
      this.value = 1;
    } else {
      phase = 'out';
      k = (t - p.in - p.hold) / p.out;
      dur = p.out;
      this.value = 1 - smooth(k);
    }
    if (phase !== this.phase) {
      this.phase = phase;
      this.onPhase(phase, dur);
    }
    return { phase, k, dur, value: this.value };
  }
}
