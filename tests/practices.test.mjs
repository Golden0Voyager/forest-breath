import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRACTICE_PRESETS,
  SESSION_MINUTES,
  practiceById,
  configFromPreset,
  normalizeLastSession,
  practiceDescription,
  formatPracticeTime,
  formatBreathRounds,
} from '../src/config/practices.js';
import { SCENES, BREATH_PATTERNS } from '../src/config/scenes.js';

test('SESSION_MINUTES 与设计一致', () => {
  assert.deepEqual(SESSION_MINUTES, [5, 10, 15, 20, 30, 45]);
});

test('三个练习预设的值与设计表一致且引用有效场景/呼吸', () => {
  assert.deepEqual(
    PRACTICE_PRESETS.map(({ id, name, sceneId, breathId, minutes }) => ({ id, name, sceneId, breathId, minutes })),
    [
      { id: 'quickRelax', name: '快速放松', sceneId: 'bamboo', breathId: 'relax', minutes: 5 },
      { id: 'squareFocus', name: '方形专注', sceneId: 'birch', breathId: 'square', minutes: 10 },
      { id: 'sleepExhale', name: '睡前长呼气', sceneId: 'pine', breathId: 'longExhale', minutes: 20 },
    ],
  );
  assert.equal(new Set(PRACTICE_PRESETS.map((p) => p.id)).size, PRACTICE_PRESETS.length, '预设 id 必须唯一');
  for (const p of PRACTICE_PRESETS) {
    assert.ok(SCENES.some((s) => s.id === p.sceneId), `${p.id} 的场景必须存在`);
    assert.ok(BREATH_PATTERNS.some((b) => b.id === p.breathId), `${p.id} 的呼吸模式必须存在`);
    assert.ok(SESSION_MINUTES.includes(p.minutes), `${p.id} 的时长必须属于 SESSION_MINUTES`);
  }
});

test('practiceById 与 configFromPreset', () => {
  assert.equal(practiceById('squareFocus').name, '方形专注');
  assert.equal(practiceById('missing'), null);
  assert.deepEqual(configFromPreset('squareFocus'), {
    presetId: 'squareFocus',
    sceneId: 'birch',
    breathId: 'square',
    minutes: 10,
  });
  assert.equal(configFromPreset('missing'), null);

  const a = configFromPreset('quickRelax');
  const b = configFromPreset('quickRelax');
  assert.notEqual(a, b, '每次返回新对象，避免调用方改写共享状态');
  a.sceneId = 'pine';
  assert.equal(configFromPreset('quickRelax').sceneId, 'bamboo');
  assert.equal(practiceById('quickRelax').sceneId, 'bamboo');
});

test('practiceDescription 格式化首屏说明', () => {
  assert.equal(practiceDescription(configFromPreset('quickRelax')), '竹林晨风 · 放松 · 5 分钟');
  assert.equal(practiceDescription(configFromPreset('squareFocus')), '白桦溪畔 · 方形呼吸 · 10 分钟');
  assert.equal(practiceDescription(configFromPreset('sleepExhale')), '松林细雨 · 延长呼气 · 20 分钟');
  assert.equal(
    practiceDescription({ presetId: null, sceneId: 'pine', breathId: null, minutes: 20 }),
    '松林细雨 · 无呼吸引导 · 20 分钟',
  );
});

test('normalizeLastSession 保留合法记录并归一未知 presetId', () => {
  assert.deepEqual(normalizeLastSession({ presetId: 'bad', sceneId: 'pine', breathId: null, minutes: 20 }), {
    presetId: null,
    sceneId: 'pine',
    breathId: null,
    minutes: 20,
  });
  assert.deepEqual(normalizeLastSession({ presetId: 'squareFocus', sceneId: 'birch', breathId: 'square', minutes: 10 }), {
    presetId: 'squareFocus',
    sceneId: 'birch',
    breathId: 'square',
    minutes: 10,
  });
  assert.deepEqual(normalizeLastSession({ sceneId: 'birch', breathId: null, minutes: 15 }), {
    presetId: null,
    sceneId: 'birch',
    breathId: null,
    minutes: 15,
  });
  for (const minutes of SESSION_MINUTES) {
    assert.equal(normalizeLastSession({ sceneId: 'bamboo', breathId: null, minutes }).minutes, minutes);
  }
});

test('normalizeLastSession 不修改输入', () => {
  const raw = { presetId: 'bad', sceneId: 'birch', breathId: 'square', minutes: 10 };
  const copy = structuredClone(raw);
  normalizeLastSession(raw);
  assert.deepEqual(raw, copy);
});

test('normalizeLastSession 对非法或缺失字段整条回退 null', () => {
  const invalid = [
    null,
    undefined,
    'lastSession',
    42,
    [],
    {},
    { sceneId: 'birch', breathId: 'square' },
    { sceneId: 'birch', minutes: 10 },
    { sceneId: 'birch', breathId: 'square' },
    { breathId: 'square', minutes: 10 },
    { sceneId: 'unknown', breathId: 'square', minutes: 10 },
    { sceneId: 'birch', breathId: 'unknown', minutes: 10 },
    { sceneId: 'birch', breathId: '', minutes: 10 },
    { sceneId: 'birch', breathId: 3, minutes: 10 },
    { sceneId: 'birch', breathId: 'square', minutes: 0 },
    { sceneId: 'birch', breathId: 'square', minutes: 7 },
    { sceneId: 'birch', breathId: 'square', minutes: 60 },
    { sceneId: 'birch', breathId: 'square', minutes: Infinity },
    { sceneId: 'birch', breathId: 'square', minutes: '10' },
    { sceneId: 'birch', breathId: 'square', minutes: -5 },
    { sceneId: 'birch', breathId: 'square', minutes: NaN },
  ];
  for (const raw of invalid) {
    assert.equal(normalizeLastSession(raw), null, `应回退 null：${JSON.stringify(raw) ?? String(raw)}`);
  }
});

test('formatPracticeTime 输出 mm:ss，负值按 0，分钟可超过 99', () => {
  assert.equal(formatPracticeTime(0), '00:00');
  assert.equal(formatPracticeTime(-5), '00:00');
  assert.equal(formatPracticeTime(59.9), '00:59');
  assert.equal(formatPracticeTime(600.9), '10:00');
  assert.equal(formatPracticeTime(6000), '100:00');
  assert.equal(formatPracticeTime(3599), '59:59');
});

test('formatBreathRounds 按插入顺序输出分模式轮次，空对象返回空串', () => {
  assert.equal(formatBreathRounds({ square: 8, coherent: 3 }), '方形呼吸 8 轮 · 共振呼吸 3 轮');
  assert.equal(formatBreathRounds({ coherent: 1 }), '共振呼吸 1 轮');
  assert.equal(formatBreathRounds({ square: 0, coherent: 3 }), '共振呼吸 3 轮');
  assert.equal(formatBreathRounds({}), '');
  assert.equal(formatBreathRounds(null), '');
});
