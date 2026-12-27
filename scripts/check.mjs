// 配置自检（不需要浏览器）：检查场景配置是否完整、数值是否越界。
// 用法：npm run check

import { SCENES, LAYERS, BREATH_PATTERNS } from '../src/config/scenes.js';
import { SPECIES } from '../src/scene/forest.js';
import { LEAF_VOICES } from '../src/audio/layers.js';
import { BIRD_VOICES } from '../src/audio/voices.js';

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

for (const p of BREATH_PATTERNS) {
  if (!(p.in > 0 && p.out > 0 && p.hold >= 0)) errors.push(`呼吸节奏 ${p.id} 的时长无效`);
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`配置自检通过：${SCENES.length} 个场景、${LAYERS.length} 个声部、${BREATH_PATTERNS.length} 种呼吸节奏`);
