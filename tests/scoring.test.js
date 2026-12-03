import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedScores, checkRound, scoreProblem, weightedTotal, maxTotal, trimEach,
  entrantResult, assignRanks, rankRound, proposeAdvancers, formatCents, cupLabel,
} from '../js/scoring.js';
const cup = (group, no) => ({ group, no });

const PRELIM_ITEMS = [
  { id: 'aroma', name: '香氣', weight: 1 },
  { id: 'body', name: 'Body', weight: 1 },
  { id: 'acidity', name: '酸值', weight: 1 },
  { id: 'sweetness', name: '甜感', weight: 1 },
  { id: 'flavor', name: '風味', weight: 1 },
  { id: 'aftertaste', name: '尾韻', weight: 1 },
];
const FINAL_ITEMS = [...PRELIM_ITEMS, { id: 'presence', name: '台風', weight: 1 }];
const prelim = (extra = {}) => ({ items: PRELIM_ITEMS, scoreMin: 0, scoreMax: 10, scoreStep: 0.5, trimCount: 2, ...extra });

// 把加權總分拆成各項分數（每項最多 10），方便用「總分」寫測試
function split(total, items = PRELIM_ITEMS) {
  let rem = total;
  const s = {};
  for (const it of items) { s[it.id] = Math.min(10, rem); rem -= s[it.id]; }
  assert.equal(rem, 0, `總分 ${total} 拆不完`);
  return s;
}
const docs = (totals, entrantId = 'e1') => totals.map((t, i) => ({ entrantId, judgeId: `judge${String(i + 1).padStart(2, '0')}`, scores: split(t) }));

test('允許的分數：0～10、0.5 一格，共 21 個', () => {
  const a = allowedScores();
  assert.equal(a.length, 21);
  assert.deepEqual([a[0], a[1], a[20]], [0, 0.5, 10]);
});

test('每邊實際去掉幾個：至少留 3 個', () => {
  const cases = [[15, 2, 2], [7, 2, 2], [6, 2, 1], [5, 2, 1], [4, 2, 0], [3, 2, 0], [2, 2, 0], [0, 2, 0], [15, 0, 0], [15, 1, 1], [15, 3, 3]];
  for (const [n, k, want] of cases) assert.equal(trimEach(n, k), want, `n=${n} k=${k}`);
});

test('CONTEXT 的範例：7 位評審、各去 2 個 → 53.67', () => {
  const r = entrantResult(docs([60, 58, 55, 54, 52, 50, 41]), prelim());
  assert.equal(r.trimEach, 2);
  assert.equal(r.scoreCents, 5367);
  assert.equal(formatCents(r.scoreCents), '53.67');
  assert.deepEqual(r.kept.map((j) => r.totals[j]).sort(), [52, 54, 55]);
  assert.equal(r.dropped.length, 4);
});

test('15 位評審各去 2 個 → 留 11 個平均', () => {
  const totals = [30, 59, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 31, 58];
  const r = entrantResult(docs(totals), prelim());
  assert.equal(r.n, 15);
  assert.equal(r.kept.length, 11);
  assert.equal(r.scoreCents, 5000); // 30、31、58、59 被去掉
});

test('去頭尾數由輪次設定決定，不是寫死', () => {
  const t = [60, 58, 55, 54, 52, 50, 41];
  assert.equal(entrantResult(docs(t), prelim({ trimCount: 0 })).scoreCents, roundTo(370 / 7)); // 52.857… → 52.86
  assert.equal(entrantResult(docs(t), prelim({ trimCount: 1 })).scoreCents, 5380); // (58+55+54+52+50)/5 = 53.8
  assert.equal(entrantResult(docs(t), prelim({ trimCount: 2 })).scoreCents, 5367);
});
function roundTo(x) { return Math.round(x * 100); }

test('評審不夠時少去：6 位 → 各去 1 個', () => {
  const r = entrantResult(docs([40, 50, 50, 50, 50, 60]), prelim());
  assert.equal(r.trimEach, 1);
  assert.equal(r.scoreCents, 5000);
});

test('同分時去掉哪一筆照 judgeId 排（成績不變）', () => {
  const r = entrantResult(docs([50, 50, 50, 50, 50, 50, 50]), prelim());
  assert.deepEqual(r.dropped, ['judge01', 'judge02', 'judge06', 'judge07']);
  assert.equal(r.scoreCents, 5000);
});

test('各項平均＝留下的評審在該項的平均，四捨五入（.5 進位）', () => {
  const round = prelim({ trimCount: 0 });
  const mk = (aroma, judgeId) => ({ entrantId: 'e1', judgeId, scores: { ...split(0), aroma } });
  // 香氣 7、7.5、8、8 → 30.5 / 4 = 7.625 → 7.63
  const r = entrantResult([mk(7, 'a'), mk(7.5, 'b'), mk(8, 'c'), mk(8, 'd')], round);
  assert.equal(r.itemCents.aroma, 763);
  assert.equal(r.itemCents.body, 0);
});

test('權重：決賽多台風共 7 項，台風權重 2 時加權總分和滿分都跟著變', () => {
  const items = FINAL_ITEMS.map((it) => (it.id === 'presence' ? { ...it, weight: 2 } : it));
  const scores = { aroma: 8, body: 7.5, acidity: 8.5, sweetness: 7, flavor: 8, aftertaste: 7.5, presence: 9 };
  assert.equal(weightedTotal(scores, items), 46.5 + 18);
  assert.equal(maxTotal({ items, scoreMax: 10 }), 80);
  assert.equal(maxTotal(prelim()), 60);
  assert.equal(weightedTotal(scores, FINAL_ITEMS.map((it) => ({ ...it, weight: 1.5 }))), 55.5 * 1.5);
});

test('不合法的分數不算進去，並回報原因', () => {
  const round = prelim({ trimCount: 0 });
  const good = docs([50, 52, 54]);
  const bad = [
    { judgeId: 'x1', scores: { ...split(50), aroma: 10.5 } },
    { judgeId: 'x2', scores: { ...split(50), aroma: 7.3 } },
    { judgeId: 'x3', scores: (({ aftertaste, ...s }) => s)(split(50)) },
    { judgeId: 'x4', scores: { ...split(50), presence: 8 } },
    { judgeId: 'x5' },
  ];
  const r = entrantResult([...good, ...bad], round);
  assert.equal(r.n, 3);
  assert.equal(r.scoreCents, 5200);
  assert.deepEqual(r.invalid.map((x) => x.judgeId), ['x1', 'x2', 'x3', 'x4', 'x5']);
  assert.match(r.invalid[0].problem, /香氣 10\.5/);
  assert.match(r.invalid[2].problem, /缺少項目：尾韻/);
  assert.match(r.invalid[3].problem, /多出項目：presence/);
  assert.equal(scoreProblem(good[0], round), null);
});

test('沒人評 → 沒有成績', () => {
  const r = entrantResult([], prelim());
  assert.equal(r.scoreCents, null);
  assert.equal(r.n, 0);
});

test('名次：一樣就並列，下一名跳號（1、2、2、4）', () => {
  const rows = [
    { entrantId: 'a', cup: cup(1, 1), status: 'active', scoreCents: 5300 },
    { entrantId: 'b', cup: cup(1, 2), status: 'active', scoreCents: 5500 },
    { entrantId: 'd', cup: cup(2, 1), status: 'active', scoreCents: 5367 },
    { entrantId: 'c', cup: cup(1, 3), status: 'active', scoreCents: 5367 },
  ];
  const out = assignRanks(rows);
  // 並列的照杯號排：1-3 在 2-1 前面
  assert.deepEqual(out.map((r) => [r.entrantId, r.rank, r.tied]), [['b', 1, false], ['c', 2, true], ['d', 2, true], ['a', 4, false]]);
  assert.equal(rows[0].rank, undefined, '不改傳進來的陣列');
});

test('2 位小數一樣就算平手：161/3 和 483/9 都是 53.67', () => {
  const round = prelim({ trimCount: 0 });
  const r1 = entrantResult(docs([55, 54, 52]), round); // 161 / 3
  const r2 = entrantResult(docs([54, 54, 54, 54, 53, 53, 54, 54, 53]), round); // 483 / 9
  assert.equal(r1.scoreCents, r2.scoreCents);
});

test('一整輪：各組一起排名；只算有參加這輪的、棄權和沒人評的不排名、照杯號排在最後', () => {
  const entrants = [
    { id: 'e1', name: '甲', status: 'active', cups: { prelim: cup(1, 3) } },
    { id: 'e2', name: '乙', status: 'active', cups: { prelim: cup(2, 1) } },
    { id: 'e3', name: '丙', status: 'withdrawn', cups: { prelim: cup(2, 2) } },
    { id: 'e4', name: '丁', status: 'active', cups: { prelim: cup(1, 2) } },
    { id: 'e5', name: '戊', status: 'active', cups: { final: cup(1, 1) } },
  ];
  const scoreDocs = [...docs([50, 50, 50], 'e1'), ...docs([55, 55, 55], 'e2'), ...docs([59, 59, 59], 'e3'), ...docs([60, 60, 60], 'e5')];
  const rows = rankRound({ roundId: 'prelim', round: prelim(), entrants, scoreDocs });
  assert.deepEqual(rows.map((r) => [r.name, r.rank]), [['乙', 1], ['甲', 2], ['丁', null], ['丙', null]]);
  assert.equal(rows.find((r) => r.name === '丙').scoreCents, 5900, '棄權的成績還看得到，只是不排名');
});

test('晉級：前 N 名，第 N 名並列的全部晉級', () => {
  const mk = (c, i) => ({ entrantId: `e${i + 1}`, cup: cup(Math.floor(i / 3) + 1, (i % 3) + 1), status: 'active', scoreCents: c });
  const rows = assignRanks([6000, 5900, 5800, 5700, 5600, 5500, 5500, 5400].map(mk));
  assert.deepEqual(proposeAdvancers(rows, 6), ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7']);
  assert.deepEqual(proposeAdvancers(rows, 5), ['e1', 'e2', 'e3', 'e4', 'e5']);
  const tieAt5 = assignRanks([6000, 5900, 5800, 5700, 5600, 5600, 5000].map(mk));
  assert.deepEqual(proposeAdvancers(tieAt5, 5), ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'], '預設晉級 5 人，第 5 名兩位並列 → 6 人');
  const tieAt4 = assignRanks([60, 59, 58, 57, 57, 50].map(mk));
  assert.deepEqual(proposeAdvancers(tieAt4, 5), ['e1', 'e2', 'e3', 'e4', 'e5'], '1,2,3,4,4 → 第 6 名不晉級');
});

test('輪次設定檢查', () => {
  assert.doesNotThrow(() => checkRound(prelim()));
  assert.throws(() => checkRound(prelim({ items: [] })), /沒有評分項目/);
  assert.throws(() => checkRound(prelim({ items: [{ id: 'a', name: '香氣', weight: 0.3 }] })), /權重/);
  assert.throws(() => checkRound(prelim({ items: [{ id: 'a', name: '香氣', weight: 1 }, { id: 'a', name: '風味', weight: 1 }] })), /重複/);
  assert.throws(() => checkRound(prelim({ trimCount: -1 })), /去頭尾/);
  assert.throws(() => checkRound(prelim({ scoreStep: 0.25 })), /分數範圍/);
});

test('顯示格式', () => {
  assert.equal(formatCents(5367), '53.67');
  assert.equal(formatCents(5000), '50.00');
  assert.equal(formatCents(5), '0.05');
  assert.equal(formatCents(null), '—');
  assert.equal(cupLabel(cup(4, 2)), '4-2');
  assert.equal(cupLabel(cup(1, 3), false), '3');
  assert.equal(cupLabel(undefined), '—');
});
