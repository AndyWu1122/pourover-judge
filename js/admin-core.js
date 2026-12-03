// 管理頁用的純函式（不 import Firebase，node 測試得到）
import { allowedScores, checkRound, cupLabel } from './scoring.js';

export const ROUND_IDS = ['prelim', 'final'];

export const DEFAULT_SETTINGS = Object.freeze({
  contestName: '成大咖啡社初階班手沖大賽',
  scoreMin: 0,
  scoreMax: 10,
  scoreStep: 0.5,
  commentMaxLength: 200,
});

const item = (id, name) => Object.freeze({ id, name, weight: 1 });
export const DEFAULT_ITEMS = Object.freeze([
  item('aroma', '香氣'), item('body', 'Body'), item('acidity', '酸值'),
  item('sweetness', '甜感'), item('flavor', '風味'), item('aftertaste', '尾韻'),
]);
export const PRESENCE_ITEM = item('presence', '台風');

/** 第一次使用時的輪次設定：初賽 6 項、每組 3 人、晉級 5 人；決賽多台風、不分組 */
export function defaultRound(roundId) {
  const prelim = roundId === 'prelim';
  return {
    name: prelim ? '初賽' : '決賽',
    order: prelim ? 1 : 2,
    status: 'setup',
    items: (prelim ? DEFAULT_ITEMS : [...DEFAULT_ITEMS, PRESENCE_ITEM]).map((it) => ({ ...it })),
    trimCount: 2,
    groupSize: prelim ? 3 : 0, // 0 = 不分組
    currentGroup: null,
    published: false,
    ...(prelim ? { advanceCount: 5 } : {}),
  };
}

/** 新項目的 id（建了就不改，分數用 id 存） */
export function newItemId(items) {
  let n = 1;
  while (items.some((it) => it.id === `i${n}`)) n++;
  return `i${n}`;
}

/** 第一次開放評分時寫進輪次的東西：鎖住的項目清單、允許的分數、評語上限（給安全規則檢查） */
export function openPatch(round, settings) {
  const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
  const r = { ...round, scoreMin: s.scoreMin, scoreMax: s.scoreMax, scoreStep: s.scoreStep };
  checkRound(r);
  return {
    status: 'open',
    itemIds: r.items.map((it) => it.id),
    allowedScores: allowedScores(r),
    scoreMin: s.scoreMin,
    scoreMax: s.scoreMax,
    scoreStep: s.scoreStep,
    commentMaxLength: s.commentMaxLength,
  };
}

/** 第 i 個位置（從 0 算）→ 杯號；groupSize 0 = 不分組 */
export const slotAt = (i, groupSize) =>
  groupSize ? { group: Math.floor(i / groupSize) + 1, no: (i % groupSize) + 1 } : { group: 1, no: i + 1 };

/** 新增 count 個人時的杯號：接在最後一組後面（最後一組還有空位就先補滿） */
export function nextSlots(entrants, roundId, groupSize, count) {
  const taken = entrants.filter((e) => e.cups?.[roundId]).map((e) => e.cups[roundId]);
  let group = taken.length ? Math.max(...taken.map((c) => c.group ?? 1)) : 1;
  const inLast = taken.filter((c) => (c.group ?? 1) === group);
  let no = inLast.length ? Math.max(...inLast.map((c) => c.no)) : 0;
  let size = inLast.length;
  const out = [];
  for (let i = 0; i < count; i++) {
    if (groupSize && size >= groupSize) { group++; no = 0; size = 0; }
    no++; size++;
    out.push({ group, no });
  }
  return out;
}

/** 洗牌（不改傳進來的陣列） */
export function shuffle(list, rng = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 抽籤：Map(選手 id → 杯號) */
export const drawSlots = (ids, groupSize, rng = Math.random) =>
  new Map(shuffle(ids, rng).map((id, i) => [id, slotAt(i, groupSize)]));

const inRound = (entrants, roundId) => entrants.filter((e) => e.cups?.[roundId]);

/** 各組進度：need = 這組參賽人數 × 啟用的評審數，done = 已收到的分數份數 */
export function groupProgress(entrants, roundId, scoreDocs, activeJudgeIds) {
  const judges = new Set(activeJudgeIds);
  const groups = new Map();
  for (const e of inRound(entrants, roundId)) {
    const g = e.cups[roundId].group ?? 1;
    if (!groups.has(g)) groups.set(g, { group: g, size: 0, need: 0, done: 0 });
    const x = groups.get(g);
    x.size++;
    if (e.status !== 'active') continue;
    x.need += judges.size;
    x.done += scoreDocs.filter((d) => d.entrantId === e.id && judges.has(d.judgeId)).length;
  }
  return [...groups.values()].sort((a, b) => a.group - b.group);
}

/**
 * 每位（啟用的）評審評了幾杯；missing = 目前組別之前、還沒評的杯號（催人用）
 * 評最少的排前面
 */
export function judgeProgress(judges, entrants, roundId, scoreDocs, currentGroup, grouped = true) {
  const cups = inRound(entrants, roundId).filter((e) => e.status === 'active');
  const ids = new Set(cups.map((e) => e.id));
  const before = (currentGroup ? cups.filter((e) => (e.cups[roundId].group ?? 1) < currentGroup) : [])
    .sort((a, b) => (a.cups[roundId].group ?? 1) - (b.cups[roundId].group ?? 1) || a.cups[roundId].no - b.cups[roundId].no);
  return judges
    .filter((j) => j.active)
    .map((j) => {
      const done = new Set(scoreDocs.filter((d) => d.judgeId === j.id && ids.has(d.entrantId)).map((d) => d.entrantId));
      return {
        id: j.id,
        name: j.displayName ?? j.id,
        count: done.size,
        total: ids.size,
        missing: before.filter((e) => !done.has(e.id)).map((e) => cupLabel(e.cups[roundId], grouped)),
      };
    })
    .sort((a, b) => a.count - b.count || String(a.name).localeCompare(String(b.name), 'zh-Hant'));
}

/** 觀眾頁的初賽資料：只有晉級名單（照名字排，不透露名次） */
export const publicPrelimDoc = (contestName, names) => ({
  contestName,
  roundName: '初賽',
  advancers: [...names].sort((a, b) => a.localeCompare(b, 'zh-Hant')),
});

/** 觀眾頁的決賽資料：名次、名字、成績、各項平均（不含杯號、評審、評語） */
export const publicFinalDoc = (contestName, round, rows) => ({
  contestName,
  roundName: round.name,
  items: round.items.map(({ id, name, weight }) => ({ id, name, weight })),
  scoreMax: round.scoreMax ?? 10,
  rows: rows
    .filter((r) => r.rank != null)
    .map((r) => ({
      rank: r.rank,
      name: r.name,
      score: r.scoreCents / 100,
      itemAvgs: Object.fromEntries(Object.entries(r.itemCents).map(([k, v]) => [k, v / 100])),
    })),
});

/** 隨機密碼（拿掉容易看錯的 0 o 1 l i） */
export function genPassword(rng = Math.random, length = 8) {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length }, () => chars[Math.floor(rng() * chars.length)]).join('');
}
