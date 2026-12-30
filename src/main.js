// 入口：把声音引擎、三维世界与界面接在一起。

import './style.css';
import { BREATH_PATTERNS, sceneById } from './config/scenes.js';
import { AudioEngine } from './audio/engine.js';
import { World } from './scene/world.js';
import { UI } from './ui/ui.js';
import { BreathGuide, defaultSettings, normalizeSettings, rhythmLabel } from './breath.js';

const params = new URLSearchParams(location.search);
const STORE_KEY = 'forest-breath:v1';

function loadStore() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY)) || {};
  } catch {
    return {};
  }
}

function saveStore(patch) {
  Object.assign(store, patch);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* 隐私模式下可能不可写 */
  }
}

const store = loadStore();

/** 读取每种模式的微调设置；旧版本没有 breathPatterns 字段时全部回退默认。 */
function loadBreathSettings() {
  const saved = store.breathPatterns;
  const map = {};
  for (const p of BREATH_PATTERNS) {
    map[p.id] = normalizeSettings(p, saved && typeof saved === 'object' ? saved[p.id] : null);
  }
  return map;
}

const breathSettings = loadBreathSettings();

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarse = window.matchMedia('(pointer: coarse)').matches;
const qParam = params.get('q');
const showFpsHud = params.get('fps') === '1';
const quality = ['low', 'medium', 'high'].includes(qParam) ? qParam : coarse ? 'medium' : 'high';

const engine = new AudioEngine();
let cueStop = null;
let pendingCue = null;

function playBreathCue(phase, dur) {
  if (cueStop) {
    cueStop();
    cueStop = null;
  }
  cueStop = engine.breath(phase, dur) || null;
}

/** 重启或停止引导前取消上一段提示音；暂停中的首段吸气延后到恢复时播放。 */
function stopBreathCue() {
  pendingCue = null;
  if (cueStop) {
    cueStop();
    cueStop = null;
  }
}

const breath = new BreathGuide((phase, dur) => {
  if (engine.paused) {
    if (phase === 'in') pendingCue = { phase, dur };
    return;
  }
  playBreathCue(phase, dur);
});

let world = null;
let current = sceneById(params.get('scene') || store.scene);
let breathId = null;
let started = false;
let paused = false;
let pausedAt = 0;
let ending = false;
let timerEnd = 0;
let lastTimerMin = 0;

/** 画面与呼吸都跟着声音时钟走：暂停时一起停，帧率再低音画也不会错位。 */
const clock = () => (engine.started ? engine.now : performance.now() / 1000);
const audioNow = () => engine.now;

const ui = new UI({
  onPreview(id) {
    if (started) return;
    current = sceneById(id);
    world?.setScene(current, { instant: true });
  },
  onStart() {
    start();
  },
  onScene(id) {
    switchScene(id);
  },
  onLayer(id, v) {
    engine.setLayer(id, v);
  },
  onMaster(v) {
    engine.setMaster(v);
    saveStore({ master: v });
  },
  onWind(v) {
    engine.setWind(v);
  },
  onPlay() {
    togglePlay();
  },
  onBreath(id) {
    setBreath(id);
  },
  onBreathTune(id, settings) {
    tuneBreath(id, settings);
  },
  onBreathReset(id) {
    resetBreath(id);
  },
  onTimer(min) {
    setTimer(min);
  },
  onAgain(withTimer) {
    restart(withTimer);
  },
});

try {
  world = new World(document.getElementById('scene'), { quality, reducedMotion, autoQuality: !qParam });
} catch (err) {
  console.error(err);
  ui.showFatal('当前浏览器无法启用 WebGL，三维画面不可用。请换用新版 Chrome、Edge、Safari 或 Firefox。');
}

ui.selectIntro(current.id);
ui.setBreathCatalog(breathCatalog());

function start() {
  if (started || !world) return;
  if (!engine.start()) {
    ui.showFatal('当前浏览器无法启用 Web Audio，请换用新版浏览器或检查静音与隐私设置。');
    return;
  }
  started = true;
  engine.setMaster(store.master ?? 0.8);
  engine.setScene(current.id, { instant: true });
  ui.setScene(current, engine.levels, engine.wind, engine.master);
  ui.showMain();
  world.setScene(current);
  saveStore({ scene: current.id });
  if (store.breath) setBreath(store.breath);
  setTimeout(() => ui.toast('轻点树木，听落叶与颂钵 · 拖动可环顾四周', 5200), 2600);
}

function switchScene(id) {
  const sc = sceneById(id);
  if (ending || !world || sc.id === current.id) return;
  current = sc;
  world.setScene(sc);
  if (started) engine.setScene(sc.id);
  ui.setScene(sc, sc.audio.layers, sc.audio.wind, engine.master);
  saveStore({ scene: sc.id });
}

function togglePlay() {
  if (!started || ending) return;
  paused = !paused;
  if (world) world.paused = paused;
  if (paused) {
    pausedAt = performance.now();
    engine.pause();
  } else {
    if (timerEnd) timerEnd += performance.now() - pausedAt;
    engine.resume();
    if (pendingCue) {
      const next = pendingCue;
      pendingCue = null;
      playBreathCue(next.phase, next.dur);
    }
  }
  ui.setPlaying(!paused);
}

/** 菜单要显示每种模式当前的微调节奏。 */
function breathCatalog() {
  return BREATH_PATTERNS.map((p) => ({
    id: p.id,
    name: p.name,
    rhythm: rhythmLabel(breathSettings[p.id]),
    settings: breathSettings[p.id],
  }));
}

function startBreathGuide(p) {
  stopBreathCue();
  breath.start(p, breathSettings[p.id], clock());
}

function setBreath(id, { persist = true } = {}) {
  const p = BREATH_PATTERNS.find((x) => x.id === id) || null;
  if (!p) {
    breathId = null;
    stopBreathCue();
    breath.stop();
    ui.setBreath(null);
    if (persist) saveStore({ breath: null });
    return;
  }
  breathId = p.id;
  startBreathGuide(p);
  ui.setBreath(p.id);
  ui.setBreathCatalog(breathCatalog());
  if (persist) saveStore({ breath: p.id });
}

/** 应用某个模式的微调设置；正在运行时从新的一轮吸气重新开始。 */
function tuneBreath(id, settings) {
  const p = BREATH_PATTERNS.find((x) => x.id === id);
  if (!p) return;
  breathSettings[p.id] = normalizeSettings(p, settings);
  saveStore({ breathPatterns: breathSettings });
  ui.setBreathCatalog(breathCatalog());
  if (breathId === p.id) {
    startBreathGuide(p);
    ui.setBreath(p.id);
    ui.toast(`「${p.name}」已按新节奏重新开始`, 2400);
  }
}

function resetBreath(id) {
  const p = BREATH_PATTERNS.find((x) => x.id === id);
  if (!p) return;
  breathSettings[p.id] = defaultSettings(p);
  saveStore({ breathPatterns: breathSettings });
  ui.setBreathCatalog(breathCatalog());
  if (breathId === p.id) {
    startBreathGuide(p);
    ui.setBreath(p.id);
  }
  ui.toast(`已恢复「${p.name}」的默认节奏`, 2400);
}

function setTimer(min) {
  ui.setTimer(min);
  if (min > 0) {
    lastTimerMin = min;
    timerEnd = performance.now() + min * 60000;
    ui.setTimerLeft(min * 60);
    ui.toast(`已设定 ${min} 分钟，结束时声音会缓缓淡出`);
  } else {
    timerEnd = 0;
  }
}

function finish() {
  ending = true;
  timerEnd = 0;
  ui.setTimer(0);
  setBreath(null, { persist: false });
  engine.fadeTo(0, 24);
  world.fadeOut(10);
  setTimeout(() => {
    if (ending) ui.showEnd();
  }, 22000);
}

function restart(withTimer) {
  ui.hideEnd();
  ending = false;
  paused = false;
  if (world) world.paused = false;
  ui.setPlaying(true);
  engine.fadeTo(1, 6);
  world.fadeIn(6);
  if (store.breath) setBreath(store.breath);
  if (withTimer && lastTimerMin > 0) setTimer(lastTimerMin);
}

// 声音事件 → 画面
engine.on('bird', (e) => world?.onBird(e, audioNow()));
engine.on('cricket', (e) => world?.onCricket(e, audioNow()));
engine.on('trill', (e) => world?.onTrill(e, audioNow()));
engine.on('bowl', (e) => world?.onBowl(e, audioNow()));
engine.on('thunder', (e) => world?.onThunder(e, audioNow()));

// 轻点树木：颂钵在树的方向响起，树冠落下一阵叶子
world?.setScene(current, { instant: true });
if (world) {
  world.onTap = (x, y) => {
    if (!started || paused || ending) return;
    const tree = world.pickTree(x, y);
    if (!tree) return;
    const c = tree.crown;
    const d = Math.hypot(c.x, c.z) || 1;
    const k = Math.min(1, 12 / d);
    engine.strikeBowl({ x: c.x * k, y: c.y, z: c.z * k }, 0.9);
    world.leafBurst(tree);
  };
  window.addEventListener('resize', () => world.resize());
}

// 仅 ?fps=1 开启的帧率角标：只读取帧计数与渲染尺寸，不改变 autoQuality 或画质档位
let hudEl = null;
let hudFrames = 0;
if (showFpsHud && world) {
  hudEl = document.createElement('div');
  hudEl.id = 'fps-hud';
  hudEl.style.cssText = 'position:fixed;left:10px;top:10px;z-index:9999;pointer-events:none;padding:4px 9px;border-radius:6px;background:rgba(10,16,12,0.55);color:#dff3d8;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:0.02em;';
  hudEl.textContent = '...';
  document.body.appendChild(hudEl);
  let hudLastTime = performance.now();
  let hudLastFrames = 0;
  setInterval(() => {
    const now = performance.now();
    const dt = (now - hudLastTime) / 1000;
    const fps = dt > 0 ? (hudFrames - hudLastFrames) / dt : 0;
    hudLastTime = now;
    hudLastFrames = hudFrames;
    const pr = world.renderer.getPixelRatio();
    hudEl.textContent = `${fps.toFixed(0)} fps · ${world.tier} · PR ${pr.toFixed(2)} · ${world.renderer.domElement.width}×${world.renderer.domElement.height}`;
  }, 500);
}

let last = performance.now();
function frame(now) {
  // 先排下一帧：即使某一帧出错，画面循环也不会停住
  requestAnimationFrame(frame);
  if (showFpsHud) hudFrames++;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const b = breath.update(clock());
  if (b) ui.setBreathState(b);
  engine.update(world.camera);
  world.update(dt, started ? engine : null);
  ui.setLevel(engine.vis.level);
  if (timerEnd && !paused && !ending) {
    const left = (timerEnd - now) / 1000;
    ui.setTimerLeft(left);
    if (left <= 0) finish();
  }
}
if (world) requestAnimationFrame(frame);

// 调试与自检入口
window.__forest = {
  engine,
  ui,
  get world() {
    return world;
  },
  get current() {
    return current;
  },
  get breathId() {
    return breathId;
  },
  get breathSettings() {
    return breathSettings;
  },
  start,
  switchScene,
  setBreath,
  tuneBreath,
  resetBreath,
  setTimer,
  finish,
};
