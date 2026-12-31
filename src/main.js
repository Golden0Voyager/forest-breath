// 入口：把声音引擎、三维世界与界面接在一起。

import './style.css';
import { BREATH_PATTERNS, sceneById } from './config/scenes.js';
import { AudioEngine } from './audio/engine.js';
import { World } from './scene/world.js';
import { UI } from './ui/ui.js';
import { BreathGuide, defaultSettings, normalizeSettings, rhythmLabel } from './breath.js';
import { PracticeSession } from './session.js';
import { configFromPreset, normalizeLastSession } from './config/practices.js';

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
let lastSession = normalizeLastSession(store.lastSession);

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
let suppressBreathCue = false;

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
  if (suppressBreathCue) return;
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
let breathRunId = 0;
const session = new PracticeSession();
let finishTimer = 0;
let finishEpoch = 0;
let endTimer = 0;
let endEpoch = 0;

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
  onPractice(id) {
    const config = configFromPreset(id);
    if (config) startPractice(config);
  },
  onLastSession() {
    if (lastSession) startPractice({ ...lastSession });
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
ui.setLastSession(lastSession);

/** 有效定时练习才写入 lastSession；自由进入与不限时聆听不覆盖上次记录。 */
function rememberSession() {
  const c = session.config;
  if (!c || !(c.minutes > 0)) return;
  lastSession = {
    presetId: c.presetId,
    sceneId: c.sceneId,
    breathId: c.breathId,
    minutes: c.minutes,
  };
  saveStore({ lastSession });
  ui.setLastSession(lastSession);
}

function cancelSessionFinish() {
  finishEpoch++;
  if (finishTimer) {
    clearTimeout(finishTimer);
    finishTimer = 0;
  }
}

/** 按会话剩余时间安排唯一结束 timeout；代数令牌保证旧回调不会结束新练习。 */
function scheduleSessionFinish() {
  cancelSessionFinish();
  if (session.status !== 'running') return;
  const left = session.remaining(performance.now());
  if (left === null) return;
  const epoch = finishEpoch;
  finishTimer = setTimeout(() => {
    finishTimer = 0;
    if (epoch !== finishEpoch || session.status !== 'running') return;
    checkSession(performance.now());
    if (session.status === 'running') scheduleSessionFinish();
  }, Math.max(0, left * 1000));
}

/** 每帧与回到前台时更新倒计时显示并补查到期的会话。 */
function checkSession(now) {
  if (session.status !== 'running' && session.status !== 'paused') return;
  const left = session.remaining(now);
  if (left === null) return;
  ui.setTimerLeft(left);
  if (left <= 0 && session.status === 'running') finish();
}

/** 统一启动路径：预设、继续上次与自由进入都从原用户点击调用栈里启动音频。 */
function startPractice(config) {
  if (!world) return;
  const fresh = !started;
  if (fresh) {
    if (!engine.start()) {
      ui.showFatal('当前浏览器无法启用 Web Audio，请换用新版浏览器或检查静音与隐私设置。');
      return;
    }
    started = true;
    engine.setMaster(store.master ?? 0.8);
  }
  const now = performance.now();
  endEpoch++;
  if (endTimer) {
    clearTimeout(endTimer);
    endTimer = 0;
  }
  cancelSessionFinish();
  ui.hideEnd();
  session.start(config, now);

  const sc = sceneById(config.sceneId);
  current = sc;
  if (world) world.paused = false;
  engine.setScene(sc.id, { instant: fresh });
  if (fresh) {
    ui.setScene(sc, engine.levels, engine.wind, engine.master);
    ui.showMain();
    world.setScene(sc);
    saveStore({ scene: sc.id });
    setTimeout(() => ui.toast('轻点树木，听落叶与颂钵 · 拖动可环顾四周', 5200), 2600);
  } else {
    world.setScene(sc);
    ui.setScene(sc, sc.audio.layers, sc.audio.wind, engine.master);
    engine.fadeTo(1, 6);
    world.fadeIn(6);
    saveStore({ scene: sc.id });
  }

  applyBreath(config.breathId, { persist: false });
  ui.setPlaying(true);
  ui.setTimer(config.minutes);
  if (config.minutes > 0) ui.setTimerLeft(session.remaining(now));
  scheduleSessionFinish();
  rememberSession();
}

function start() {
  if (started || !world) return;
  const savedBreath = BREATH_PATTERNS.some((p) => p.id === store.breath) ? store.breath : null;
  startPractice({
    presetId: null,
    sceneId: current.id,
    breathId: savedBreath,
    minutes: 0,
  });
}

function switchScene(id) {
  const sc = sceneById(id);
  const status = session.status;
  if (status === 'ending' || status === 'ended' || !world || sc.id === current.id) return;
  current = sc;
  world.setScene(sc);
  if (started) engine.setScene(sc.id);
  ui.setScene(sc, sc.audio.layers, sc.audio.wind, engine.master);
  saveStore({ scene: sc.id });
  if (started && session.config) {
    session.configure({ sceneId: sc.id, breathId });
    rememberSession();
  }
}

function togglePlay() {
  if (!started || session.status === 'idle' || session.status === 'ending' || session.status === 'ended') return;
  const now = performance.now();
  if (session.status === 'paused') session.resume(now);
  else session.pause(now);
  const paused = session.status === 'paused';
  if (world) world.paused = paused;
  if (paused) {
    engine.pause();
    scheduleSessionFinish();
  } else {
    engine.resume();
    if (pendingCue) {
      const next = pendingCue;
      pendingCue = null;
      playBreathCue(next.phase, next.dur);
    }
    scheduleSessionFinish();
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
  // 先同步旧 guide 已完成的轮次，再停止它并开启新 run。
  session.updateBreath(breathRunId, breath.round);
  stopBreathCue();
  breathRunId += 1;
  breath.start(p, breathSettings[p.id], clock());
  session.beginBreathRun(breathRunId, p.id);
}

function applyBreath(id, { persist = true } = {}) {
  const p = BREATH_PATTERNS.find((x) => x.id === id) || null;
  if (!p) {
    breathId = null;
    session.updateBreath(breathRunId, breath.round);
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

function setBreath(id, options = {}) {
  if (session.status === 'ending' || session.status === 'ended') return;
  applyBreath(id, options);
  if (started && session.config) {
    session.configure({ sceneId: current.id, breathId });
    rememberSession();
  }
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
  if (session.status === 'ending' || session.status === 'ended' || !session.config) return;
  const now = performance.now();
  session.setDuration(min, now);
  ui.setTimer(min);
  if (min > 0) {
    ui.setTimerLeft(session.remaining(now));
    ui.toast(`已设定 ${min} 分钟，结束时声音会缓缓淡出`);
  }
  scheduleSessionFinish();
  rememberSession();
}

function finish() {
  if (session.status !== 'running' && session.status !== 'paused') return;
  // 淡出前按当前音频时钟刷新最后一帧轮次（不触发新提示音），再冻结 summary。
  suppressBreathCue = true;
  const state = breath.update(clock());
  suppressBreathCue = false;
  if (state) ui.setBreathState(state);
  session.updateBreath(breathRunId, breath.round);
  const summary = session.finish(performance.now());
  if (!summary) return;
  cancelSessionFinish();
  ui.setTimer(0);
  applyBreath(null, { persist: false });
  engine.fadeTo(0, 24);
  world.fadeOut(10);
  const epoch = ++endEpoch;
  endTimer = setTimeout(() => {
    endTimer = 0;
    if (epoch !== endEpoch || session.status !== 'ending') return;
    session.completeEnding();
    ui.showEnd(summary);
  }, 22000);
}

function restart(withTimer) {
  ui.hideEnd();
  const prev = session.summary?.config || session.config;
  const config = prev
    ? { ...prev }
    : { presetId: null, sceneId: current.id, breathId: store.breath || null, minutes: 0 };
  if (!withTimer) {
    config.minutes = 0;
    config.presetId = null;
  }
  startPractice(config);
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
    if (!started || session.status !== 'running') return;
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

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  checkSession(performance.now());
  scheduleSessionFinish();
});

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
  if (breathId) session.updateBreath(breathRunId, breath.round);
  engine.update(world.camera);
  world.update(dt, started ? engine : null);
  ui.setLevel(engine.vis.level);
  checkSession(now);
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
  get session() {
    return session;
  },
  start,
  switchScene,
  setBreath,
  tuneBreath,
  resetBreath,
  setTimer,
  finish,
};
