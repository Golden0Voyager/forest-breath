// 练习预设与上次配置校验：纯数据与纯函数，不碰 DOM 或音频。
// 预设引用现有场景与呼吸模式 ID，不复制四段时长。

import { SCENES, BREATH_PATTERNS } from './scenes.js';

export const SESSION_MINUTES = [5, 10, 15, 20, 30, 45];

export const PRACTICE_PRESETS = [
  { id: 'quickRelax', name: '快速放松', sceneId: 'bamboo', breathId: 'relax', minutes: 5 },
  { id: 'squareFocus', name: '方形专注', sceneId: 'birch', breathId: 'square', minutes: 10 },
  { id: 'sleepExhale', name: '睡前长呼气', sceneId: 'pine', breathId: 'longExhale', minutes: 20 },
];

export function practiceById(id) {
  return PRACTICE_PRESETS.find((p) => p.id === id) || null;
}

export function configFromPreset(id) {
  const preset = practiceById(id);
  if (!preset) return null;
  return {
    presetId: preset.id,
    sceneId: preset.sceneId,
    breathId: preset.breathId,
    minutes: preset.minutes,
  };
}

function validScene(id) {
  return SCENES.some((s) => s.id === id);
}

function validBreath(id) {
  return id === null || BREATH_PATTERNS.some((p) => p.id === id);
}

/** 校验并归一 lastSession；任何核心字段非法都整条回退 null，未知 presetId 仅清为 null。 */
export function normalizeLastSession(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { presetId, sceneId, breathId, minutes } = raw;
  if (!validScene(sceneId)) return null;
  if (breathId === undefined || !validBreath(breathId)) return null;
  if (!SESSION_MINUTES.includes(minutes)) return null;
  const preset = typeof presetId === 'string' ? practiceById(presetId) : null;
  return { presetId: preset ? preset.id : null, sceneId, breathId, minutes };
}

export function practiceDescription(config) {
  const scene = SCENES.find((s) => s.id === config.sceneId);
  const breath = config.breathId ? BREATH_PATTERNS.find((p) => p.id === config.breathId) : null;
  const parts = [scene ? scene.name : config.sceneId, breath ? breath.name : '无呼吸引导'];
  parts.push(config.minutes > 0 ? `${config.minutes} 分钟` : '不限时');
  return parts.join(' · ');
}

/** 结束页实际练习时间：mm:ss，负值按 0，分钟可超过 99。 */
export function formatPracticeTime(seconds) {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** 结束页分模式轮次：按对象插入顺序输出，例如「方形呼吸 8 轮 · 共振呼吸 3 轮」。 */
export function formatBreathRounds(breathRounds) {
  if (!breathRounds || typeof breathRounds !== 'object') return '';
  const parts = [];
  for (const [id, rounds] of Object.entries(breathRounds)) {
    if (!(rounds > 0)) continue;
    const pattern = BREATH_PATTERNS.find((p) => p.id === id);
    parts.push(`${pattern ? pattern.name : id} ${rounds} 轮`);
  }
  return parts.join(' · ');
}
