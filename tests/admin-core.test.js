import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS, defaultRound, newItemId, openPatch, slotAt, nextSlots, shuffle, drawSlots,
  groupProgress, judgeProgress, publicPrelimDoc, publicFinalDoc, genPassword,
} from '../js/admin-core.js';
import { rankRound, cupLabel } from '../js/scoring.js';

const seeded = (s = 7) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const labels = (slots) => slots.map((c) => cupLabel(c));

test('預設輪次：初賽 6 項、每組 3 人、晉級 5；決賽 7 項（台風）、不分組', () => {
  const p = defaultRound('prelim');
  const f = defaultRound('final');
  assert.deepEqual(p.items.map((it) => it.name), ['香氣', 'Body', '酸值', '甜感', '風味', '尾韻']);
  assert.equal(p.groupSize, 3);
  assert.equal(p.advanceCount, 5);
  assert.equal(p.trimCount, 2);
  assert.equal(f.items.at(-1).name, '台風');
  assert.equal(f.groupSize, 0);
  assert.equal(f.advanceCount, undefined);
  p.items[0].name = '改掉';
  assert.equal(defaultRound('prelim').items[0].name, '香氣', '每次拿到的是新的一份');
});

test('新項目 id 不重複', () => {
  assert.equal(newItemId(defaultRound('prelim').items), 'i1');
  assert.equal(newItemId([{ id: 'i1' }, { id: 'i2' }]), 'i3');
});

test('開放評分：寫入 itemIds、允許分數、評語上限；設定不合法就丟錯', () => {
  const patch = openPatch(defaultRound('final'), DEFAULT_SETTINGS);
  assert.equal(patch.status, 'open');
  assert.equal(patch.itemIds.length, 7);
  assert.equal(patch.allowedScores.length, 21);
  assert.equal(patch.commentMaxLength, 200);
  assert.throws(() => openPatch({ ...defaultRound('prelim'), items: [] }, DEFAULT_SETTINGS), /沒有評分項目/);
});

test('杯號：分組 1-1、1-2、1-3、2-1…；不分組 1、2、3…', () => {
  assert.deepEqual(labels([0, 1, 2, 3, 6].map((i) => slotAt(i, 3))), ['1-1', '1-2', '1-3', '2-1', '3-1']);
  assert.deepEqual([0, 1, 4].map((i) => slotAt(i, 0).no), [1, 2, 5]);
});

test('新增選手接在最後一組後面，最後一組沒滿先補', () => {
  assert.deepEqual(labels(nextSlots([], 'prelim', 3, 4)), ['1-1', '1-2', '1-3', '2-1']);
  const es = [
    { cups: { prelim: { group: 1, no: 1 } } }, { cups: { prelim: { group: 1, no: 2 } } }, { cups: { prelim: { group: 1, no: 3 } } },
    { cups: { prelim: { group: 2, no: 1 } } }, { cups: { final: { group: 1, no: 1 } } },
  ];
  assert.deepEqual(labels(nextSlots(es, 'prelim', 3, 3)), ['2-2', '2-3', '3-1']);
  assert.deepEqual(nextSlots(es, 'final', 0, 2).map((c) => c.no), [2, 3]);
});

test('抽籤：每個人都有位置、位置不重複、不改傳進來的陣列', () => {
  const ids = Array.from({ length: 20 }, (_, i) => `e${i}`);
  const copy = [...ids];
  const slots = drawSlots(ids, 3, seeded());
  assert.deepEqual(ids, copy);
  assert.equal(slots.size, 20);
  const ls = labels([...slots.values()]);
  assert.equal(new Set(ls).size, 20);
  assert.ok(ls.includes('7-2') && !ls.includes('7-3'), '20 人 → 6 組 3 人＋第 7 組 2 人');
  assert.notDeepEqual([...slots.keys()], ids, '真的有洗牌');
  assert.deepEqual(shuffle([], seeded()), []);
});

test('各組進度、評審進度（含還沒評的杯號）', () => {
  const es = [
    { id: 'a', status: 'active', cups: { prelim: { group: 1, no: 1 } } },
    { id: 'b', status: 'active', cups: { prelim: { group: 1, no: 2 } } },
    { id: 'c', status: 'withdrawn', cups: { prelim: { group: 1, no: 3 } } },
    { id: 'd', status: 'active', cups: { prelim: { group: 2, no: 1 } } },
  ];
  const judges = [{ id: 'j1', displayName: '一號', active: true }, { id: 'j2', displayName: '二號', active: true }, { id: 'j3', displayName: '停用', active: false }];
  const docs = [
    { entrantId: 'a', judgeId: 'j1' }, { entrantId: 'b', judgeId: 'j1' }, { entrantId: 'a', judgeId: 'j2' },
    { entrantId: 'd', judgeId: 'j1' }, { entrantId: 'a', judgeId: 'j3' },
  ];
  assert.deepEqual(groupProgress(es, 'prelim', docs, ['j1', 'j2']).map((g) => [g.group, g.size, g.done, g.need]), [[1, 3, 3, 4], [2, 1, 1, 2]]);
  const jp = judgeProgress(judges, es, 'prelim', docs, 2);
  assert.deepEqual(jp.map((j) => [j.name, j.count, j.total, j.missing]), [['二號', 1, 3, ['1-2']], ['一號', 3, 3, []]]);
  assert.deepEqual(judgeProgress(judges, es, 'prelim', docs, null)[0].missing, [], '沒設目前組別就不催');
  const shuffled = [es[3], es[1], es[0], { id: 'e', status: 'active', cups: { prelim: { group: 1, no: 3 } } }];
  assert.deepEqual(judgeProgress(judges, shuffled, 'prelim', [], 2)[0].missing, ['1-1', '1-2', '1-3'], '還沒評的照杯號排，不管資料庫順序');
});

test('觀眾頁資料：初賽只有名字（照名字排）；決賽有名次、成績、各項平均', () => {
  const pre = publicPrelimDoc('大賽', ['陳', '王', '林']);
  assert.deepEqual(Object.keys(pre).sort(), ['advancers', 'contestName', 'roundName']);
  assert.deepEqual(pre.advancers, [...pre.advancers].sort((a, b) => a.localeCompare(b, 'zh-Hant')));
  const round = { ...defaultRound('final'), scoreMax: 10 };
  const s = (v) => Object.fromEntries(round.items.map((it) => [it.id, v]));
  const rows = rankRound({
    roundId: 'final', round,
    entrants: [{ id: 'x', name: '甲', status: 'active', cups: { final: { group: 1, no: 1 } } }, { id: 'y', name: '乙', status: 'active', cups: { final: { group: 1, no: 2 } } }],
    scoreDocs: [{ entrantId: 'x', judgeId: 'j1', scores: s(8) }, { entrantId: 'x', judgeId: 'j2', scores: s(9) }],
  });
  const fin = publicFinalDoc('大賽', round, rows);
  assert.equal(fin.rows.length, 1, '沒人評的不公布');
  assert.deepEqual(fin.rows[0], { rank: 1, name: '甲', score: 59.5, itemAvgs: Object.fromEntries(round.items.map((it) => [it.id, 8.5])) });
  assert.equal(fin.items.length, 7);
});

test('隨機密碼：8 個字、沒有容易看錯的字', () => {
  const pw = genPassword(seeded(3));
  assert.equal(pw.length, 8);
  assert.doesNotMatch(pw, /[0o1li]/);
});
