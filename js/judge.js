// 評審打分頁（judge.html）：選手列表 → 打分 → 送出／修改
// 選手、輪次、自己的分數都是 Firestore 即時監聽；分數送出時先存在手機（本機快取），連上網自動補送
import { collection, onSnapshot, query, where } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { db } from './firebase.js';
import { requireRole, logout } from './auth.js';
import { weightedTotal, cupLabel, maxTotal } from './scoring.js';
import { pickRound, listGroups, missingItems, partialTotal, isDirty, stepValue, rowStatus, submitError } from './judge-core.js';
import { makeJudgeActions } from './judge-actions.js';

const A = makeJudgeActions({ db });
const win = document.defaultView ?? globalThis; // 瀏覽器 = window；測試時是 jsdom 的 window
const $ = (s) => document.querySelector(s);
const main = $('#main');
const toastEl = $('#toast');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const f1 = (v) => (v == null ? '—' : Number(v).toFixed(1));

const D = { rounds: {}, entrants: [], mine: { prelim: new Map(), final: new Map() }, ready: new Set() };
const S = { view: 'list', entrantId: null, me: null, sig: '', listShown: false, scrollTo: null };
const errors = new Map(); // 送出失敗的 key → 訊息
const key = (rid, eid) => `${rid}/${eid}`;

// ---------- 草稿（打到一半的分數，存在手機，重新整理不會不見） ----------
let drafts = new Map();
const draftKey = () => `pourover-drafts-${S.me?.judgeId}`;
function loadDrafts() {
  try { drafts = new Map(Object.entries(JSON.parse(globalThis.localStorage?.getItem(draftKey()) ?? '{}'))); } catch { drafts = new Map(); }
}
function saveDrafts() {
  try { globalThis.localStorage?.setItem(draftKey(), JSON.stringify(Object.fromEntries(drafts))); } catch { /* 無痕模式等存不了，就只放記憶體 */ }
}
function getDraft(rid, eid) {
  const k = key(rid, eid);
  if (!drafts.has(k)) {
    const doc = D.mine[rid].get(eid)?.data;
    return { values: { ...(doc?.scores ?? {}) }, comment: doc?.comment ?? '' };
  }
  return drafts.get(k);
}
function touchDraft(rid, eid, d) {
  drafts.set(key(rid, eid), d);
  saveDrafts();
}

// ---------- 提示 ----------
let toastTimer;
function toast(text, kind = 'ok') {
  toastEl.textContent = text;
  toastEl.className = `toast ${kind}`;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, kind === 'err' ? 9000 : 3000);
}

// ---------- 畫面 ----------
const rid = () => pickRound(D.rounds);
const roundNow = () => D.rounds[rid()];
const STATUS = { open: '評分中', locked: '已鎖定' };
const pill = (r) => `<span class="rnd ${r.status}">${esc(r.name)} · ${STATUS[r.status] ?? ''}</span>`;
const ready = () => ['rounds', 'entrants'].every((k) => D.ready.has(k));

function vWaiting() {
  return `<header class="jtop"><span class="ttl">評審</span></header><div class="wait"><h2>等待開始</h2><p>管理員還沒開放評分。開放後這頁會自動更新，不用重新整理。</p><p class="mute">登入：${esc(S.me.displayName)}　<button type="button" class="link" data-logout>登出</button></p></div>`;
}

function vList() {
  const id = rid();
  const r = D.rounds[id];
  const grouped = (r.groupSize ?? 0) > 0;
  const groups = listGroups(D.entrants, id, grouped ? r.currentGroup : null);
  const active = groups.flatMap((g) => g.entrants).filter((e) => e.status === 'active');
  const done = active.filter((e) => D.mine[id].has(e.id)).length;
  const row = (e) => {
    const info = D.mine[id].get(e.id);
    const k = key(id, e.id);
    const [cls, label] = e.status !== 'active'
      ? ['', '棄權']
      : rowStatus({ docData: info?.data, pending: info?.pending, dirty: isDirty(r, info?.data, drafts.get(k)), error: errors.get(k), total: info ? f1(weightedTotal(info.data.scores ?? {}, r.items)) : '' });
    return `<li><button type="button" class="row" data-pick="${e.id}" ${e.status !== 'active' ? 'disabled' : ''}><span class="cupb n">${cupLabel(e.cups[id], grouped)}</span><span class="rn">${esc(e.name)}</span><span class="rs ${cls}">${label}</span></button></li>`;
  };
  const list = groups.map((g) => `${grouped ? `<div class="grp ${g.current ? 'cur' : ''}">第 ${g.group} 組${g.current ? '<span class="now">現在這組</span>' : ''}</div>` : ''}<ul class="list">${g.entrants.map(row).join('')}</ul>`).join('');
  return `<header class="jtop"><span class="ttl">選手列表</span>${pill(r)}</header>
<div class="prog">已評 <b class="n">${done}</b> / ${active.length}<div class="pbar"><i style="width:${active.length ? (done / active.length) * 100 : 0}%"></i></div></div>
${r.status === 'locked' ? '<p class="note">評分已鎖定，只能看自己打過的分數。</p>' : ''}
${list || '<p class="note">這一輪還沒有選手。</p>'}
<p class="foot mute">登入：${esc(S.me.displayName)}　<button type="button" class="link" data-logout>登出</button></p>`;
}

function vScore() {
  const id = rid();
  const r = D.rounds[id];
  const e = D.entrants.find((x) => x.id === S.entrantId);
  const locked = r.status !== 'open';
  const dis = locked ? 'disabled' : '';
  const min = r.scoreMin ?? 0;
  const max = r.scoreMax ?? 10;
  const items = r.items.map((it) => `<div class="it" data-i="${esc(it.id)}"><div class="ih"><span class="in">${esc(it.name)}${it.weight !== 1 ? `<span class="w">×${it.weight}</span>` : ''}</span><span class="iv n"></span></div><div class="ar"><button type="button" class="sm" data-d="-0.5" aria-label="${esc(it.name)}減 0.5" ${dis}>−</button><input type="range" min="${min}" max="${max}" step="${r.scoreStep ?? 0.5}" aria-label="${esc(it.name)}" ${dis}><button type="button" class="sm" data-d="0.5" aria-label="${esc(it.name)}加 0.5" ${dis}>+</button></div><div class="ticks n"><span>${min}</span><span>${(min + max) / 2}</span><span>${max}</span></div></div>`).join('');
  return `<header class="jtop"><button type="button" class="back" data-back>‹ 選手列表</button>${pill(r)}</header>
<div class="who"><span class="cupb n">${cupLabel(e.cups[id], (r.groupSize ?? 0) > 0)}</span><div><div class="nm">${esc(e.name)}</div><div class="sub" id="sub"></div></div><div class="tot"><b class="n" id="tot"></b><span>總分 / ${maxTotal({ items: r.items, scoreMax: max })}</span></div></div>
${locked ? '<p class="note">評分已鎖定，只能看。</p>' : ''}
<div class="banner" id="banner" hidden></div>
<div class="items">${items}</div>
<label class="cm" for="cm">評語（選填）<span id="cnt" class="mute"></span></label>
<textarea id="cm" maxlength="${r.commentMaxLength ?? 200}" rows="3" placeholder="例如：柑橘調的酸很明亮，尾段有點澀" ${dis}></textarea>
<div class="bar"><div class="state" id="state" hidden></div><button type="button" class="go" id="go" data-submit></button></div>`;
}

/** 打分頁只更新數字和狀態，不整個重畫（拖滑桿時重畫會斷掉） */
function updateScore() {
  const id = rid();
  const r = D.rounds[id];
  const eid = S.entrantId;
  const k = key(id, eid);
  const info = D.mine[id].get(eid);
  const d = getDraft(id, eid);
  const locked = r.status !== 'open';
  const mid = ((r.scoreMin ?? 0) + (r.scoreMax ?? 10)) / 2;
  const rows = new Map([...main.querySelectorAll('[data-i]')].map((el) => [el.dataset.i, el]));
  for (const it of r.items) {
    const el = rows.get(it.id);
    if (!el) continue;
    const v = d.values[it.id];
    el.classList.toggle('unset', v == null);
    el.querySelector('.iv').textContent = f1(v);
    const rg = el.querySelector('input[type=range]');
    if (document.activeElement !== rg) rg.value = String(v ?? mid);
    rg.classList.toggle('unset', v == null);
    rg.style.setProperty('--p', v == null ? '0%' : `${((v - (r.scoreMin ?? 0)) / ((r.scoreMax ?? 10) - (r.scoreMin ?? 0))) * 100}%`);
  }
  const missing = missingItems(r, d.values).length;
  $('#sub').textContent = missing ? `已填 ${r.items.length - missing} / ${r.items.length} 項` : `${r.items.length} 項都填好了`;
  $('#tot').textContent = missing === r.items.length ? '—' : f1(partialTotal(r, d.values));
  $('#cnt').textContent = `${$('#cm').value.length} / ${r.commentMaxLength ?? 200}`;
  const dirty = isDirty(r, info?.data, d);
  const err = errors.get(k);
  const go = $('#go');
  let label;
  let off = false;
  if (locked) { label = '評分已鎖定'; off = true; }
  else if (missing) { label = `還有 ${missing} 項沒填`; off = true; }
  else if (!info) label = '送出分數';
  else if (dirty) label = '送出修改';
  else if (info.pending) { label = '等待網路…'; off = true; }
  else { label = '已送出 ✓'; off = true; }
  go.textContent = label;
  go.disabled = off;
  const st = $('#state');
  let cls = '';
  let text = '';
  if (err) { cls = 'err'; text = `送出失敗：${err}`; }
  else if (info?.pending) { cls = 'p'; text = '等待網路… 分數先存在手機，連上網會自動送出'; }
  else if (dirty && info) { cls = 'd'; text = '有修改還沒送出'; }
  else if (info) { cls = 'ok'; text = locked ? '已送出（評分已鎖定）' : '已送出。鎖定前都可以回來修改'; }
  st.className = `state ${cls}`;
  st.textContent = text;
  st.hidden = !text;
  // 正在評的不是「目前這組」→ 提示現在輪到哪一組（不強制跳走，評審可能還在打分）
  const banner = $('#banner');
  const e = D.entrants.find((x) => x.id === eid);
  const cg = r.groupSize ? r.currentGroup : null;
  const show = !locked && cg && e && (e.cups[id].group ?? 1) !== cg;
  banner.hidden = !show;
  if (show) banner.innerHTML = `<span>現在輪到 <b>第 ${cg} 組</b></span><button type="button" class="link" data-back="group">回列表 ›</button>`;
}

function render() {
  if (!ready()) { main.innerHTML = '<p class="note">載入中…</p>'; return; }
  const id = rid();
  if (!id) { S.view = 'list'; main.innerHTML = vWaiting(); return; }
  if (S.view === 'score' && !D.entrants.some((e) => e.id === S.entrantId && e.cups?.[id])) S.view = 'list';
  if (S.view === 'score') {
    main.innerHTML = vScore();
    $('#cm').value = getDraft(id, S.entrantId).comment;
    updateScore();
  } else {
    main.innerHTML = vList();
  }
  S.sig = sigNow();
}
// 打分中只有「輪次換了、鎖定／開放」才整個重畫；其他資料更新只改數字
const sigNow = () => { const id = rid(); return `${id}:${D.rounds[id]?.status}:${S.view}:${S.entrantId}`; };
let queued = false;
function onData() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if (S.view === 'score' && ready() && sigNow() === S.sig) { updateScore(); return; }
    render();
    // 第一次看到列表、或停在列表時換組了 → 捲到「現在這組」（組別順序不動）
    const cg = roundNow()?.currentGroup ?? null;
    if (S.view === 'list' && ready() && rid()) {
      if (!S.listShown) { S.listShown = true; scrollToGroup('auto'); }
      else if (cg !== S.lastGroup) scrollToGroup('smooth');
    }
    S.lastGroup = cg;
  });
}
function scrollToGroup(behavior) {
  const cur = main.querySelector('.grp.cur');
  if (cur && cur !== main.querySelector('.grp')) cur.scrollIntoView?.({ behavior, block: 'start' }); // 第一組本來就在上面，不用捲
}

// ---------- 打分頁 ↔ 列表（手機的返回鍵也能回列表） ----------
// 進打分頁時多一筆瀏覽紀錄：按返回鍵（或往右滑）回到列表，不會直接離開網站
if ('scrollRestoration' in (win.history ?? {})) win.history.scrollRestoration = 'manual';
function openScore(eid) {
  S.view = 'score';
  S.entrantId = eid;
  win.history?.pushState?.({ judgeView: 'score' }, '');
  render();
  win.scrollTo?.(0, 0);
}
/** where：'row' = 捲到剛剛評的那位；'group' = 捲到現在這組 */
function backToList(where = 'row') {
  S.scrollTo = where;
  if (win.history?.state?.judgeView === 'score') win.history.back(); // popstate 會接著 showList()
  else showList();
}
function showList() {
  const eid = S.entrantId;
  const where = S.scrollTo ?? 'row';
  S.scrollTo = null;
  S.view = 'list';
  render();
  if (where === 'group' && main.querySelector('.grp.cur')) scrollToGroup('auto');
  else main.querySelector(`[data-pick="${eid}"]`)?.scrollIntoView?.({ block: 'center' });
}
win.addEventListener?.('popstate', () => { if (S.view === 'score') showList(); });

// ---------- 操作 ----------
function submit() {
  const id = rid();
  const r = D.rounds[id];
  const eid = S.entrantId;
  const k = key(id, eid);
  const d = getDraft(id, eid);
  touchDraft(id, eid, d); // 送出前先存草稿：送不出去也不會不見
  errors.delete(k);
  let p;
  try {
    p = A.submit({ roundId: id, round: r, entrantId: eid, judgeId: S.me.judgeId, values: d.values, comment: d.comment, exists: D.mine[id].has(eid) });
  } catch (e) {
    toast(submitError(e), 'err');
    return;
  }
  updateScore();
  p.then(() => {
    errors.delete(k);
    if (!isDirty(r, D.mine[id].get(eid)?.data, drafts.get(k))) { drafts.delete(k); saveDrafts(); }
    toast('已送出 ✓');
    onData();
  }).catch((e) => {
    errors.set(k, submitError(e));
    toast(`送出失敗：${submitError(e)}`, 'err');
    onData();
  });
}

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b || b.disabled) return;
  const d = b.dataset;
  if ('logout' in d) {
    const n = unsentCount();
    if (n && !win.confirm?.(`還有 ${n} 位的分數還沒送到伺服器（等待網路或還沒按送出）。\n現在登出的話，要等你再登入才會送出。確定登出？`)) return;
    stopListening();
    logout().then(() => location.replace('index.html'));
    return;
  }
  if (d.pick) { openScore(d.pick); return; }
  if ('back' in d) { backToList(d.back === 'group' ? 'group' : 'row'); return; }
  if ('submit' in d) { submit(); return; }
  if (d.d) {
    const id = rid();
    const r = D.rounds[id];
    const itemId = b.closest('[data-i]').dataset.i;
    const dr = getDraft(id, S.entrantId);
    dr.values[itemId] = stepValue(r, dr.values[itemId], Number(d.d));
    touchDraft(id, S.entrantId, dr);
    updateScore();
  }
});
// 還沒填的項目，滑桿停在正中間：直接點中間值沒變、不會有 input 事件 → 點了就當成填這個分數
function fillUnset(ev) {
  const t = ev.target;
  if (S.view !== 'score' || t.type !== 'range' || t.disabled) return;
  const id = rid();
  const itemId = t.closest('[data-i]').dataset.i;
  const dr = getDraft(id, S.entrantId);
  if (dr.values[itemId] != null) return;
  dr.values[itemId] = Number(t.value);
  touchDraft(id, S.entrantId, dr);
  updateScore();
}
main.addEventListener('pointerup', fillUnset);
main.addEventListener('click', fillUnset);

/** 還沒送到伺服器的：等待網路的＋改了還沒按送出的 */
function unsentCount() {
  let n = 0;
  for (const [rd, m] of Object.entries(D.mine)) {
    const r = D.rounds[rd];
    for (const info of m.values()) if (info.pending) n++;
    if (r?.status !== 'open') continue; // 鎖定了，改了也送不出去，不用提醒
    for (const [k, dr] of drafts) {
      const [dk, eid] = k.split('/');
      if (dk === rd && !m.get(eid)?.pending && isDirty(r, m.get(eid)?.data, dr) && D.entrants.some((e) => e.id === eid && e.status === 'active')) n++;
    }
  }
  return n;
}

main.addEventListener('input', (ev) => {
  const t = ev.target;
  if (S.view !== 'score') return;
  const id = rid();
  const dr = getDraft(id, S.entrantId);
  if (t.type === 'range') dr.values[t.closest('[data-i]').dataset.i] = Number(t.value);
  else if (t.id === 'cm') dr.comment = t.value;
  else return;
  touchDraft(id, S.entrantId, dr);
  updateScore();
});

// ---------- 開始 ----------
const unsubs = [];
function listen() {
  const fail = (what) => (e) => toast(`讀不到${what}：${submitError(e)}`, 'err');
  const mark = (k) => { D.ready.add(k); onData(); };
  unsubs.push(
    onSnapshot(collection(db, 'rounds'), (qs) => { D.rounds = Object.fromEntries(qs.docs.map((x) => [x.id, x.data()])); mark('rounds'); }, fail('輪次')),
    onSnapshot(collection(db, 'entrants'), (qs) => { D.entrants = qs.docs.map((x) => ({ id: x.id, ...x.data() })); mark('entrants'); }, fail('選手')),
    ...['prelim', 'final'].map((id) => onSnapshot(
      query(collection(db, 'rounds', id, 'scores'), where('judgeId', '==', S.me.judgeId)),
      { includeMetadataChanges: true }, // 要知道哪些還在「等待網路」
      (qs) => {
        D.mine[id] = new Map(qs.docs.map((x) => [x.data().entrantId, { data: x.data(), pending: x.metadata.hasPendingWrites }]));
        onData();
      },
      fail('自己的分數'),
    )),
  );
}
/** 停止即時監聽（登出前、測試結束時） */
export function stopListening() {
  while (unsubs.length) unsubs.pop()();
}

S.me = await requireRole('judge');
loadDrafts();
listen();
render();
