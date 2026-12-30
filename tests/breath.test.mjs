import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BreathGuide,
  PHASE_NAMES,
  PHASE_ORDER,
  BREATH_LIMITS,
  defaultSettings,
  normalizeSettings,
  rhythmLabel,
} from '../src/breath.js';
import { BREATH_PATTERNS } from '../src/config/scenes.js';

const PATTERNS = new Map(BREATH_PATTERNS.map((p) => [p.id, p]));

const pattern = (id) => {
  const p = PATTERNS.get(id);
  assert.ok(p, `缺少呼吸模式 ${id}`);
  return p;
};

const settingsFor = (id) => defaultSettings(pattern(id));

function makeGuide() {
  const events = [];
  const guide = new BreathGuide((phase, dur) => events.push({ phase, dur }));
  return { guide, events };
}

function walk(guide, total, step = 0.25) {
  const seen = [];
  for (let t = 0; t < total; t += step) {
    const state = guide.update(t);
    assert.ok(state, '呼吸状态不应为空');
    const last = seen[seen.length - 1];
    if (!last || last.phase !== state.phase) seen.push({ phase: state.phase, dur: state.dur });
  }
  return seen;
}

test('八种节奏都保留四阶段顺序与默认时长', () => {
  const expected = {
    relax: { in: 4, holdIn: 4, out: 6, holdOut: 0 },
    sleep: { in: 4, holdIn: 7, out: 8, holdOut: 0 },
    balance: { in: 5, holdIn: 0, out: 5, holdOut: 0 },
    triangle: { in: 4, holdIn: 4, out: 4, holdOut: 0 },
    square: { in: 4, holdIn: 4, out: 4, holdOut: 4 },
    longExhale: { in: 4, holdIn: 0, out: 6, holdOut: 0 },
    coherent: { in: 5.5, holdIn: 0, out: 5.5, holdOut: 0 },
    custom: { in: 4, holdIn: 0, out: 6, holdOut: 0 },
  };
  assert.deepEqual([...PATTERNS.keys()].sort(), Object.keys(expected).sort());
  for (const [id, durations] of Object.entries(expected)) {
    const p = pattern(id);
    const settings = defaultSettings(p);
    for (const key of PHASE_ORDER) assert.equal(settings[key], durations[key], `${id}.${key}`);
    const { guide } = makeGuide();
    guide.start(p, settings, 0);
    const total = PHASE_ORDER.reduce((sum, key) => sum + settings[key], 0);
    const seen = walk(guide, total);
    const order = PHASE_ORDER.filter((key) => settings[key] > 0);
    assert.deepEqual(
      seen.map((s) => s.phase),
      order,
      `${id} 的相位顺序`,
    );
    assert.deepEqual(
      seen.map((s) => s.dur),
      order.map((key) => settings[key]),
      `${id} 的相位时长`,
    );
  }
});

test('吸气后屏息保持满值 1，呼气后屏息保持空值 0', () => {
  const { guide } = makeGuide();
  const p = pattern('square');
  const settings = settingsFor('square');
  guide.start(p, settings, 0);

  const holdIn = guide.update(5);
  assert.equal(holdIn.phase, 'holdIn');
  assert.equal(holdIn.value, 1);
  assert.equal(guide.update(7.9).value, 1);

  const exhaling = guide.update(11);
  assert.equal(exhaling.phase, 'out');
  assert.ok(exhaling.value > 0 && exhaling.value < 1);

  const holdOut = guide.update(13);
  assert.equal(holdOut.phase, 'holdOut');
  assert.equal(holdOut.value, 0);
  assert.equal(guide.update(15.5).value, 0);

  const inhaling = guide.update(2);
  assert.equal(inhaling.phase, 'in');
  assert.ok(inhaling.value > 0 && inhaling.value < 1);
});

test('零秒屏息直接跳过，不出现 NaN、除零或零秒相位', () => {
  for (const id of ['balance', 'triangle', 'longExhale', 'custom']) {
    const { guide, events } = makeGuide();
    const p = pattern(id);
    const settings = settingsFor(id);
    guide.start(p, settings, 0);
    const total = PHASE_ORDER.reduce((sum, key) => sum + settings[key], 0);
    for (let t = 0; t <= total + 1; t += 0.5) {
      const state = guide.update(t);
      assert.ok(Number.isFinite(state.k) && state.k >= 0 && state.k <= 1, `${id} 的相位进度`);
      assert.ok(Number.isFinite(state.value), `${id} 的圆环值`);
      assert.ok(Number.isFinite(state.dur) && state.dur > 0, `${id} 的相位时长`);
    }
    for (const event of events) {
      if (settings[event.phase] === 0) assert.fail(`${id} 不应进入零秒相位 ${event.phase}`);
    }
  }
});

test('5.5 秒小数节奏按音频时钟准确切换', () => {
  const { guide, events } = makeGuide();
  const p = pattern('coherent');
  const settings = settingsFor('coherent');
  guide.start(p, settings, 0);

  const a = guide.update(5.4);
  assert.equal(a.phase, 'in');
  assert.equal(a.dur, 5.5);
  assert.ok(Math.abs(a.k - 5.4 / 5.5) < 1e-9);

  const b = guide.update(5.6);
  assert.equal(b.phase, 'out');
  assert.equal(b.dur, 5.5);

  const c = guide.update(10.9);
  assert.equal(c.phase, 'out');

  const d = guide.update(11.05);
  assert.equal(d.phase, 'in');
  assert.ok(d.k < 0.02);

  assert.deepEqual(
    events.map((e) => e.phase),
    ['in', 'out', 'in'],
  );
});

test('重新开始从新的一轮吸气开始', () => {
  const { guide, events } = makeGuide();
  const p = pattern('coherent');
  const settings = settingsFor('coherent');
  guide.start(p, settings, 0);
  assert.equal(guide.update(0).phase, 'in');
  assert.equal(guide.update(6).phase, 'out');

  guide.start(p, settings, 6);
  const state = guide.update(6);
  assert.equal(state.phase, 'in');
  assert.equal(state.k, 0);

  assert.deepEqual(
    events.map((e) => e.phase),
    ['in', 'out', 'in'],
  );
});

test('同一时间重复更新不会重复触发相位回调', () => {
  const { guide, events } = makeGuide();
  const p = pattern('relax');
  guide.start(p, settingsFor('relax'), 0);

  guide.update(3);
  guide.update(3);
  guide.update(3);
  assert.equal(events.length, 1);

  guide.update(4.5);
  guide.update(4.5);
  assert.equal(events.length, 2);
  assert.equal(events[1].phase, 'holdIn');
});

test('停止后不再返回状态', () => {
  const { guide } = makeGuide();
  guide.start(pattern('balance'), settingsFor('balance'), 0);
  assert.ok(guide.update(1));
  guide.stop();
  assert.equal(guide.update(2), null);
});

test('大范围时间跳转解析定位轮次，不使用逐轮补循环', () => {
  const { guide } = makeGuide();
  const p = pattern('longExhale');
  const settings = settingsFor('longExhale');
  guide.start(p, settings, 0);

  const started = Date.now();
  const state = guide.update(1e9);
  const elapsed = Date.now() - started;

  assert.ok(elapsed < 250, `跳转耗时 ${elapsed}ms，疑似逐轮补循环`);
  assert.ok(Number.isFinite(state.k) && state.k >= 0 && state.k <= 1);
  assert.ok(Number.isFinite(state.value));
  assert.ok(state.round > 1000);
  assert.equal(state.exhale, settings.progression.target);
  assert.ok(['in', 'holdIn', 'out', 'holdOut'].includes(state.phase));
});

test('延长呼气每完成 5 轮增加 0.5 秒，到达目标后保持', () => {
  const { guide } = makeGuide();
  const p = pattern('longExhale');
  const settings = settingsFor('longExhale');
  assert.deepEqual(settings.progression, { enabled: true, target: 8 });
  guide.start(p, settings, 0);

  const checkpoints = [
    { t: 49.9, round: 4, exhale: 6 },
    { t: 50, round: 5, exhale: 6.5, phase: 'in' },
    { t: 102.5, round: 10, exhale: 7, phase: 'in' },
    { t: 157.5, round: 15, exhale: 7.5, phase: 'in' },
    { t: 215, round: 20, exhale: 8, phase: 'in' },
    { t: 997, round: 85, exhale: 8, phase: 'in' },
  ];
  for (const { t, round, exhale, phase } of checkpoints) {
    const state = guide.update(t);
    assert.equal(state.round, round, `t=${t} 的轮次`);
    assert.equal(state.exhale, exhale, `t=${t} 的呼气时长`);
    if (phase) assert.equal(state.phase, phase);
  }
});

test('关闭渐进时呼气时长保持不变', () => {
  const { guide } = makeGuide();
  const p = pattern('longExhale');
  const settings = normalizeSettings(p, {
    out: 6,
    progression: { enabled: false, target: 9 },
  });
  guide.start(p, settings, 0);
  const state = guide.update(500);
  assert.equal(state.exhale, 6);
  assert.ok(state.round > 5);
});

test('切换模式后渐进轮次不跨训练保存', () => {
  const { guide } = makeGuide();
  const long = pattern('longExhale');
  const custom = pattern('custom');
  guide.start(long, settingsFor('longExhale'), 0);
  assert.equal(guide.update(50).exhale, 6.5);
  assert.equal(guide.round, 5);

  guide.start(custom, settingsFor('custom'), 50);
  const customState = guide.update(50);
  assert.equal(customState.round, 0);
  assert.equal(customState.exhale, 6);

  guide.start(long, settingsFor('longExhale'), 50);
  const restarted = guide.update(50);
  assert.equal(restarted.round, 0);
  assert.equal(restarted.exhale, 6);
});

test('非法、越界、缺字段的存储值回退默认或夹到边界', () => {
  const p = pattern('triangle');
  assert.deepEqual(normalizeSettings(p, null), defaultSettings(p));
  assert.deepEqual(normalizeSettings(p, 'nope'), defaultSettings(p));
  assert.deepEqual(normalizeSettings(p, []), defaultSettings(p));

  const broken = normalizeSettings(p, {
    in: 'x',
    holdIn: NaN,
    out: 99,
    holdOut: 5,
  });
  assert.equal(broken.in, 4, '非法类型回退默认');
  assert.equal(broken.holdIn, 4, 'NaN 回退默认');
  assert.equal(broken.out, 12, '越界夹到上限');
  assert.equal(broken.holdOut, 0, '三角形不可调段保持默认');

  const clamped = normalizeSettings(p, { in: -5, holdIn: 0, out: 2.2 });
  assert.equal(clamped.in, 2);
  assert.equal(clamped.holdIn, 0);
  assert.equal(clamped.out, 2);

  assert.deepEqual(normalizeSettings(pattern('relax'), { in: 5 }), {
    ...defaultSettings(pattern('relax')),
    in: 5,
  });
});

test('全部模式面对任意垃圾输入都保持有限且在范围内', () => {
  const garbage = [
    null,
    undefined,
    42,
    'x',
    [],
    { in: Infinity, holdIn: -1, out: '9', holdOut: null },
    { linked: 'yes', progression: { enabled: 'yes', target: Infinity } },
    { in: 1e9, holdIn: 1e9, out: 1e9, holdOut: 1e9 },
  ];
  for (const p of BREATH_PATTERNS) {
    for (const raw of garbage) {
      const s = normalizeSettings(p, raw);
      for (const key of PHASE_ORDER) {
        assert.ok(Number.isFinite(s[key]), `${p.id}.${key} 必须是有限数`);
        assert.ok(s[key] >= BREATH_LIMITS[key].min && s[key] <= BREATH_LIMITS[key].max, `${p.id}.${key} 越界`);
        assert.equal(Math.round(s[key] * 2) / 2, s[key], `${p.id}.${key} 必须是 0.5 秒步进`);
      }
      assert.match(rhythmLabel(s), /^[0-9.]+-[0-9.]+-[0-9.]+-[0-9.]+$/);
    }
  }
});

test('方形呼吸默认联动且使用 2–10 秒交集，解除后独立调整', () => {
  const p = pattern('square');
  const linked = normalizeSettings(p, { in: 7, holdIn: 12, out: 3, holdOut: 0 });
  assert.equal(linked.linked, true);
  assert.deepEqual(
    [linked.in, linked.holdIn, linked.out, linked.holdOut],
    [7, 7, 7, 7],
  );

  const capped = normalizeSettings(p, { in: 12 });
  assert.deepEqual(
    [capped.in, capped.holdIn, capped.out, capped.holdOut],
    [10, 10, 10, 10],
  );

  const free = normalizeSettings(p, {
    linked: false,
    in: 12,
    holdIn: 0,
    out: 3,
    holdOut: 9.5,
  });
  assert.equal(free.linked, false);
  assert.deepEqual([free.in, free.holdIn, free.out, free.holdOut], [12, 0, 3, 9.5]);
});

test('共振呼吸的吸气与呼气始终等长', () => {
  const p = pattern('coherent');
  assert.deepEqual([defaultSettings(p).in, defaultSettings(p).out], [5.5, 5.5]);

  const fromIn = normalizeSettings(p, { in: 6, out: 12 });
  assert.deepEqual([fromIn.in, fromIn.out], [6, 6]);

  const fromOut = normalizeSettings(p, { out: 9 });
  assert.deepEqual([fromOut.in, fromOut.out], [9, 9]);

  const clamped = normalizeSettings(p, { in: 20 });
  assert.deepEqual([clamped.in, clamped.out], [12, 12]);
});

test('延长呼气目标限制在当前呼气至 12 秒，起始 12 秒时禁用渐进', () => {
  const p = pattern('longExhale');

  const below = normalizeSettings(p, { out: 10, progression: { enabled: true, target: 6 } });
  assert.equal(below.progression.target, 10);
  assert.equal(below.progression.enabled, true);

  const snapped = normalizeSettings(p, { out: 6, progression: { enabled: true, target: 9.3 } });
  assert.equal(snapped.progression.target, 9.5);

  const maxed = normalizeSettings(p, { out: 12, progression: { enabled: true, target: 12 } });
  assert.equal(maxed.progression.enabled, false);
  assert.equal(maxed.progression.target, 12);

  const defaultTarget = normalizeSettings(p, { out: 9, progression: { enabled: true } });
  assert.equal(defaultTarget.progression.target, 9);

  const off = normalizeSettings(p, { out: 6, progression: { enabled: false, target: 8 } });
  assert.deepEqual(off.progression, { enabled: false, target: 8 });
});

test('节奏标签显示四段当前时长', () => {
  assert.equal(rhythmLabel(defaultSettings(pattern('coherent'))), '5.5-0-5.5-0');
  assert.equal(rhythmLabel(defaultSettings(pattern('square'))), '4-4-4-4');
  assert.equal(rhythmLabel(defaultSettings(pattern('relax'))), '4-4-6-0');
  assert.equal(rhythmLabel(normalizeSettings(pattern('custom'), { in: 2.5, holdIn: 10, out: 12, holdOut: 0.5 })), '2.5-10-12-0.5');
});

test('PHASE_NAMES 覆盖四个阶段', () => {
  assert.deepEqual(Object.keys(PHASE_NAMES).sort(), [...PHASE_ORDER].sort());
  for (const key of PHASE_ORDER) assert.ok(PHASE_NAMES[key].length > 0);
});
