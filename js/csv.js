// 匯出 CSV（純函式）。加 BOM，Excel 打開中文才不會亂碼
import { cupLabel, formatCents } from './scoring.js';

/** 一格：有逗號、引號、換行就用引號包起來；開頭是 = + - @ 的文字前面加 '（防止 Excel 當成公式執行） */
export function csvCell(v) {
  if (v == null) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const toCsv = (table) => `﻿${table.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;

/** 排名表：rows 是 rankRound() 的結果 */
export function rankingTable(rows, round, { grouped = true, advancedIds = null } = {}) {
  const head = ['名次', '杯號', '選手', '成績', ...round.items.map((it) => `${it.name}（平均）`), '評審數', '每邊去掉', ...(advancedIds ? ['晉級'] : []), '備註'];
  const body = rows.map((r) => [
    r.rank ?? '',
    cupLabel(r.cup, grouped),
    r.name,
    r.scoreCents == null ? '' : formatCents(r.scoreCents),
    ...round.items.map((it) => (r.itemCents ? formatCents(r.itemCents[it.id]) : '')),
    r.n,
    r.trimEach,
    ...(advancedIds ? [advancedIds.has(r.entrantId) ? '晉級' : ''] : []),
    [r.status === 'active' ? '' : '棄權', r.tied ? '並列' : '', r.invalid?.length ? `不合法分數 ${r.invalid.length} 筆` : ''].filter(Boolean).join('、'),
  ]);
  return [head, ...body];
}

/** 原始分數表：每位評審對每位選手一列，含評語、是否計入成績 */
export function rawTable(rows, scoreDocs, round, { grouped = true, judgeName = (id) => id, time = () => '' } = {}) {
  const head = ['杯號', '選手', '評審', ...round.items.map((it) => it.name), '加權總分', '計入成績', '評語', '最後修改'];
  const body = [];
  for (const r of rows) {
    const docs = scoreDocs.filter((d) => d.entrantId === r.entrantId).sort((a, b) => String(judgeName(a.judgeId)).localeCompare(String(judgeName(b.judgeId)), 'zh-Hant'));
    for (const d of docs) {
      const bad = r.invalid?.find((x) => x.judgeId === d.judgeId);
      const status = bad ? `不合法：${bad.problem}` : r.kept?.includes(d.judgeId) ? '計入' : r.dropped?.includes(d.judgeId) ? '去掉（最高／最低）' : '';
      body.push([
        cupLabel(r.cup, grouped),
        r.name,
        judgeName(d.judgeId),
        ...round.items.map((it) => d.scores?.[it.id] ?? ''),
        r.totals?.[d.judgeId] ?? '',
        status,
        d.comment ?? '',
        time(d),
      ]);
    }
  }
  return [head, ...body];
}
