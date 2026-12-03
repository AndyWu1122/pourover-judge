// 計分：純函式，不 import Firebase（瀏覽器和 node 測試共用）。
// 規則見 CONTEXT.md「計分」：
//   每位評審的加權總分 → 最高、最低各去掉 k 個（至少留 3 個）→ 平均 → 四捨五入到 2 位小數 → 一樣就並列同名次
// 為了避免浮點誤差（例如 1.005 × 100 = 100.49999…），分數和權重都 ×2 變成整數來算，
// 所以兩者都必須是 0.5 的倍數。成績用「分」（×100 的整數，scoreCents）存，顯示時才轉回小數。

const isHalf = (x) => typeof x === 'number' && Number.isFinite(x) && Number.isInteger(x * 2);

// 整數 num ÷ den，四捨五入到整數（num ≥ 0、den > 0）
const roundDiv = (num, den) => Math.floor((2 * num + den) / (2 * den));

/** 允許的分數值，例如 [0, 0.5, 1, …, 10] */
export function allowedScores({ scoreMin = 0, scoreMax = 10, scoreStep = 0.5 } = {}) {
  const n = Math.round((scoreMax - scoreMin) / scoreStep);
  return Array.from({ length: n + 1 }, (_, i) => scoreMin + i * scoreStep);
}

/** 檢查輪次設定，不合法就丟錯（管理頁存檔前、算分前都會呼叫） */
export function checkRound(round) {
  const { items, scoreMin = 0, scoreMax = 10, scoreStep = 0.5, trimCount = 0 } = round ?? {};
  if (!Array.isArray(items) || items.length === 0) throw new Error('這輪沒有評分項目');
  const ids = new Set();
  for (const it of items) {
    if (!it.id || ids.has(it.id)) throw new Error(`評分項目的 id 空白或重複：${it.id}`);
    ids.add(it.id);
    if (!isHalf(it.weight) || it.weight <= 0 || it.weight > 5) {
      throw new Error(`「${it.name}」的權重要是 0.5～5、0.5 的倍數`);
    }
  }
  if (![scoreMin, scoreMax, scoreStep].every(isHalf) || scoreMin < 0 || scoreStep <= 0 || scoreMin >= scoreMax) {
    throw new Error('分數範圍要是 0 以上、0.5 的倍數');
  }
  if (!Number.isInteger(trimCount) || trimCount < 0) throw new Error('去頭尾數要是 0 以上的整數');
}

/** 一份分數有什麼問題（沒問題回傳 null）。安全規則已經擋過，這裡再檢查一次 */
export function scoreProblem(doc, round) {
  const s = doc?.scores;
  if (!s || typeof s !== 'object') return '沒有分數';
  const name = Object.fromEntries(round.items.map((it) => [it.id, it.name]));
  const missing = round.items.filter((it) => !(it.id in s)).map((it) => it.name);
  if (missing.length) return `缺少項目：${missing.join('、')}`;
  const extra = Object.keys(s).filter((k) => !(k in name));
  if (extra.length) return `多出項目：${extra.join('、')}`;
  const allowed = allowedScores(round);
  const bad = round.items.filter((it) => !allowed.includes(s[it.id]));
  if (bad.length) return `分數不合法：${bad.map((it) => `${name[it.id]} ${s[it.id]}`).join('、')}`;
  return null;
}

// 加權總分 ×4（整數）
const total4 = (scores, items) =>
  items.reduce((a, it) => a + Math.round(scores[it.id] * 2) * Math.round(it.weight * 2), 0);

/** 加權總分，例如 52.5 */
export const weightedTotal = (scores, items) => total4(scores, items) / 4;

/** 這輪的總分滿分（權重都 1、6 項 → 60） */
export const maxTotal = (round) => round.items.reduce((a, it) => a + it.weight, 0) * (round.scoreMax ?? 10);

/** 實際每邊去掉幾個：最多 trimCount 個，但至少留 3 個分數 */
export const trimEach = (n, trimCount) => Math.max(0, Math.min(trimCount, Math.floor((n - 3) / 2)));

/**
 * 一位選手在一輪的成績
 * docs：這位選手在這輪的所有分數文件 { judgeId, scores }
 * 回傳 scoreCents（成績 ×100 的整數，沒人評 = null）、itemCents（各項平均 ×100）、
 * kept／dropped（留下／去掉的評審）、totals（每位評審的加權總分）、invalid（不合法、沒算進去的）
 */
export function entrantResult(docs, round) {
  const valid = [];
  const invalid = [];
  for (const d of docs) {
    const problem = scoreProblem(d, round);
    if (problem) invalid.push({ judgeId: d.judgeId, problem });
    else valid.push({ judgeId: d.judgeId, scores: d.scores, t4: total4(d.scores, round.items) });
  }
  // 由低到高；同分時用 judgeId 排，決定 CSV 上標「去掉」的是哪一筆（不影響成績）
  valid.sort((a, b) => a.t4 - b.t4 || (a.judgeId < b.judgeId ? -1 : a.judgeId > b.judgeId ? 1 : 0));
  const n = valid.length;
  const k = trimEach(n, round.trimCount ?? 0);
  const kept = valid.slice(k, n - k);
  const dropped = [...valid.slice(0, k), ...valid.slice(n - k)];
  const totals = Object.fromEntries(valid.map((d) => [d.judgeId, d.t4 / 4]));
  const base = { n, trimEach: k, kept: kept.map((d) => d.judgeId), dropped: dropped.map((d) => d.judgeId), totals, invalid };
  if (kept.length === 0) return { ...base, scoreCents: null, itemCents: null };
  const m = kept.length;
  const scoreCents = roundDiv(kept.reduce((a, d) => a + d.t4, 0) * 100, 4 * m);
  const itemCents = {};
  for (const it of round.items) {
    const sum2 = kept.reduce((a, d) => a + Math.round(d.scores[it.id] * 2), 0);
    itemCents[it.id] = roundDiv(sum2 * 100, 2 * m);
  }
  return { ...base, scoreCents, itemCents };
}

// 杯號 = { group, no }：初賽每組 3 人、組內 1～3 號；決賽不分組時 group 都是 1
const LAST = 1e9;
const cupKey = (cup) => [cup?.group ?? LAST, cup?.no ?? LAST];
const byCup = (a, b) => {
  const [ga, na] = cupKey(a.cup);
  const [gb, nb] = cupKey(b.cup);
  return ga - gb || na - nb || String(a.name).localeCompare(String(b.name), 'zh-Hant');
};

/** 杯號顯示：分組 → "4-2"，不分組 → "2"，沒排 → "—" */
export function cupLabel(cup, grouped = true) {
  if (!cup || cup.no == null) return '—';
  return grouped ? `${cup.group}-${cup.no}` : String(cup.no);
}
const rankable = (r) => r.scoreCents != null && r.status === 'active';

/**
 * 加上名次：成績一樣（2 位小數）就並列，下一名跳號（1、2、2、4）。
 * 棄權或沒人評的不排名（rank = null），排在最後。回傳新的陣列，不改傳進來的
 */
export function assignRanks(rows) {
  const ranked = rows.filter(rankable).map((r) => ({ ...r })).sort((a, b) => b.scoreCents - a.scoreCents || byCup(a, b));
  ranked.forEach((r, i) => {
    r.rank = i > 0 && ranked[i - 1].scoreCents === r.scoreCents ? ranked[i - 1].rank : i + 1;
  });
  for (const r of ranked) r.tied = ranked.some((o) => o !== r && o.scoreCents === r.scoreCents);
  const rest = rows.filter((r) => !rankable(r)).map((r) => ({ ...r, rank: null, tied: false })).sort(byCup);
  return [...ranked, ...rest];
}

/**
 * 一整輪的排行榜
 * entrants：[{ id, name, status, cups: { prelim: { group: 4, no: 2 }, … } }]（只算 cups 裡有這輪的選手）
 * 分組只影響出場和顯示順序；名次是整輪所有選手一起排
 * scoreDocs：這輪的分數文件 [{ entrantId, judgeId, scores }]
 */
export function rankRound({ roundId, round, entrants, scoreDocs }) {
  checkRound(round);
  const inRound = entrants.filter((e) => e.cups && roundId in e.cups);
  const docsOf = new Map(inRound.map((e) => [e.id, []]));
  for (const d of scoreDocs) docsOf.get(d.entrantId)?.push(d);
  const rows = inRound.map((e) => ({
    entrantId: e.id,
    name: e.name,
    cup: e.cups[roundId],
    status: e.status ?? 'active',
    ...entrantResult(docsOf.get(e.id), round),
  }));
  return assignRanks(rows);
}

/** 建議晉級名單：名次 ≤ N（第 N 名並列的全部晉級） */
export const proposeAdvancers = (rows, advanceCount) =>
  rows.filter((r) => r.rank != null && r.rank <= advanceCount).map((r) => r.entrantId);

/** 5367 → "53.67"；null → "—" */
export function formatCents(c) {
  if (c == null) return '—';
  return `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
}
