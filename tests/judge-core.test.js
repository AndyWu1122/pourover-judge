import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickRound, listGroups, missingItems, partialTotal, isDirty, stepValue, buildPayload, rowStatus, submitError } from '../js/judge-core.js';
import { defaultRound, openPatch, DEFAULT_SETTINGS } from '../js/admin-core.js';

const round = { ...defaultRound('prelim'), ...openPatch(defaultRound('prelim'), DEFAULT_SETTINGS) };
const all = (v) => Object.fromEntries(round.items.map((it) => [it.id, v]));

test('看哪一輪：開放中的優先；都沒開放看最後鎖定的；都沒開始 null', () => {
  assert.equal(pickRound({ prelim: { order: 1, status: 'setup' }, final: { order: 2, status: 'setup' } }), null);
  assert.equal(pickRound({ prelim: { order: 1, status: 'open' }, final: { order: 2, status: 'setup' } }), 'prelim');
  assert.equal(pickRound({ prelim: { order: 1, status: 'locked' }, final: { order: 2, status: 'setup' } }), 'prelim');
  assert.equal(pickRound({ prelim: { order: 1, status: 'locked' }, final: { order: 2, status: 'open' } }), 'final');
  assert.equal(pickRound({ prelim: { order: 1, status: 'locked' }, final: { order: 2, status: 'locked' } }), 'final');
  assert.equal(pickRound({}), null);
});

test('選手分組：組別順序固定、只標出目前這組，組內照號碼', () => {
  const es = [[2, 2], [1, 1], [2, 1], [3, 1], [1, 2]].map(([g, no], i) => ({ id: `e${i}`, cups: { prelim: { group: g, no } } }));
  es.push({ id: 'x', cups: { final: { group: 1, no: 1 } } });
  const gs = listGroups(es, 'prelim', 2);
  assert.deepEqual(gs.map((g) => [g.group, g.current, g.entrants.map((e) => e.cups.prelim.no)]), [[1, false, [1, 2]], [2, true, [1, 2]], [3, false, [1]]]);
  assert.deepEqual(listGroups(es, 'prelim', null).map((g) => g.group), [1, 2, 3]);
});

test('還沒填幾項、已填部分的總分', () => {
  assert.equal(missingItems(round, {}).length, 6);
  assert.equal(missingItems(round, { aroma: 8, body: 0 }).length, 4, '0 分也算填了');
  assert.equal(partialTotal(round, { aroma: 8, body: 7.5 }), 15.5);
});

test('有沒有修改還沒送出', () => {
  const doc = { scores: all(8), comment: '好' };
  assert.equal(isDirty(round, doc, null), false);
  assert.equal(isDirty(round, doc, { values: all(8), comment: '好' }), false);
  assert.equal(isDirty(round, doc, { values: { ...all(8), aroma: 8.5 }, comment: '好' }), true);
  assert.equal(isDirty(round, doc, { values: all(8), comment: '好喝' }), true);
  assert.equal(isDirty(round, null, { values: {}, comment: '' }), false, '什麼都沒填不算');
  assert.equal(isDirty(round, null, { values: { aroma: 7 }, comment: '' }), true);
});

test('− ＋：第一次從 7 開始、不超出 0～10', () => {
  assert.equal(stepValue(round, undefined, 0.5), 7);
  assert.equal(stepValue(round, undefined, -0.5), 7);
  assert.equal(stepValue(round, 9.5, 0.5), 10);
  assert.equal(stepValue(round, 10, 0.5), 10);
  assert.equal(stepValue(round, 0, -0.5), 0);
});

test('送出內容：沒填完、不合法、評語太長都擋', () => {
  assert.deepEqual(buildPayload(round, all(8), '好'), { scores: all(8), comment: '好' });
  assert.throws(() => buildPayload(round, { aroma: 8 }, ''), /還有 5 項沒填：Body/);
  assert.throws(() => buildPayload(round, { ...all(8), aroma: 7.3 }, ''), /香氣/);
  assert.throws(() => buildPayload(round, all(8), '咖'.repeat(201)), /200/);
  assert.deepEqual(Object.keys(buildPayload(round, { ...all(8), extra: 1 }, '').scores).length, 6, '多的不送');
});

test('列表狀態文字', () => {
  assert.deepEqual(rowStatus({}), ['', '未評']);
  assert.deepEqual(rowStatus({ docData: {}, total: '48.0' }), ['ok', '✓ 48.0']);
  assert.deepEqual(rowStatus({ docData: {}, pending: true }), ['p', '等待網路']);
  assert.deepEqual(rowStatus({ docData: {}, dirty: true }), ['d', '有修改未送出']);
  assert.deepEqual(rowStatus({ dirty: true }), ['d', '未送出']);
  assert.deepEqual(rowStatus({ docData: {}, error: 'x' }), ['err', '送出失敗']);
  assert.match(submitError({ code: 'permission-denied' }), /鎖定/);
});
