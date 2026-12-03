// 評審頁用的純函式（不 import Firebase，node 測試得到）
import { allowedScores, weightedTotal } from './scoring.js';

/** 評審現在該看哪一輪：有開放的就用它；都沒開放就看最後一個已鎖定的（只能看）；都還沒開始回傳 null */
export function pickRound(rounds) {
  const ids = Object.keys(rounds).sort((a, b) => (rounds[a].order ?? 0) - (rounds[b].order ?? 0));
  const open = ids.find((id) => rounds[id].status === 'open');
  if (open) return open;
  return [...ids].reverse().find((id) => rounds[id].status === 'locked') ?? null;
}

const groupOf = (e, roundId) => e.cups[roundId].group ?? 1;

/** 選手依組別分段；「目前這組」排最上面，其他照順序 */
export function listGroups(entrants, roundId, currentGroup) {
  const es = entrants
    .filter((e) => e.cups?.[roundId])
    .sort((a, b) => groupOf(a, roundId) - groupOf(b, roundId) || a.cups[roundId].no - b.cups[roundId].no);
  const groups = [...new Set(es.map((e) => groupOf(e, roundId)))];
  const ordered = currentGroup && groups.includes(currentGroup) ? [currentGroup, ...groups.filter((g) => g !== currentGroup)] : groups;
  return ordered.map((g) => ({ group: g, current: g === currentGroup, entrants: es.filter((e) => groupOf(e, roundId) === g) }));
}

export const allowedOf = (round) => round.allowedScores ?? allowedScores(round);
export const missingItems = (round, values) => round.items.filter((it) => values[it.id] == null);

/** 已填的項目的加權總分（還沒填的不算） */
export const partialTotal = (round, values) =>
  weightedTotal(Object.fromEntries(round.items.map((it) => [it.id, values[it.id] ?? 0])), round.items);

/** 手機上的草稿跟已送出的分數不一樣 = 有修改還沒送出 */
export function isDirty(round, docData, draft) {
  if (!draft) return false;
  if (!docData) return round.items.some((it) => draft.values[it.id] != null) || Boolean(draft.comment);
  return round.items.some((it) => draft.values[it.id] !== docData.scores?.[it.id]) || (draft.comment ?? '') !== (docData.comment ?? '');
}

/** − ＋ 按鈕：還沒填的第一次按從 7 分開始；不超出範圍 */
export function stepValue(round, current, delta) {
  const min = round.scoreMin ?? 0;
  const max = round.scoreMax ?? 10;
  if (current == null) return Math.min(max, Math.max(min, 7));
  return Math.min(max, Math.max(min, current + delta));
}

/** 要送出的內容；沒填完、分數不合法、評語太長就丟錯（安全規則也會擋，這裡先給看得懂的訊息） */
export function buildPayload(round, values, comment) {
  const missing = missingItems(round, values);
  if (missing.length) throw new Error(`還有 ${missing.length} 項沒填：${missing.map((it) => it.name).join('、')}`);
  const allowed = allowedOf(round);
  for (const it of round.items) if (!allowed.includes(values[it.id])) throw new Error(`「${it.name}」的分數不合法`);
  const c = String(comment ?? '');
  const max = round.commentMaxLength ?? 200;
  if (c.length > max) throw new Error(`評語最多 ${max} 個字`);
  return { scores: Object.fromEntries(round.items.map((it) => [it.id, values[it.id]])), comment: c };
}

/** 列表上每位選手的狀態 → [樣式, 文字] */
export function rowStatus({ docData, pending, dirty, error, total }) {
  if (error) return ['err', '送出失敗'];
  if (pending) return ['p', '等待網路'];
  if (dirty) return ['d', docData ? '有修改未送出' : '未送出'];
  if (docData) return ['ok', `✓ ${total}`];
  return ['', '未評'];
}

/** 送出失敗的錯誤 → 給評審看的話 */
export const submitError = (e) =>
  e?.code === 'permission-denied' ? '評分可能已經鎖定，或你不在評審名單裡，請找管理員' : e?.message || String(e);
