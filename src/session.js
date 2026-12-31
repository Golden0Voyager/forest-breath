// 会话状态机：idle → running ↔ paused → ending → ended。
// 纯 JavaScript，不依赖 DOM / 音频；时间轴使用 performance.now() 毫秒。

export class PracticeSession {
  constructor() {
    this.status = 'idle';
    this.config = null;
    this.summary = null;
    this._accumulatedMs = 0;
    this._activeStartedAt = 0;
    this._deadlineActiveMs = null;
    this._breathRounds = {};
    this._run = null;
  }

  /** 从任意状态开始新练习：时间、轮次与旧 summary 全部归零。 */
  start(config, now) {
    this.status = 'running';
    this.config = { ...config };
    this.summary = null;
    this._accumulatedMs = 0;
    this._activeStartedAt = now;
    this._deadlineActiveMs = config.minutes > 0 ? config.minutes * 60000 : null;
    this._breathRounds = {};
    this._run = null;
  }

  /** 更新场景或呼吸；任何显式配置变更都清空 presetId，除非调用方指明仍匹配某预设。 */
  configure({ sceneId, breathId, presetId = null } = {}) {
    if (!this.config) return;
    if (sceneId !== undefined) this.config.sceneId = sceneId;
    if (breathId !== undefined) this.config.breathId = breathId;
    this.config.presetId = presetId;
  }

  /** 修改时长：保留已累计有效时间，从当下一刻重新倒计时；0 表示不限时。 */
  setDuration(minutes, now) {
    if (!this.config || this.status === 'ending' || this.status === 'ended') return;
    if (this.status === 'running') {
      this._accumulatedMs += Math.max(0, now - this._activeStartedAt);
      this._activeStartedAt = now;
    }
    this.config.minutes = minutes;
    this.config.presetId = null;
    this._deadlineActiveMs = minutes > 0 ? this._accumulatedMs + minutes * 60000 : null;
  }

  _activeMs(now) {
    if (this.status === 'running') return this._accumulatedMs + Math.max(0, now - this._activeStartedAt);
    return this._accumulatedMs;
  }

  /** 剩余秒数；不限时或未开始返回 null。 */
  remaining(now) {
    if (!this.config || this._deadlineActiveMs === null) return null;
    if (this.status === 'ending' || this.status === 'ended') return 0;
    return Math.max(0, (this._deadlineActiveMs - this._activeMs(now)) / 1000);
  }

  pause(now) {
    if (this.status !== 'running') return;
    this._accumulatedMs += Math.max(0, now - this._activeStartedAt);
    this._activeStartedAt = 0;
    this.status = 'paused';
  }

  resume(now) {
    if (this.status !== 'paused') return;
    this._activeStartedAt = now;
    this.status = 'running';
  }

  /** 在淡出前冻结时间并捕获一次 summary；重复调用返回同一对象。 */
  finish(now) {
    if (this.status === 'ending' || this.status === 'ended') return this.summary;
    if (this.status === 'idle' || !this.config) return null;
    if (this.status === 'running') {
      this._accumulatedMs += Math.max(0, now - this._activeStartedAt);
      this._activeStartedAt = 0;
    }
    this.status = 'ending';
    const breathRounds = { ...this._breathRounds };
    let totalRounds = 0;
    for (const n of Object.values(breathRounds)) totalRounds += n;
    this._run = null;
    this.summary = {
      elapsedSeconds: this._accumulatedMs / 1000,
      totalRounds,
      breathRounds,
      config: { ...this.config },
    };
    return this.summary;
  }

  completeEnding() {
    if (this.status === 'ending') this.status = 'ended';
  }

  /** 每次引导启动/重启递增 runId，统计只认当前 run。 */
  beginBreathRun(runId, breathId) {
    // 首次使用即建键，保证结束页按模式首次使用顺序展示（零轮模式由格式化函数跳过）。
    if (!Object.hasOwn(this._breathRounds, breathId)) this._breathRounds[breathId] = 0;
    this._run = { id: runId, breathId, lastRound: 0 };
  }

  /** 按当前 run 的非负差值累计完整轮次；重复、倒退、未知 run 与非有限值不增加。 */
  updateBreath(runId, round) {
    if (!this._run || this._run.id !== runId) return;
    if (this.status !== 'running' && this.status !== 'paused') return;
    if (typeof round !== 'number' || !Number.isFinite(round) || round < 0) return;
    const current = Math.floor(round);
    if (current <= this._run.lastRound) return;
    const delta = current - this._run.lastRound;
    this._run.lastRound = current;
    this._breathRounds[this._run.breathId] = (this._breathRounds[this._run.breathId] || 0) + delta;
  }
}
