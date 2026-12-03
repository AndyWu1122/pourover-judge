import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, toCsv, rankingTable, rawTable } from '../js/csv.js';
import { rankRound } from '../js/scoring.js';
import { defaultRound } from '../js/admin-core.js';

test('格子：逗號、引號、換行要包引號；公式開頭要加 \'', () => {
  assert.equal(csvCell('普通'), '普通');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('他說"好喝"'), '"他說""好喝"""');
  assert.equal(csvCell('第一行\n第二行'), '"第一行\n第二行"');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('+886'), "'+886");
  assert.equal(csvCell(8.5), '8.5');
  assert.equal(csvCell(null), '');
});

test('整份 CSV 開頭有 BOM、用 \\r\\n 換行', () => {
  const s = toCsv([['a', 'b'], ['中文', 1]]);
  assert.ok(s.startsWith('﻿'));
  assert.equal(s, '﻿a,b\r\n中文,1\r\n');
});

const round = { ...defaultRound('prelim'), trimCount: 0 };
const s = (v) => Object.fromEntries(round.items.map((it) => [it.id, v]));
const entrants = [
  { id: 'x', name: '甲', status: 'active', cups: { prelim: { group: 1, no: 1 } } },
  { id: 'y', name: '乙', status: 'withdrawn', cups: { prelim: { group: 1, no: 2 } } },
];
const scoreDocs = [
  { entrantId: 'x', judgeId: 'j2', scores: s(9), comment: '=好喝' },
  { entrantId: 'x', judgeId: 'j1', scores: s(8), comment: '酸,很亮' },
  { entrantId: 'x', judgeId: 'j3', scores: { ...s(8), aroma: 11 }, comment: '' },
];
const rows = rankRound({ roundId: 'prelim', round, entrants, scoreDocs });

test('排名表：名次、杯號、成績、各項平均、晉級、備註', () => {
  const t = rankingTable(rows, round, { advancedIds: new Set(['x']) });
  assert.deepEqual(t[0].slice(0, 5), ['名次', '杯號', '選手', '成績', '香氣（平均）']);
  assert.deepEqual(t[1].slice(0, 5), [1, '1-1', '甲', '51.00', '8.50']);
  assert.equal(t[1].at(-2), '晉級');
  assert.match(t[1].at(-1), /不合法分數 1 筆/);
  assert.equal(t[2][0], '');
  assert.equal(t[2].at(-1), '棄權');
});

test('原始分數表：每位評審一列、標出計入或不合法、評語原樣', () => {
  const names = { j1: '一號', j2: '二號', j3: '三號' };
  const t = rawTable(rows, scoreDocs, round, { judgeName: (id) => names[id], time: () => '2026-12-23 10:00:00' });
  assert.deepEqual(t[0].slice(0, 4), ['杯號', '選手', '評審', '香氣']);
  assert.equal(t.length, 4);
  assert.deepEqual(t.slice(1).map((r) => [r[2], r.at(-3)]), [['一號', '計入'], ['二號', '計入'], ['三號', '不合法：分數不合法：香氣 11']]);
  assert.equal(t[1].at(-2), '酸,很亮');
  assert.equal(t[1][9], 48);
  const csv = toCsv(t);
  assert.ok(csv.includes('"酸,很亮"'));
  assert.ok(csv.includes("'=好喝"));
});
