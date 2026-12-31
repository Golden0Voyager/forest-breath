import test from 'node:test';
import assert from 'node:assert/strict';
import { PracticeSession } from '../src/session.js';

const config = (over = {}) => ({
  presetId: 'quickRelax',
  sceneId: 'bamboo',
  breathId: 'relax',
  minutes: 5,
  ...over,
});

test('倒计时只扣减 running 时间，暂停与恢复切换状态', () => {
  const s = new PracticeSession();
  assert.equal(s.status, 'idle');
  assert.equal(s.config, null);
  assert.equal(s.summary, null);
  assert.equal(s.remaining(0), null);

  s.start(config(), 1000);
  assert.equal(s.status, 'running');
  assert.equal(s.remaining(1000), 300);

  s.pause(61000);
  assert.equal(s.status, 'paused');
  assert.equal(s.remaining(161000), 240);

  s.resume(161000);
  assert.equal(s.status, 'running');
  assert.equal(s.remaining(162000), 239);
});

test('非法的重复状态转换不改变时间或状态', () => {
  const s = new PracticeSession();
  s.pause(100);
  s.resume(100);
  s.completeEnding();
  assert.equal(s.status, 'idle');
  assert.equal(s.remaining(100), null);

  s.start(config(), 0);
  s.resume(5000); // running 中重复 resume
  assert.equal(s.status, 'running');
  assert.equal(s.remaining(10000), 290);

  s.pause(10000);
  s.pause(20000); // paused 中重复 pause
  assert.equal(s.status, 'paused');
  assert.equal(s.remaining(50000), 290);
  assert.equal(s.finish(50000).elapsedSeconds, 10);
  assert.equal(s.status, 'ending');
  s.pause(60000);
  s.resume(60000);
  assert.equal(s.status, 'ending');
  s.start(config(), 60000);
  s.pause(70000);
  assert.equal(s.status, 'paused');
  assert.equal(s.finish(70000).elapsedSeconds, 10);
  s.completeEnding();
  assert.equal(s.status, 'ended');
  s.completeEnding();
  assert.equal(s.status, 'ended');
});

test('setDuration 保留已累计时间并从当下重新倒计时，0 表示不限时', () => {
  const s = new PracticeSession();
  s.start(config(), 0);
  s.setDuration(10, 30000);
  assert.equal(s.remaining(30000), 600);
  assert.equal(s.remaining(40000), 590);
  assert.equal(s.config.minutes, 10);
  assert.equal(s.config.presetId, null, '修改时长清空 presetId');

  s.setDuration(0, 40000);
  assert.equal(s.remaining(100000), null);
  assert.equal(s.config.minutes, 0);
  assert.equal(s.finish(100000).elapsedSeconds, 100, '不限时后手动结束仍保留已累计时间');

  const s2 = new PracticeSession();
  s2.start(config(), 1000);
  s2.pause(31000);
  s2.setDuration(5, 100000);
  assert.equal(s2.remaining(200000), 300, '暂停时修改时长从当下提供完整新时长');
  s2.resume(200000);
  assert.equal(s2.remaining(230000), 270);
  assert.equal(s2.finish(230000).elapsedSeconds, 60);
});

test('start 从任意状态重新开始会清零时间与呼吸统计', () => {
  const s = new PracticeSession();
  s.start(config(), 0);
  s.beginBreathRun(1, 'square');
  s.updateBreath(1, 4);
  s.finish(60000);
  s.completeEnding();
  assert.equal(s.status, 'ended');
  assert.ok(s.summary);

  s.start(config({ presetId: 'squareFocus', sceneId: 'birch', breathId: 'square', minutes: 10 }), 100000);
  assert.equal(s.status, 'running');
  assert.equal(s.summary, null);
  assert.equal(s.remaining(100000), 600);
  s.beginBreathRun(2, 'square');
  s.updateBreath(2, 1);
  const summary = s.finish(120000);
  assert.equal(summary.elapsedSeconds, 20);
  assert.equal(summary.totalRounds, 1);
  assert.deepEqual(summary.breathRounds, { square: 1 });
});

test('finish 在淡出前捕获一次 summary 并幂等进入 ending/ended', () => {
  const s = new PracticeSession();
  s.start(config(), 0);
  s.beginBreathRun(1, 'square');
  s.updateBreath(1, 2);
  s.pause(60000); // running 0–60
  s.resume(160000); // paused 60–160
  const summary = s.finish(260000); // running 160–260
  assert.equal(s.status, 'ending');
  assert.equal(summary.elapsedSeconds, 160);
  assert.equal(summary.totalRounds, 2);
  assert.deepEqual(summary.breathRounds, { square: 2 });
  assert.deepEqual(summary.config, config());

  // 推进时间并再次 finish：不增加时间也不覆盖 summary
  const again = s.finish(999000);
  assert.equal(again, summary);
  assert.equal(s.summary, summary);
  assert.equal(s.summary.elapsedSeconds, 160);
  assert.equal(s.remaining(999000), 0);

  s.completeEnding();
  assert.equal(s.status, 'ended');
  const afterEnd = s.finish(1200000);
  assert.equal(afterEnd, summary);
  assert.equal(s.summary.elapsedSeconds, 160);
});

test('idle 状态下 finish 返回 null 且不进入 ending', () => {
  const s = new PracticeSession();
  assert.equal(s.finish(1000), null);
  assert.equal(s.status, 'idle');
  s.completeEnding();
  assert.equal(s.status, 'idle');
});

test('跨 run 与跨模式累计完整呼吸轮次，同模式多次重启合并', () => {
  const s = new PracticeSession();
  s.start(config({ breathId: 'square' }), 0);

  s.beginBreathRun(1, 'square');
  s.updateBreath(1, 7);
  s.beginBreathRun(2, 'coherent');
  s.updateBreath(2, 3);
  s.beginBreathRun(3, 'square');
  s.updateBreath(3, 2);

  const summary = s.finish(60000);
  assert.equal(summary.totalRounds, 12);
  assert.equal(summary.breathRounds.square, 9);
  assert.equal(summary.breathRounds.coherent, 3);
  assert.deepEqual(summary.breathRounds, { square: 9, coherent: 3 });
});

test('同一 run 重复或倒退读数不增加；未知 run 与非有限值被忽略；大读数按差值计入', () => {
  const s = new PracticeSession();
  s.start(config({ breathId: 'square' }), 0);
  s.beginBreathRun(10, 'square');
  s.updateBreath(10, 7);
  s.updateBreath(10, 7);
  s.updateBreath(10, 6);
  s.updateBreath(10, -3);
  s.updateBreath(10, NaN);
  s.updateBreath(10, Infinity);
  s.updateBreath(10, '8');
  s.updateBreath(9, 100);
  s.updateBreath(11, 100);
  assert.equal(s.finish(1000).totalRounds, 7);

  const s2 = new PracticeSession();
  s2.start(config({ breathId: 'coherent' }), 0);
  s2.beginBreathRun(1, 'coherent');
  s2.updateBreath(1, 1000);
  s2.updateBreath(1, 3);
  const summary = s2.finish(1000);
  assert.equal(summary.totalRounds, 1000);
  assert.deepEqual(summary.breathRounds, { coherent: 1000 });
});

test('configure 更新场景与呼吸并清空 presetId，时长保留', () => {
  const s = new PracticeSession();
  s.start(config(), 0);
  s.configure({ sceneId: 'pine', breathId: null });
  assert.deepEqual(s.config, {
    presetId: null,
    sceneId: 'pine',
    breathId: null,
    minutes: 5,
  });
  assert.equal(s.remaining(0), 300, '切换场景或呼吸不影响倒计时');

  s.configure({ sceneId: 'maple', breathId: 'coherent', presetId: 'sleepExhale' });
  assert.equal(s.config.presetId, 'sleepExhale');
  assert.equal(s.config.sceneId, 'maple');
  assert.equal(s.config.breathId, 'coherent');

  // 仅微调当前呼吸设置不调用 configure，presetId 保持
  assert.equal(s.config.presetId, 'sleepExhale');
});

test('分模式轮次按首次使用顺序记录，零轮模式保留位置', () => {
  const s = new PracticeSession();
  s.start(config({ breathId: 'square' }), 0);
  s.beginBreathRun(1, 'square');
  s.beginBreathRun(2, 'coherent');
  s.updateBreath(2, 2);
  s.beginBreathRun(3, 'square');
  s.updateBreath(3, 3);
  const summary = s.finish(10000);
  assert.deepEqual(Object.keys(summary.breathRounds), ['square', 'coherent']);
  assert.equal(summary.totalRounds, 5);

  const s2 = new PracticeSession();
  s2.start(config({ breathId: 'square' }), 0);
  s2.beginBreathRun(1, 'square');
  s2.beginBreathRun(2, 'coherent');
  s2.updateBreath(2, 1);
  const sum2 = s2.finish(5000);
  assert.deepEqual(sum2.breathRounds, { square: 0, coherent: 1 });
  assert.equal(sum2.totalRounds, 1);
});

test('无呼吸引导时 summary 轮次为 0 且 breathRounds 为空', () => {
  const s = new PracticeSession();
  s.start(config({ breathId: null }), 0);
  const summary = s.finish(5000);
  assert.equal(summary.totalRounds, 0);
  assert.deepEqual(summary.breathRounds, {});
  assert.equal(summary.config.breathId, null);
});
