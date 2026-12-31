// 界面：开场、场景切换、声音面板、呼吸引导与定时。
// 只负责 DOM，不直接碰音频与三维世界——通过 handlers 回调交给 main.js。

import { SCENES, LAYERS, BREATH_PATTERNS } from '../config/scenes.js';
import { PRACTICE_PRESETS, practiceDescription, formatPracticeTime, formatBreathRounds } from '../config/practices.js';
import {
  PHASE_NAMES,
  PHASE_ORDER,
  SEGMENT_NAMES,
  BREATH_LIMITS,
  LINKED_SQUARE_LIMIT,
  PROGRESSION,
  defaultSettings,
  normalizeSettings,
} from '../breath.js';

const ICONS = {
  bamboo:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22C6.5 16 6.5 7.5 12 2c5.5 5.5 5.5 14 0 20z" fill="currentColor"/><path d="M12 20V5" stroke="rgba(0,0,0,.35)" fill="none"/></svg>',
  pine: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22V9M12 11 5.5 3.5M12 11l6.5-7.5M12 15l-6-5M12 15l6-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>',
  maple:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5l1.7 4.8 3.9-2.3-1 4.8 4.6.9-3.7 3 2.5 4-4.8-.7-.2 3.5h-2l-.2-3.5-4.8.7 2.5-4-3.7-3 4.6-.9-1-4.8 3.9 2.3z" fill="currentColor"/><path d="M12 16v6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  birch:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c4 4 6.2 7.8 6.2 11a6.2 6.2 0 0 1-12.4 0C5.8 9.8 8 6 12 2z" fill="currentColor"/><path d="M12 7v15" stroke="rgba(0,0,0,.35)" fill="none"/></svg>',
  broadleaf:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c5 3 8.2 8 8.2 12.2a8.2 8.2 0 0 1-16.4 0C3.8 10 7 5 12 2z" fill="currentColor"/><path d="M12 6v15M12 11l-4-3M12 14l4-3" stroke="rgba(0,0,0,.35)" fill="none"/></svg>',
};

const TIMER_OPTIONS = [5, 10, 15, 20, 30, 45];

const $ = (id) => document.getElementById(id);

const secondsText = (v) => `${Number.isInteger(v) ? String(v) : v.toFixed(1)} 秒`;

export class UI {
  constructor(handlers) {
    this.h = handlers;
    this.selected = SCENES[0].id;
    this.sliders = {};
    this.toastTimer = 0;
    this.breathId = null;
    this.breathItems = new Map();
    this.settingsById = new Map();
    this.tune = null;
    this.tuneInputs = new Map();
    this.tuneControls = {};
    this.tuneOpener = null;
    this.timerMin = 0;
    this.hidden = false;
    this.lastSession = null;
    this.el = {
      ui: $('ui'),
      intro: $('intro'),
      end: $('end'),
      dock: $('dock'),
      introScenes: $('intro-scenes'),
      practiceList: $('practice-list'),
      btnLastSession: $('btn-last-session'),
      lastSessionDesc: $('last-session-description'),
      sliders: $('sliders'),
      panel: $('panel'),
      sceneName: $('scene-name'),
      sceneSub: $('scene-sub'),
      breath: $('breath'),
      breathText: $('breath-text'),
      breathCount: $('breath-count'),
      breathProgress: document.querySelector('#breath .breath-progress'),
      timer: $('timer'),
      timerLeft: $('timer-left'),
      toast: $('toast'),
      popBreath: $('pop-breath'),
      popTimer: $('pop-timer'),
      btnPlay: $('btn-play'),
      btnBreath: $('btn-breath'),
      btnTimer: $('btn-timer'),
      btnSound: $('btn-sound'),
      btnFull: $('btn-full'),
      btnHide: $('btn-hide'),
      btnShow: $('btn-show'),
      btnBreathReset: null,
      tuneDialog: $('tune-dialog'),
      tuneTitle: $('tune-title'),
      tuneBody: $('tune-body'),
      tuneStatus: $('tune-status'),
      tuneReset: $('tune-reset'),
      tuneCancel: $('tune-cancel'),
      tuneApply: $('tune-apply'),
      tuneClose: $('tune-close'),
      endElapsed: $('end-elapsed'),
      endRoundsRow: $('end-rounds-row'),
      endRounds: $('end-rounds'),
      endBreathRounds: $('end-breath-rounds'),
    };
    this._buildPractices();
    this._buildScenes();
    this._buildSliders();
    this._buildBreathPop();
    this._buildPops();
    this._bindTune();
    this._bind();
  }

  _buildPractices() {
    for (const p of PRACTICE_PRESETS) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'practice-card';
      card.dataset.practice = p.id;

      const name = document.createElement('span');
      name.className = 'practice-card-name';
      name.textContent = p.name;

      const desc = document.createElement('span');
      desc.className = 'practice-card-desc';
      desc.textContent = practiceDescription({
        presetId: p.id,
        sceneId: p.sceneId,
        breathId: p.breathId,
        minutes: p.minutes,
      });

      card.append(name, desc);
      card.addEventListener('click', () => this.h.onPractice(p.id));
      this.el.practiceList.appendChild(card);
    }
  }

  _buildScenes() {
    for (const sc of SCENES) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.dataset.id = sc.id;
      chip.innerHTML = `${ICONS[sc.id] || ''}<span>${sc.name}</span>`;
      chip.addEventListener('click', () => this.h.onScene(sc.id));
      this.el.dock.appendChild(chip);

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'scene-card';
      card.setAttribute('role', 'radio');
      card.setAttribute('aria-checked', 'false');
      card.dataset.id = sc.id;
      card.innerHTML = `<span class="scene-icon">${ICONS[sc.id] || ''}</span><span class="scene-card-name">${sc.name}</span><span class="scene-card-sub">${sc.subtitle}</span>`;
      card.addEventListener('click', () => this.selectIntro(sc.id));
      this.el.introScenes.appendChild(card);
    }
  }

  _buildSliders() {
    const add = (group, id, name, hint, onInput) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `<label for="sl-${id}" title="${hint}">${name}</label><input id="sl-${id}" type="range" min="0" max="100" step="1" value="0" /><output for="sl-${id}">0</output>`;
      const input = row.querySelector('input');
      const out = row.querySelector('output');
      const paint = () => input.style.setProperty('--p', input.value + '%');
      input.addEventListener('input', () => {
        paint();
        out.textContent = input.value;
        onInput(Number(input.value) / 100);
      });
      group.appendChild(row);
      this.sliders[id] = { input, out, paint };
    };
    const mk = (title) => {
      const g = document.createElement('section');
      g.className = 'group';
      g.innerHTML = `<h3>${title}</h3>`;
      this.el.sliders.appendChild(g);
      return g;
    };
    const main = mk('整体');
    add(main, 'master', '总音量', '所有声音的大小', (v) => this.h.onMaster(v));
    // 键名不能与"风声"声部（id: wind）重复
    add(main, 'windpower', '风力', '风的大小：声音与树冠一起变化', (v) => this.h.onWind(v));
    const env = mk('环境');
    for (const id of ['leaves', 'wind', 'rain', 'stream']) {
      const l = LAYERS.find((x) => x.id === id);
      add(env, l.id, l.name, l.hint, (v) => this.h.onLayer(l.id, v));
    }
    const life = mk('生灵与冥想');
    for (const id of ['birds', 'insects', 'bowl']) {
      const l = LAYERS.find((x) => x.id === id);
      add(life, l.id, l.name, l.hint, (v) => this.h.onLayer(l.id, v));
    }
  }

  _buildBreathPop() {
    const pop = this.el.popBreath;
    pop.textContent = '';
    for (const p of BREATH_PATTERNS) {
      const row = document.createElement('div');
      row.className = 'pop-row';

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pop-item breath-item';
      button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', 'false');
      button.dataset.id = p.id;

      const name = document.createElement('span');
      name.className = 'breath-name';
      name.textContent = p.name;

      const rhythm = document.createElement('span');
      rhythm.className = 'breath-rhythm';

      button.append(name, rhythm);
      button.addEventListener('click', () => {
        this.h.onBreath(p.id);
        this.closePops();
      });

      const tune = document.createElement('button');
      tune.type = 'button';
      tune.className = 'pop-tune';
      tune.setAttribute('role', 'menuitem');
      tune.textContent = '调整';
      tune.setAttribute('aria-label', `调整${p.name}的节奏`);
      tune.addEventListener('click', () => this.openTune(p.id));

      row.append(button, tune);
      pop.appendChild(row);
      this.breathItems.set(p.id, { button, rhythm, tune });
    }

    const off = document.createElement('button');
    off.type = 'button';
    off.className = 'pop-item breath-off';
    off.setAttribute('role', 'menuitemradio');
    off.setAttribute('aria-checked', 'true');
    off.dataset.id = 'off';
    off.textContent = '关闭';
    off.addEventListener('click', () => {
      this.h.onBreath(null);
      this.closePops();
    });
    pop.appendChild(off);
    this.el.breathOff = off;

    const sep = document.createElement('div');
    sep.className = 'pop-sep';
    pop.appendChild(sep);

    const reset = document.createElement('button');
    reset.type = 'button';
    reset.id = 'breath-reset';
    reset.className = 'pop-item';
    reset.setAttribute('role', 'menuitem');
    reset.textContent = '恢复默认';
    reset.disabled = true;
    reset.addEventListener('click', () => {
      if (!this.breathId) return;
      this.closePops();
      this.h.onBreathReset(this.breathId);
    });
    pop.appendChild(reset);
    this.el.btnBreathReset = reset;
  }

  _buildPops() {
    const item = (pop, id, label, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pop-item';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', 'false');
      b.dataset.id = id;
      b.textContent = label;
      b.addEventListener('click', () => {
        onClick(id);
        this.closePops();
      });
      pop.appendChild(b);
    };
    for (const m of TIMER_OPTIONS) item(this.el.popTimer, String(m), `${m} 分钟`, (id) => this.h.onTimer(Number(id)));
    item(this.el.popTimer, '0', '不限', () => this.h.onTimer(0));
  }

  _bind() {
    const e = this.el;
    $('btn-start').addEventListener('click', () => this.h.onStart(this.selected));
    e.btnLastSession.addEventListener('click', () => this.h.onLastSession());
    e.btnPlay.addEventListener('click', () => this.h.onPlay());
    e.btnBreath.addEventListener('click', () => this.togglePop('breath'));
    e.btnTimer.addEventListener('click', () => this.togglePop('timer'));
    e.btnSound.addEventListener('click', () => this.togglePanel());
    $('panel-close').addEventListener('click', () => this.togglePanel(false));
    e.btnFull.addEventListener('click', () => this.toggleFullscreen());
    e.btnHide.addEventListener('click', () => this.setHidden(true));
    e.btnShow.addEventListener('click', () => this.setHidden(false));
    $('btn-again').addEventListener('click', () => this.h.onAgain(true));
    $('btn-continue').addEventListener('click', () => this.h.onAgain(false));
    document.addEventListener('keydown', (ev) => {
      // 对话框打开时把 Escape、方向键与空格完整交给原生 dialog 与滑块
      if (this.el.tuneDialog?.open) return;
      if (ev.target instanceof HTMLInputElement || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (!e.ui.hidden) {
        const idx = Number(ev.key) - 1;
        if (idx >= 0 && idx < SCENES.length) return this.h.onScene(SCENES[idx].id);
        if (ev.key === ' ') {
          // 焦点在按钮上时，空格由按钮自己响应，避免重复切换
          if (ev.target instanceof HTMLButtonElement) return;
          ev.preventDefault();
          return this.h.onPlay();
        }
        if (ev.key === 'b' || ev.key === 'B') return this.h.onBreath(this.breathId ? null : BREATH_PATTERNS[0].id);
        if (ev.key === 'f' || ev.key === 'F') return this.toggleFullscreen();
        if (ev.key === 'h' || ev.key === 'H') return this.setHidden(true);
        if (ev.key === 'Escape') {
          this.closePops();
          return this.togglePanel(false);
        }
      } else if (ev.key === 'Escape' || ev.key === 'h' || ev.key === 'H') {
        this.setHidden(false);
      }
    });
    document.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest && ev.target.closest('.pop, .tool, .tune-dialog')) return;
      this.closePops();
    });
  }

  _bindTune() {
    this.el.tuneClose.addEventListener('click', () => this.closeTune());
    this.el.tuneCancel.addEventListener('click', () => this.closeTune());
    this.el.tuneApply.addEventListener('click', () => this.applyTune());
    this.el.tuneReset.addEventListener('click', () => this.resetTune());
    this.el.tuneDialog.addEventListener('close', () => {
      this.tune = null;
      const opener = this.tuneOpener;
      this.tuneOpener = null;
      if (opener && opener.isConnected) opener.focus();
    });
  }

  // ---------- 开场 ----------

  selectIntro(id) {
    this.selected = id;
    for (const c of this.el.introScenes.children) c.setAttribute('aria-checked', String(c.dataset.id === id));
    this.h.onPreview(id);
  }

  showMain() {
    this.el.intro.classList.add('leaving');
    this.el.ui.hidden = false;
    setTimeout(() => {
      this.el.intro.hidden = true;
    }, 900);
  }

  showFatal(msg) {
    $('intro-note').textContent = msg;
    $('intro-note').classList.add('warn');
    for (const b of this.el.intro.querySelectorAll('button')) b.disabled = true;
  }

  /** 存在有效上次练习时显示「继续上次练习」，否则隐藏。 */
  setLastSession(config) {
    this.lastSession = config || null;
    this.el.btnLastSession.hidden = !config;
    this.el.lastSessionDesc.textContent = config ? practiceDescription(config) : '';
  }

  showEnd(summary) {
    this.el.endElapsed.textContent = formatPracticeTime(summary?.elapsedSeconds ?? 0);
    const rounds = summary?.totalRounds ?? 0;
    const hasBreath = rounds > 0;
    this.el.endRoundsRow.hidden = !hasBreath;
    this.el.endBreathRounds.hidden = !hasBreath;
    if (hasBreath) {
      this.el.endRounds.textContent = String(rounds);
      this.el.endBreathRounds.textContent = formatBreathRounds(summary.breathRounds);
    } else {
      this.el.endRounds.textContent = '0';
      this.el.endBreathRounds.textContent = '';
    }
    this.el.end.hidden = false;
  }

  hideEnd() {
    this.el.end.hidden = true;
  }

  // ---------- 场景 ----------

  setScene(sc, levels, wind, master) {
    this.selected = sc.id;
    this.el.sceneName.textContent = sc.name;
    this.el.sceneSub.textContent = sc.subtitle;
    for (const c of this.el.dock.children) c.setAttribute('aria-current', String(c.dataset.id === sc.id));
    for (const c of this.el.introScenes.children) c.setAttribute('aria-checked', String(c.dataset.id === sc.id));
    this.setSlider('master', master);
    this.setSlider('windpower', wind);
    for (const l of LAYERS) this.setSlider(l.id, levels[l.id]);
  }

  setSlider(id, v) {
    const s = this.sliders[id];
    if (!s) return;
    const n = Math.round(Math.min(1, Math.max(0, v)) * 100);
    s.input.value = n;
    s.out.textContent = n;
    s.paint();
  }

  // ---------- 面板 ----------

  togglePop(which) {
    const pop = which === 'breath' ? this.el.popBreath : this.el.popTimer;
    const other = which === 'breath' ? this.el.popTimer : this.el.popBreath;
    const open = pop.hidden;
    other.hidden = true;
    pop.hidden = !open;
    this.el.btnBreath.setAttribute('aria-expanded', String(which === 'breath' && open));
    this.el.btnTimer.setAttribute('aria-expanded', String(which === 'timer' && open));
  }

  closePops() {
    this.el.popBreath.hidden = true;
    this.el.popTimer.hidden = true;
    this.el.btnBreath.setAttribute('aria-expanded', 'false');
    this.el.btnTimer.setAttribute('aria-expanded', 'false');
  }

  togglePanel(force) {
    const open = force === undefined ? this.el.panel.hidden : force;
    this.el.panel.hidden = !open;
    this.el.btnSound.setAttribute('aria-expanded', String(open));
  }

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
  }

  setHidden(h) {
    this.hidden = h;
    document.body.classList.toggle('ui-hidden', h);
    if (h) {
      this.closePops();
      this.togglePanel(false);
      this.toast('界面已隐藏 · 按 H 或点右下角可恢复', 2600);
    }
  }

  setPlaying(playing) {
    this.el.btnPlay.textContent = playing ? '暂停' : '继续';
    this.el.btnPlay.setAttribute('aria-pressed', String(!playing));
  }

  setBreath(id) {
    this.breathId = id;
    for (const [pid, item] of this.breathItems) item.button.setAttribute('aria-checked', String(pid === id));
    this.el.breathOff.setAttribute('aria-checked', String(!id));
    this.el.btnBreath.classList.toggle('on', !!id);
    if (this.el.btnBreathReset) this.el.btnBreathReset.disabled = !id;
    this.el.breath.hidden = !id;
    if (!id) {
      this.el.breathText.textContent = '';
      this.el.breath.removeAttribute('data-phase');
      this.el.breath.style.setProperty('--breath', '0');
      this.el.breathProgress.style.strokeDashoffset = '100';
    }
  }

  /** entries: [{ id, name, rhythm, settings }]，同步菜单动态节奏与对话框数据源。 */
  setBreathCatalog(entries) {
    this.settingsById = new Map();
    for (const entry of entries) {
      this.settingsById.set(entry.id, entry.settings);
      const item = this.breathItems.get(entry.id);
      if (item) item.rhythm.textContent = entry.rhythm;
    }
    if (this.el.btnBreathReset) this.el.btnBreathReset.disabled = !this.breathId;
  }

  // ---------- 呼吸微调 ----------

  openTune(id) {
    const pattern = BREATH_PATTERNS.find((p) => p.id === id);
    if (!pattern || this.el.tuneDialog.open) return;
    const stored = this.settingsById.get(id);
    const settings = normalizeSettings(pattern, stored || defaultSettings(pattern));
    this.tune = { pattern, settings };
    this.tuneOpener = document.activeElement instanceof HTMLElement ? document.activeElement : this.el.btnBreath;
    this.el.tuneTitle.textContent = `${pattern.name} · 调整节奏`;
    this.el.tuneStatus.textContent = '';
    this._renderTune();
    this.el.tuneDialog.showModal();
    const firstRange = this.el.tuneBody.querySelector('input[type="range"]');
    if (firstRange) firstRange.focus();
  }

  _renderTune() {
    const { pattern } = this.tune;
    const body = this.el.tuneBody;
    body.textContent = '';
    this.tuneInputs = new Map();
    this.tuneControls = {};

    if (pattern.tune.mode === 'square') {
      body.appendChild(
        this._checkboxRow('linked', '四段等长联动', this.tune.settings.linked, (checked) => {
          this.tune.settings.linked = checked;
          if (checked) {
            const value = Math.min(
              LINKED_SQUARE_LIMIT.max,
              Math.max(LINKED_SQUARE_LIMIT.min, this.tune.settings.in),
            );
            for (const key of PHASE_ORDER) this.tune.settings[key] = value;
          }
          this._syncTune();
          this.tuneControls.linked.focus();
        }),
      );
    }

    for (const key of pattern.tune.segments) {
      body.appendChild(this._rangeRow(key, SEGMENT_NAMES[key]));
    }

    if (pattern.tune.mode === 'coherent') {
      body.appendChild(this._note('吸气与呼气始终等长，调整任意一段会同步另一段。'));
    }
    if (pattern.tune.mode === 'triangle') {
      body.appendChild(this._note('三角呼吸不包含呼气后屏息。'));
    }
    if (pattern.tune.mode === 'longExhale') {
      body.appendChild(this._progressionSection());
    }

    this._syncTune();
  }

  _rangeRow(key, labelText) {
    const field = document.createElement('div');
    field.className = 'tune-field';

    const head = document.createElement('div');
    head.className = 'tune-field-head';
    const label = document.createElement('label');
    label.htmlFor = `tune-${key}`;
    label.textContent = labelText;
    const out = document.createElement('output');
    out.htmlFor = `tune-${key}`;
    out.className = 'tune-value';
    head.append(label, out);

    const input = document.createElement('input');
    input.type = 'range';
    input.id = `tune-${key}`;
    input.value = String(this.tune.settings[key]);
    input.setAttribute('aria-valuetext', secondsText(this.tune.settings[key]));
    input.addEventListener('input', () => this._onRangeInput(key));

    field.append(head, input);
    this.tuneInputs.set(key, { input, out });
    return field;
  }

  _checkboxRow(id, text, checked, onChange) {
    const label = document.createElement('label');
    label.className = 'tune-toggle';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = `tune-${id}`;
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    const span = document.createElement('span');
    span.textContent = text;
    label.append(input, span);
    this.tuneControls[id] = input;
    return label;
  }

  _note(text) {
    const p = document.createElement('p');
    p.className = 'tune-note';
    p.textContent = text;
    return p;
  }

  _progressionSection() {
    const wrap = document.createElement('div');
    wrap.className = 'tune-progression';

    wrap.appendChild(
      this._checkboxRow('progressEnabled', '渐进延长呼气', this.tune.settings.progression.enabled, (checked) => {
        this.tune.settings.progression.enabled = checked && this.tune.settings.out < PROGRESSION.maxTarget;
        this._syncTune();
      }),
    );

    const hint = this._note(`每完成 ${PROGRESSION.every} 轮，呼气增加 ${PROGRESSION.step} 秒，达到目标后保持。`);
    wrap.appendChild(hint);

    const warn = this._note(`起始呼气已达 ${PROGRESSION.maxTarget} 秒，无法再渐进延长。`);
    warn.classList.add('tune-warn');
    wrap.appendChild(warn);

    const field = document.createElement('div');
    field.className = 'tune-field';
    const head = document.createElement('div');
    head.className = 'tune-field-head';
    const label = document.createElement('label');
    label.htmlFor = 'tune-progress-target';
    label.textContent = '目标呼气';
    const out = document.createElement('output');
    out.className = 'tune-value';
    out.htmlFor = 'tune-progress-target';
    head.append(label, out);

    const input = document.createElement('input');
    input.type = 'range';
    input.id = 'tune-progress-target';
    input.addEventListener('input', () => {
      this.tune.settings.progression.target = Number(input.value);
      this._syncTune();
    });

    field.append(head, input);
    wrap.appendChild(field);

    this.tuneControls.progressHint = hint;
    this.tuneControls.progressWarn = warn;
    this.tuneControls.progressTarget = { input, out };
    return wrap;
  }

  _onRangeInput(key) {
    const { pattern, settings } = this.tune;
    const row = this.tuneInputs.get(key);
    if (!row) return;
    const value = Number(row.input.value);
    if (pattern.tune.mode === 'square' && settings.linked) {
      for (const segment of pattern.tune.segments) settings[segment] = value;
    } else if (pattern.tune.mode === 'coherent') {
      settings.in = value;
      settings.out = value;
    } else {
      settings[key] = value;
    }
    if (pattern.tune.mode === 'longExhale') this._clampProgression();
    this._syncTune();
  }

  _clampProgression() {
    const { settings } = this.tune;
    const prog = settings.progression;
    if (!prog) return;
    if (settings.out >= PROGRESSION.maxTarget) {
      prog.enabled = false;
      prog.target = PROGRESSION.maxTarget;
      return;
    }
    if (prog.target < settings.out) prog.target = settings.out;
    if (prog.target > PROGRESSION.maxTarget) prog.target = PROGRESSION.maxTarget;
  }

  _syncTune() {
    if (!this.tune) return;
    const { pattern, settings } = this.tune;

    for (const [key, row] of this.tuneInputs) {
      const limit =
        pattern.tune.mode === 'square' && settings.linked ? LINKED_SQUARE_LIMIT : BREATH_LIMITS[key];
      row.input.min = String(limit.min);
      row.input.max = String(limit.max);
      row.input.step = String(limit.step);
      row.input.value = String(settings[key]);
      row.input.setAttribute('aria-valuetext', secondsText(settings[key]));
      row.out.textContent = secondsText(settings[key]);
    }

    if (this.tuneControls.linked) this.tuneControls.linked.checked = !!settings.linked;

    if (this.tuneControls.progressEnabled) {
      const prog = settings.progression;
      const maxed = settings.out >= PROGRESSION.maxTarget;
      const toggle = this.tuneControls.progressEnabled;
      toggle.checked = prog.enabled;
      toggle.disabled = maxed;
      const target = this.tuneControls.progressTarget;
      target.input.min = String(settings.out);
      target.input.max = String(PROGRESSION.maxTarget);
      target.input.step = String(PROGRESSION.step);
      target.input.value = String(prog.target);
      target.input.disabled = maxed || !prog.enabled;
      target.input.setAttribute('aria-valuetext', secondsText(prog.target));
      target.out.textContent = secondsText(prog.target);
      this.tuneControls.progressHint.hidden = maxed;
      this.tuneControls.progressWarn.hidden = !maxed;
    }
  }

  applyTune() {
    const tune = this.tune;
    if (!tune) return;
    const normalized = normalizeSettings(tune.pattern, tune.settings);
    this.el.tuneDialog.close();
    this.h.onBreathTune(tune.pattern.id, normalized);
  }

  resetTune() {
    const tune = this.tune;
    if (!tune) return;
    // 与菜单里的「恢复默认」一致：立即保存；正在运行时从新一轮吸气开始。
    // 关闭对话框，避免「取消」对已经保存的默认值产生歧义。
    this.el.tuneDialog.close();
    this.h.onBreathReset(tune.pattern.id);
  }

  closeTune() {
    if (this.el.tuneDialog.open) this.el.tuneDialog.close();
  }

  /** 每帧：更新呼吸文字、倒计时、圆环缩放与进度弧。 */
  setBreathState(state) {
    if (!state) return;
    if (this.el.breathText.textContent !== PHASE_NAMES[state.phase]) this.el.breathText.textContent = PHASE_NAMES[state.phase];
    this.el.breath.dataset.phase = state.phase;
    this.el.breathCount.textContent = String(Math.max(1, Math.ceil(state.dur * (1 - state.k))));
    this.el.breath.style.setProperty('--breath', state.value.toFixed(3));
    this.el.breathProgress.style.strokeDashoffset = (100 * (1 - state.k)).toFixed(2);
  }

  setTimer(minutes) {
    this.timerMin = minutes;
    for (const b of this.el.popTimer.children) b.setAttribute('aria-checked', String(Number(b.dataset.id) === minutes));
    this.el.btnTimer.classList.toggle('on', minutes > 0);
    this.el.timer.hidden = minutes <= 0;
    this.el.btnTimer.textContent = minutes > 0 ? `定时 ${minutes}′` : '定时';
  }

  setTimerLeft(seconds) {
    const s = Math.max(0, Math.ceil(seconds));
    const text = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    if (this.el.timerLeft.textContent !== text) this.el.timerLeft.textContent = text;
  }

  setLevel(level) {
    this.el.ui.style.setProperty('--level', Math.min(1, level * 4).toFixed(3));
  }

  toast(text, ms = 3200) {
    const t = this.el.toast;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }
}
