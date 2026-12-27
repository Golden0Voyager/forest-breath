// 界面：开场、场景切换、声音面板、呼吸引导与定时。
// 只负责 DOM，不直接碰音频与三维世界——通过 handlers 回调交给 main.js。

import { SCENES, LAYERS, BREATH_PATTERNS } from '../config/scenes.js';
import { PHASE_NAMES } from '../breath.js';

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

export class UI {
  constructor(handlers) {
    this.h = handlers;
    this.selected = SCENES[0].id;
    this.sliders = {};
    this.toastTimer = 0;
    this.breathId = null;
    this.timerMin = 0;
    this.hidden = false;
    this.el = {
      ui: $('ui'),
      intro: $('intro'),
      end: $('end'),
      dock: $('dock'),
      introScenes: $('intro-scenes'),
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
    };
    this._buildScenes();
    this._buildSliders();
    this._buildPops();
    this._bind();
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
    for (const p of BREATH_PATTERNS) item(this.el.popBreath, p.id, p.name, (id) => this.h.onBreath(id));
    item(this.el.popBreath, 'off', '关闭', () => this.h.onBreath(null));
    for (const m of TIMER_OPTIONS) item(this.el.popTimer, String(m), `${m} 分钟`, (id) => this.h.onTimer(Number(id)));
    item(this.el.popTimer, '0', '不限', () => this.h.onTimer(0));
  }

  _bind() {
    const e = this.el;
    $('btn-start').addEventListener('click', () => this.h.onStart(this.selected));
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
      if (ev.target.closest && ev.target.closest('.pop, .tool')) return;
      this.closePops();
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
    $('btn-start').disabled = true;
  }

  showEnd() {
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
    for (const b of this.el.popBreath.children) b.setAttribute('aria-checked', String(b.dataset.id === (id || 'off')));
    this.el.btnBreath.classList.toggle('on', !!id);
    this.el.breath.hidden = !id;
    if (!id) {
      this.el.breathText.textContent = '';
      this.el.breath.removeAttribute('data-phase');
      this.el.breath.style.setProperty('--breath', '0');
      this.el.breathProgress.style.strokeDashoffset = '100';
    }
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
