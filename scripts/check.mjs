// 配置自检（不需要浏览器）：检查场景配置是否完整、数值是否越界。
// 用法：npm run check

import { SCENES, LAYERS, BREATH_PATTERNS } from '../src/config/scenes.js';
import { SPECIES } from '../src/scene/forest.js';
import { LEAF_VOICES } from '../src/audio/layers.js';
import { BIRD_VOICES } from '../src/audio/voices.js';
import { BREATH_LIMITS, LINKED_SQUARE_LIMIT, PROGRESSION, defaultSettings } from '../src/breath.js';
import { PRACTICE_PRESETS, SESSION_MINUTES, configFromPreset } from '../src/config/practices.js';

const errors = [];
const ids = new Set();
const VOICES = Object.keys(LEAF_VOICES);

for (const sc of SCENES) {
  if (ids.has(sc.id)) errors.push(`场景 id 重复：${sc.id}`);
  ids.add(sc.id);
  const a = sc.audio;
  for (const l of LAYERS) {
    const v = a.layers[l.id];
    if (typeof v !== 'number') errors.push(`${sc.id} 缺少声部「${l.name}」的预设音量`);
    else if (v < 0 || v > 1) errors.push(`${sc.id}.${l.id} 预设音量越界：${v}`);
  }
  if (!VOICES.includes(a.leafVoice)) errors.push(`${sc.id} 的树叶音色未知：${a.leafVoice}`);
  if (!Array.isArray(a.birds) || a.birds.length === 0) errors.push(`${sc.id} 没有配置鸟鸣`);
  else for (const b of a.birds) if (!BIRD_VOICES.includes(b)) errors.push(`${sc.id} 的鸟鸣音色未知：${b}`);
  if (!(a.wind >= 0 && a.wind <= 1)) errors.push(`${sc.id} 的风力预设越界：${a.wind}`);
  if (!(a.bowlNote > 60 && a.bowlNote < 800)) errors.push(`${sc.id} 的颂钵音高异常：${a.bowlNote}`);

  const v = sc.visual;
  if (!SPECIES[v.species]) errors.push(`${sc.id} 的树种未知：${v.species}`);
  for (const k of ['sunDir', 'sky', 'fog', 'light', 'ground', 'grass', 'fall']) {
    if (!v[k]) errors.push(`${sc.id}.visual 缺少 ${k}`);
  }
  if (!v.sunDir || v.sunDir.length !== 3 || Math.hypot(...v.sunDir) < 0.1) errors.push(`${sc.id} 的太阳方向无效`);
  if (v.fall && v.fall.colors.length === 0) errors.push(`${sc.id} 没有落叶颜色`);
  if (v.fog && !(v.fog.density > 0 && v.fog.density < 0.2)) errors.push(`${sc.id} 的雾浓度异常：${v.fog.density}`);
}

const breathIds = new Set();
const PHASE_KEYS = ['in', 'holdIn', 'out', 'holdOut'];

for (const p of BREATH_PATTERNS) {
  if (breathIds.has(p.id)) errors.push(`呼吸节奏 id 重复：${p.id}`);
  breathIds.add(p.id);

  if (!p.default || typeof p.default !== 'object') {
    errors.push(`呼吸节奏 ${p.id} 缺少四段默认时长`);
    continue;
  }
  for (const key of PHASE_KEYS) {
    const v = p.default[key];
    const limit = BREATH_LIMITS[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push(`呼吸节奏 ${p.id} 的 ${key} 时长无效：${v}`);
      continue;
    }
    if (v < limit.min || v > limit.max) {
      errors.push(`呼吸节奏 ${p.id}.${key} 时长越界：${v}（允许 ${limit.min}–${limit.max} 秒）`);
    } else if (Math.abs(v / limit.step - Math.round(v / limit.step)) > 1e-9) {
      errors.push(`呼吸节奏 ${p.id}.${key} 必须按 ${limit.step} 秒步进：${v}`);
    }
  }

  if (!Array.isArray(p.tune?.segments) || p.tune.segments.length === 0) {
    errors.push(`呼吸节奏 ${p.id} 没有可调段配置`);
  } else {
    for (const key of p.tune.segments) {
      if (!PHASE_KEYS.includes(key)) errors.push(`呼吸节奏 ${p.id} 的可调段未知：${key}`);
    }
  }

  if (p.tune?.mode === 'square') {
    for (const key of PHASE_KEYS) {
      if (p.default[key] < LINKED_SQUARE_LIMIT.min || p.default[key] > LINKED_SQUARE_LIMIT.max) {
        errors.push(`方形呼吸 ${p.id}.${key} 默认值不在联动交集 ${LINKED_SQUARE_LIMIT.min}–${LINKED_SQUARE_LIMIT.max} 秒内：${p.default[key]}`);
      }
    }
  }

  if (p.tune?.mode === 'longExhale') {
    const prog = defaultSettings(p).progression;
    if (!prog) errors.push(`延长呼气 ${p.id} 缺少默认渐进设置`);
    else if (prog.target < p.default.out || prog.target > PROGRESSION.maxTarget) {
      errors.push(`延长呼气 ${p.id} 的目标 ${prog.target} 必须在当前呼气 ${p.default.out} 至 ${PROGRESSION.maxTarget} 秒之间`);
    }
  }
}

const presetIds = new Set();
for (const p of PRACTICE_PRESETS) {
  if (presetIds.has(p.id)) errors.push(`练习预设 id 重复：${p.id}`);
  presetIds.add(p.id);
  if (!ids.has(p.sceneId)) errors.push(`练习预设 ${p.id} 的场景未知：${p.sceneId}`);
  if (!breathIds.has(p.breathId)) errors.push(`练习预设 ${p.id} 的呼吸节奏未知：${p.breathId}`);
  if (!SESSION_MINUTES.includes(p.minutes)) errors.push(`练习预设 ${p.id} 的时长非法：${p.minutes}`);
  if (!configFromPreset(p.id)) errors.push(`练习预设 ${p.id} 无法转换为启动配置`);
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`配置自检通过：${SCENES.length} 个场景、${LAYERS.length} 个声部、${BREATH_PATTERNS.length} 种呼吸节奏、${PRACTICE_PRESETS.length} 个练习预设`);
