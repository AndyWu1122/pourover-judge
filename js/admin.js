// 管理頁（admin.html）：畫面＋按鈕事件。資料來自 Firestore 即時監聽；寫入都在 admin-actions.js
import { collection, doc, onSnapshot } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { db, firebaseConfig, connectAuth } from './firebase.js';
import { requireRole, logout } from './auth.js';
import { rankRound, proposeAdvancers, formatCents, cupLabel, maxTotal } from './scoring.js';
import { DEFAULT_SETTINGS, PRESENCE_ITEM, newItemId, groupProgress, judgeProgress, genPassword } from './admin-core.js';
import { toCsv, rankingTable, rawTable } from './csv.js';
import { makeActions } from './admin-actions.js';

const A = makeActions({ db, firebaseConfig, connectAuth });
const $ = (s) => document.querySelector(s);
const main = $('#main');
const toastEl = $('#toast');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const STATUS = { setup: '準備中', open: '評分中', locked: '已鎖定' };

// D = Firestore 來的資料；S = 畫面狀態
const D = { settings: null, rounds: {}, entrants: [], judges: [], scores: { prelim: [], final: [] }, ready: new Set() };
const S = { view: 'live', round: 'prelim', setRound: 'prelim', ask: null, swap: null, pwFor: null, renameFor: null, secret: null, picks: null, busy: false, dropKeep: false, clearText: '', delAllText: '' };

// ---------- 取資料 ----------
const settings = () => ({ ...DEFAULT_SETTINGS, ...(D.settings ?? {}) });
const round = (id = S.round) => D.rounds[id];
const grouped = (id = S.round) => (round(id)?.groupSize ?? 0) > 0;
const inRound = (id = S.round) => D.entrants.filter((e) => e.cups?.[id]);
const activeJudges = () => D.judges.filter((j) => j.active);
const byCup = (id) => (a, b) => (a.cups[id].group ?? 1) - (b.cups[id].group ?? 1) || a.cups[id].no - b.cups[id].no;
function board(id = S.round) {
  const r = round(id);
  if (!r) return { rows: [] };
  try {
    return { rows: rankRound({ roundId: id, round: r, entrants: D.entrants, scoreDocs: D.scores[id] }) };
  } catch (e) {
    return { rows: [], error: e.message };
  }
}
function picksNow() {
  const p = round('prelim');
  if (S.picks) return S.picks;
  if (p?.published) return new Set(D.entrants.filter((e) => e.advanced && e.cups?.prelim).map((e) => e.id));
  return new Set(proposeAdvancers(board('prelim').rows, p?.advanceCount ?? 5));
}

// ---------- 提示、寫入 ----------
let toastTimer;
function toast(text, kind = 'ok') {
  toastEl.textContent = text;
  toastEl.className = `toast ${kind}`;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, kind === 'err' ? 9000 : 4000);
}
const errText = (e) => (e?.code === 'permission-denied' ? '沒有權限（被安全規則擋下）' : e?.message || String(e));

// Firestore 寫入：畫面會先跟著本機快取更新，不用等伺服器；失敗才跳錯誤
function act(fn, ok) {
  Promise.resolve()
    .then(fn)
    .then((r) => { if (ok) toast(typeof ok === 'function' ? ok(r) : ok); })
    .catch((e) => toast(errText(e), 'err'));
}
// 帳號操作要等結果（期間按鈕停用）
async function busy(fn) {
  if (S.busy) return;
  S.busy = true;
  render();
  try {
    await fn();
  } catch (e) {
    toast(errText(e), 'err');
  } finally {
    S.busy = false;
    render();
  }
}

// ---------- 畫面 ----------
const stp = (key, val, dis) => `<span class="stp"><button type="button" data-stp="${key}:-1" aria-label="減少" ${dis ? 'disabled' : ''}>−</button><span class="n">${val}</span><button type="button" data-stp="${key}:1" aria-label="增加" ${dis ? 'disabled' : ''}>+</button></span>`;
const askBox = (text, yes = '確定') => `<div class="ask"><span>${text}</span><span class="row"><button type="button" class="btn sm" data-yes>${yes}</button><button type="button" class="btn ghost sm" data-no>取消</button></span></div>`;
const loading = () => '<p class="mute">載入中…</p>';

function vLive() {
  const id = S.round;
  const r = round(id);
  if (!r) return loading();
  const ents = inRound(id);
  const J = activeJudges().length;
  const [askKey, label, cls] = { setup: ['open', '開放評分', ''], open: ['lock', '鎖定評分', ''], locked: ['reopen', '重新開放', 'ghost'] }[r.status] ?? ['open', '開放評分', ''];
  const blocked = r.status === 'locked' && r.published;
  const texts = {
    open: `開放後評審就能開始打分，${esc(r.name)}的評分項目會鎖住。確定開放？`,
    lock: `鎖定後評審就不能再送出或修改分數。確定鎖定${esc(r.name)}？`,
    reopen: '重新開放後評審又可以送出、修改分數。確定？',
  };
  const ctl = `<div class="card"><div class="ctl"><div class="row"><span class="pill ${r.status}">${STATUS[r.status] ?? esc(r.status)}</span><span class="mute">${esc(r.name)} · ${ents.filter((e) => e.status === 'active').length} 位選手 · ${J} 位評審</span></div><div class="row"><button type="button" class="btn ${cls}" data-ask="${askKey}" ${blocked ? 'disabled' : ''}>${label}</button>${r.status === 'locked' ? '<button type="button" class="btn ghost" data-view="publish">到公布與匯出</button>' : ''}</div></div>${blocked ? '<p class="mute">已經公布了，要重新開放請先到「公布與匯出」取消公布。</p>' : ''}${texts[S.ask] ? askBox(texts[S.ask]) : ''}</div>`;
  if (!ents.length) {
    return ctl + (id === 'prelim'
      ? '<div class="card"><h3>還沒有選手</h3><p class="mute">到「選手與分組」新增。</p></div>'
      : '<div class="card"><h3>決賽還沒有選手</h3><p class="mute">初賽鎖定後，在「公布與匯出」確認晉級名單，晉級的人就是決賽選手。</p></div>');
  }
  let groups = '';
  if (grouped(id)) {
    const gp = groupProgress(D.entrants, id, D.scores[id], activeJudges().map((j) => j.id));
    const btns = gp.map((g) => {
      const lab = !g.need ? '全部棄權' : g.done >= g.need ? '完成 ✓' : g.done ? `進行中 ${g.done}/${g.need}` : '還沒開始';
      return `<button type="button" class="gbtn ${g.need && g.done >= g.need ? 'done' : ''}" data-g="${g.group}" aria-pressed="${g.group === r.currentGroup}"><b>第 ${g.group} 組</b><span>${lab}</span></button>`;
    }).join('');
    groups = `<div class="card"><div class="head"><h3>目前組別</h3><span class="mute">${r.status === 'open' ? '評審的手機會自動跳到這組' : '開放評分後，評審的手機會自動跳到這組'}</span></div><div class="groups">${btns}</div></div>`;
  }
  const { rows, error } = board(id);
  const adv = id === 'prelim' ? r.advanceCount : null;
  const lastAdv = adv ? rows.filter((x) => x.rank && x.rank <= adv).pop() : null;
  const trs = rows.map((x) => {
    const c = [adv && x.rank && x.rank <= adv ? 'adv' : '', x === lastAdv ? 'cut' : '', x.status !== 'active' ? 'out' : ''].join(' ');
    const jn = x.n ? `<span class="${x.n < J ? 'warn' : ''}">${x.n}/${J}</span>` : '—';
    const bad = x.invalid?.length ? ` <span class="warn" title="${esc(x.invalid.map((v) => v.problem).join('；'))}">⚠ 不合法 ${x.invalid.length} 筆</span>` : '';
    return `<tr class="${c}"><td class="rank n">${x.rank ?? '—'}${x.tied ? '<span class="tie">並列</span>' : ''}</td><td class="n cup">${cupLabel(x.cup, grouped(id))}</td><td>${esc(x.name)}${x.status !== 'active' ? ' <span class="mute">棄權</span>' : ''}${bad}</td><td class="r n"><b>${formatCents(x.scoreCents)}</b></td><td class="r n">${jn}</td></tr>`;
  }).join('');
  const lb = `<div class="card"><div class="head"><h3>即時排行</h3><span class="mute">去掉最高、最低各 ${r.trimCount ?? 0} 個${adv ? ` · <span class="cutnote">綠線以上晉級（前 ${adv} 名）</span>` : ''}</span></div>${error ? `<p class="err">${esc(error)}</p>` : ''}<div class="scroll"><table><thead><tr><th>名次</th><th>杯號</th><th>選手</th><th class="r">成績</th><th class="r">評審</th></tr></thead><tbody>${trs}</tbody></table></div></div>`;
  const jp = judgeProgress(D.judges, D.entrants, id, D.scores[id], grouped(id) ? r.currentGroup : null, grouped(id));
  const prog = `<div class="card"><div class="head"><h3>評審進度</h3><span class="mute">黃色 = 前面的組還沒評完</span></div>${jp.length
    ? `<div class="prog">${jp.map((j) => `<div class="pr"><span>${esc(j.name)}</span><span class="n ${j.missing.length ? 'warn' : ''}">${j.count}/${j.total}</span><div class="bar ${j.missing.length ? 'low' : ''}"><i style="width:${j.total ? (j.count / j.total) * 100 : 0}%"></i></div>${j.missing.length ? `<span class="mute miss">還沒評：${j.missing.join('、')}</span>` : ''}</div>`).join('')}</div>`
    : '<p class="mute">還沒有評審帳號，到「評審帳號」新增。</p>'}</div>`;
  return ctl + groups + `<div class="grid2">${lb}${prog}</div>`;
}

function vEntrants() {
  const id = S.round;
  const r = round(id);
  if (!r) return loading();
  const g = grouped(id);
  const ents = inRound(id).sort(byCup(id));
  const setup = r.status === 'setup';
  const swapping = S.swap ? D.entrants.find((e) => e.id === S.swap && e.cups?.[id]) : null;
  const row = (e) => {
    const editing = S.renameFor === e.id;
    const name = editing
      ? `<span class="row"><input class="in grow" id="rn-${e.id}" value="${esc(e.name)}" aria-label="新名字"><button type="button" class="btn sm" data-rnsave="${e.id}">儲存</button><button type="button" class="btn ghost sm" data-rncancel>取消</button></span>`
      : `<span class="nm">${esc(e.name)}</span>`;
    const acts = `<span class="row acts"><button type="button" class="btn ghost sm" data-swap="${e.id}">${S.swap === e.id ? '取消' : '換位'}</button>${editing ? '' : `<button type="button" class="btn ghost sm" data-rename="${e.id}">改名</button>`}<button type="button" class="btn ghost sm" data-wd="${e.id}">${e.status === 'active' ? '棄權' : '復原'}</button>${id === 'prelim' && setup ? `<button type="button" class="btn ghost sm" data-ask="del:${e.id}">刪除</button>` : ''}</span>`;
    return `<div class="erow ${e.status !== 'active' ? 'wd' : ''} ${S.swap === e.id ? 'pick' : ''}"><span class="n cup">${cupLabel(e.cups[id], g)}</span>${name}${acts}${S.ask === `del:${e.id}` ? askBox(`確定刪除「${esc(e.name)}」？`, '刪除') : ''}</div>`;
  };
  let list;
  if (!ents.length) list = `<p class="mute">${id === 'prelim' ? '還沒有選手，從右邊新增。' : '決賽選手是初賽公布的晉級名單，還沒公布。'}</p>`;
  else if (g) list = [...new Set(ents.map((e) => e.cups[id].group))].map((x) => `<div class="grp">第 ${x} 組</div>${ents.filter((e) => e.cups[id].group === x).map(row).join('')}`).join('');
  else list = ents.map(row).join('');
  const shuffleLabel = g ? '隨機抽籤分組' : '隨機排出場順序';
  const head = `<div class="head"><h3>${esc(r.name)}${g ? '分組' : '出場順序'}（${ents.length} 位，${ents.filter((e) => e.status === 'active').length} 位參賽）</h3><button type="button" class="btn ghost sm" data-ask="shuffle" ${setup && ents.length > 1 ? '' : 'disabled'}>${shuffleLabel}</button></div>`;
  const notes = (setup ? '' : '<p class="mute">已經開放評分，不能重新抽籤；要調整用「換位」（分數跟著人走，不會亂）。</p>')
    + (S.ask === 'shuffle' ? askBox(`重新${shuffleLabel}會打亂現在的${g ? '分組' : '順序'}，確定？`, '抽籤') : '')
    + (swapping ? `<p class="ask">已選 ${cupLabel(swapping.cups[id], g)} ${esc(swapping.name)}，再按另一位的「換位」就會互換。</p>` : '');
  const side = id === 'prelim'
    ? `<div><div class="card"><h3>新增選手</h3><label class="field" for="newNames">一行一個名字（可以從 Excel 直接貼上）<textarea class="in" id="newNames" placeholder="王小明&#10;李小華"></textarea></label><button type="button" class="btn" data-addnames>新增</button><p class="mute">新增的人接在最後一組後面（每組 ${r.groupSize} 人），開放評分前可以再抽籤。</p></div>${delAllCard(ents.length)}</div>`
    : '<div class="card"><h3>決賽選手</h3><p class="mute">決賽選手 = 初賽公布的晉級名單。要改名單：到「公布與匯出」取消初賽公布、重新勾選再公布（決賽開放前才能改）。</p></div>';
  const lead = g ? `${esc(r.name)}每組 ${r.groupSize} 人、組內 1～${r.groupSize} 號。` : `${esc(r.name)}不分組，號碼就是出場順序。`;
  return `<h2>選手與分組</h2><p class="lead">${lead}分數跟著人走，換位、改名不會影響已經打的分數。換輪次用最上面的初賽／決賽。</p><div class="grid2"><div class="card">${head}${notes}${list}</div>${side}</div>`;
}

// 刪除全部選手（彩排完清掉測試名單用）：兩輪都在準備中（沒有分數）才能按
const DEL_ALL_WORD = '全部刪除';
const notSetup = () => ['prelim', 'final'].map(round).filter((r) => r && r.status !== 'setup');
const canDelAll = () => !notSetup().length && S.delAllText.trim() === DEL_ALL_WORD;
function canClear() {
  const r = round(S.setRound);
  return !!r && !r.published && S.clearText.trim() === r.name;
}
function delAllCard(n) {
  if (!n) return '';
  const busyRounds = notSetup();
  const why = busyRounds.length ? `<p class="ask">${busyRounds.map((r) => esc(r.name)).join('、')}不是「準備中」，要先到「評分設定」清空分數（已公布的要先取消公布）才能刪。</p>` : '';
  return `<div class="card danger"><h3>刪除全部選手</h3><p class="mute">一次刪掉全部 ${n} 位選手（初賽、決賽都沒了），彩排完換正式名單用。不能復原，比賽中不要按。</p>${why}<label class="field" for="delall-confirm">確定要刪，就輸入「${DEL_ALL_WORD}」<input class="in" id="delall-confirm" autocomplete="off" ${busyRounds.length ? 'disabled' : ''}></label><button type="button" class="btn danger" data-delall ${canDelAll() ? '' : 'disabled'}>刪除全部選手</button></div>`;
}

function vJudges() {
  const rows = D.judges.map((j) => {
    const main1 = `<tr><td>${esc(j.displayName)}</td><td><span class="pill ${j.active ? 'open' : 'setup'}">${j.active ? '啟用' : '停用'}</span></td><td class="r"><span class="row end"><button type="button" class="btn ghost sm" data-pw="${esc(j.id)}">改密碼</button><button type="button" class="btn ghost sm" data-tj="${esc(j.id)}">${j.active ? '停用' : '啟用'}</button></span></td></tr>`;
    const pw = S.pwFor === j.id
      ? `<tr><td colspan="3"><div class="row"><input class="in grow" id="pw-old" type="password" placeholder="舊密碼" aria-label="舊密碼" autocomplete="off"><input class="in grow" id="pw-new" placeholder="新密碼（至少 6 個字）" aria-label="新密碼" autocomplete="off"><button type="button" class="btn sm" data-pwsave="${esc(j.id)}" ${S.busy ? 'disabled' : ''}>${S.busy ? '更新中…' : '儲存'}</button></div><p class="mute">網頁只能用舊密碼改。連舊密碼都忘了：到 Firebase 網站 Authentication 刪掉這個帳號，再用同一個名字重建（分數不會掉）。</p></td></tr>`
      : '';
    return main1 + pw;
  }).join('');
  const sec = S.secret
    ? `<div class="secret">已建立 <b>${esc(S.secret.name)}</b>，密碼 <b class="n">${esc(S.secret.pw)}</b>${S.secret.note ? `<br>${esc(S.secret.note)}` : ''}<br>現在就記下來，離開這頁就看不到了。評審登入時帳號打「${esc(S.secret.name)}」。</div>`
    : '';
  return `<h2>評審帳號</h2><p class="lead">評審登入時，帳號打名字（中文可以，要跟這裡一模一樣），密碼打你訂的。密碼不會存在任何地方，請自己記好。</p>
<div class="grid2"><div class="card"><div class="head"><h3>評審名單</h3><span class="mute">啟用 ${activeJudges().length} 位</span></div>${D.judges.length ? `<div class="scroll"><table><thead><tr><th>名字（＝帳號）</th><th>狀態</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="mute">還沒有評審，從右邊新增。</p>'}</div>
<div class="card"><h3>新增評審</h3><label class="field" for="jname">名字（就是登入帳號，建了不能改）<input class="in" id="jname" placeholder="例如：陳宥任" autocomplete="off"></label><label class="field" for="jpw">密碼（至少 6 個字，建議英文＋數字）<span class="row"><input class="in n grow" id="jpw" autocomplete="off" autocapitalize="none" spellcheck="false"><button type="button" class="btn ghost sm" data-genpw>隨機產生</button></span></label><button type="button" class="btn" data-create ${S.busy ? 'disabled' : ''}>${S.busy ? '建立中…' : '建立帳號'}</button>${sec}</div></div>`;
}

function vSettings() {
  const id = S.setRound;
  const r = round(id);
  if (!r) return loading();
  const lock = r.status !== 'setup';
  const st = settings();
  const items = (r.items ?? []).map((it, i) => `<div class="item"><input class="in" id="iname-${id}-${i}" value="${esc(it.name)}" data-iname="${i}" aria-label="項目名稱" ${lock ? 'disabled' : ''}><span class="mute">權重</span>${stp(`w${i}`, it.weight, lock)}<button type="button" class="btn ghost sm" data-mv="${i}:-1" aria-label="上移" ${lock || !i ? 'disabled' : ''}>↑</button><button type="button" class="btn ghost sm" data-mv="${i}:1" aria-label="下移" ${lock || i === r.items.length - 1 ? 'disabled' : ''}>↓</button><button type="button" class="btn ghost sm" data-delitem="${i}" ${lock || r.items.length <= 1 ? 'disabled' : ''}>刪除</button></div>`).join('');
  const danger = lock
    ? `<div class="card danger"><h3>清空${esc(r.name)}的分數</h3><p class="mute">會刪掉${esc(r.name)}所有評審的分數，回到「準備中」（項目又可以改）。不能復原，比賽中不要按。${r.published ? '已經公布，要先取消公布。' : ''}</p><label class="field" for="clear-confirm">確定要清空，就輸入「${esc(r.name)}」<input class="in" id="clear-confirm" autocomplete="off" ${r.published ? 'disabled' : ''}></label><button type="button" class="btn danger" data-clear ${canClear() ? '' : 'disabled'}>清空分數</button></div>`
    : '';
  const adv = id === 'prelim'
    ? `<div class="kv"><span>晉級人數</span><span class="row">${stp('adv', r.advanceCount ?? 5, r.published)}人</span></div><p class="mute flush">第 ${r.advanceCount ?? 5} 名並列的會全部晉級，確認名單時可以手動調。</p>`
    : '';
  return `<h2>評分設定</h2><p class="lead">初賽、決賽的項目分開設定。開放評分後項目會鎖住；去頭尾數公布前都能改。</p>
<div class="row" style="margin-bottom:16px"><button type="button" class="btn sm ${id === 'prelim' ? '' : 'ghost'}" data-setround="prelim">初賽</button><button type="button" class="btn sm ${id === 'final' ? '' : 'ghost'}" data-setround="final">決賽</button></div>
<div class="grid2"><div><div class="card"><div class="head"><h3>${esc(r.name)}評分項目</h3><span class="mute">每項 ${st.scoreMin}–${st.scoreMax} 分 · 滿分 <b class="n">${maxTotal({ items: r.items ?? [], scoreMax: st.scoreMax })}</b></span></div>${lock ? `<p class="ask">${esc(r.name)}已經開放評分，項目鎖住了。</p>` : ''}${items}<div class="row" style="margin-top:12px"><button type="button" class="btn ghost sm" data-additem ${lock ? 'disabled' : ''}>＋ 新增項目</button>${id === 'final' ? `<button type="button" class="btn ghost sm" data-copyitems ${lock ? 'disabled' : ''}>從初賽複製項目</button>` : ''}</div></div>${danger}</div>
<div class="card"><h3>計分</h3><div class="kv"><span>最高、最低各去掉</span><span class="row">${stp('trim', r.trimCount ?? 0, r.published)}個</span></div><p class="mute flush">評審不夠時自動少去，至少留 3 個分數。</p>${adv}<hr><h3>全場設定</h3><label class="field" for="cn">比賽名稱（觀眾頁標題）<input class="in" id="cn" value="${esc(st.contestName)}"></label><div class="kv"><span>評語上限</span><span class="row">${stp('cm', st.commentMaxLength, false)}字</span></div><p class="mute flush">評語上限在開放評分時寫進那一輪，之後改只影響還沒開放的輪。</p></div></div>`;
}

function vPublish() {
  const p = round('prelim');
  const f = round('final');
  const cur = round();
  if (!p || !f || !cur) return loading();
  const rows = board('prelim').rows.filter((x) => x.rank != null);
  const pk = picksNow();
  let prelim;
  if (p.status !== 'locked') {
    prelim = '<p class="ask">初賽要先鎖定，才能確認晉級名單。到「比賽進行」按「鎖定評分」。</p>';
  } else {
    const list = rows.map((x) => `<label class="chk"><input type="checkbox" data-pick="${x.entrantId}" ${pk.has(x.entrantId) ? 'checked' : ''} ${p.published ? 'disabled' : ''}><span class="n rank">${x.rank}</span><span>${esc(x.name)}${x.tied ? '<span class="tie">並列</span>' : ''}</span><span class="n">${formatCents(x.scoreCents)}</span></label>`).join('');
    const btns = p.published
      ? `<span class="pill open">已公布</span><button type="button" class="btn ghost" data-unpub="prelim" ${f.status === 'setup' ? '' : 'disabled'}>取消公布</button>`
      : `<button type="button" class="btn" data-ask="pub-prelim" ${pk.size ? '' : 'disabled'}>公布晉級名單</button>`;
    const foot = p.published
      ? (f.status === 'setup' ? '<p class="mute">取消公布後可以重新勾選。</p>' : '<p class="mute">決賽已經開放，不能再改晉級名單。</p>')
      : '<p class="mute">觀眾頁只會看到名字，看不到名次和分數。</p>';
    prelim = `<p class="mute">預設勾前 ${p.advanceCount ?? 5} 名（並列的全勾），可以手動調整。已勾 <b class="n">${pk.size}</b> 人。</p><div class="picklist">${list || '<p class="mute">沒有可以排名的選手。</p>'}</div><div class="row" style="margin-top:14px">${btns}</div>${S.ask === 'pub-prelim' ? askBox(`公布後觀眾頁會出現這 ${pk.size} 位的名字（不含名次、分數），他們就是決賽選手。確定公布？`, '公布') : ''}${foot}`;
  }
  const finalRows = board('final').rows.filter((x) => x.rank != null);
  const fin = f.status !== 'locked'
    ? '<p class="mute">決賽鎖定後，可以公布名次、分數、各項平均。</p>'
    : `<p class="mute">會公布 ${finalRows.length} 位的名次、分數、各項平均（不含評審、評語）。</p><div class="row">${f.published ? '<span class="pill open">已公布</span><button type="button" class="btn ghost" data-unpub="final">取消公布</button>' : `<button type="button" class="btn" data-ask="pub-final" ${finalRows.length ? '' : 'disabled'}>公布決賽排名</button>`}</div>${S.ask === 'pub-final' ? askBox('公布後觀眾頁會出現決賽的完整排名。確定公布？', '公布') : ''}`;
  const hasScores = D.scores[S.round].length > 0;
  return `<h2>公布與匯出</h2><p class="lead">觀眾頁只會出現你按「公布」的內容。初賽只公布晉級名單，決賽公布完整排名。</p>
<div class="grid2"><div class="card"><div class="head"><h3>初賽晉級名單</h3><span class="pill ${p.status}">${STATUS[p.status]}</span></div>${prelim}</div>
<div><div class="card"><div class="head"><h3>決賽排名</h3><span class="pill ${f.status}">${STATUS[f.status]}</span></div>${fin}</div>
<div class="card"><h3>匯出${esc(cur.name)} CSV</h3><p class="mute">用 Excel 打開中文不會亂碼。原始分數有每位評審的分數和評語，給選手看評語前先刪掉評審欄。換輪次用最上面的初賽／決賽。</p><div class="row"><button type="button" class="btn ghost sm" data-csv="rank" ${hasScores ? '' : 'disabled'}>${esc(cur.name)}排名</button><button type="button" class="btn ghost sm" data-csv="raw" ${hasScores ? '' : 'disabled'}>${esc(cur.name)}原始分數＋評語</button></div></div></div></div>`;
}

const views = { live: vLive, entrants: vEntrants, judges: vJudges, settings: vSettings, publish: vPublish };
const ready = () => ['settings', 'rounds', 'entrants', 'judges'].every((k) => D.ready.has(k));

// 重畫整個 main，但保留輸入框裡打到一半的字和游標位置（資料隨時會從 Firestore 更新）
function render() {
  const keep = {};
  if (!S.dropKeep) main.querySelectorAll('input[id]:not([type=checkbox]),textarea[id]').forEach((el) => { keep[el.id] = el.value; });
  S.dropKeep = false;
  const active = document.activeElement;
  const focusId = active && main.contains(active) ? active.id : null;
  const sel = focusId && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
  main.innerHTML = ready() ? views[S.view]() : loading();
  for (const [id, v] of Object.entries(keep)) {
    const el = document.getElementById(id);
    if (el && !el.disabled) el.value = v;
  }
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) {
      el.focus({ preventScroll: true });
      if (sel) try { el.setSelectionRange(...sel); } catch { /* 有些輸入框不支援 */ }
    }
  }
  document.querySelectorAll('.side [data-view]').forEach((b) => {
    if (b.dataset.view === S.view) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('[data-round]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.round === S.round)));
  $('#cname').textContent = settings().contestName;
}
// 輸入法（注音、智慧輸入法）組字到一半時重畫，框框被換掉，字會斷掉只剩英文 → 組字中先不畫，選完字再補
let composing = false;
let pending = false;
let queued = false;
function schedule() {
  if (composing) { pending = true; return; }
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; render(); });
}

// ---------- CSV ----------
const pad = (x) => String(x).padStart(2, '0');
const fmtTime = (ts) => {
  const t = ts?.toDate?.();
  return t ? `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}` : '';
};
function download(kind) {
  const id = S.round;
  const r = round(id);
  const { rows } = board(id);
  const names = new Map(D.judges.map((j) => [j.id, j.displayName]));
  const table = kind === 'rank'
    ? rankingTable(rows, r, { grouped: grouped(id), advancedIds: id === 'prelim' ? new Set(D.entrants.filter((e) => e.advanced).map((e) => e.id)) : null })
    : rawTable(rows, D.scores[id], r, { grouped: grouped(id), judgeName: (j) => names.get(j) ?? j, time: (d) => fmtTime(d.updatedAt) });
  const url = URL.createObjectURL(new Blob([toCsv(table)], { type: 'text/csv;charset=utf-8' }));
  const t = new Date();
  const a = Object.assign(document.createElement('a'), { href: url, download: `${r.name}_${kind === 'rank' ? '排名' : '原始分數'}_${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------- 按鈕 ----------
function resetUi() {
  Object.assign(S, { ask: null, swap: null, pwFor: null, renameFor: null, picks: null, secret: null, clearText: '', delAllText: '' });
}
function confirmAction(k) {
  const r = round();
  if (k === 'open' || k === 'reopen') act(() => A.openRound(S.round, r, settings(), { hasEntrants: inRound().some((e) => e.status === 'active') }), `${r.name}已開放評分`);
  else if (k === 'lock') act(() => A.lockRound(S.round), `${r.name}已鎖定`);
  else if (k === 'shuffle') act(() => A.drawSlots(S.round, D.entrants, r.groupSize ?? 0), '已重新抽籤');
  else if (k?.startsWith('del:')) act(() => A.deleteEntrant(k.slice(4)), '已刪除');
  else if (k === 'pub-prelim') {
    const picks = [...picksNow()];
    S.picks = null;
    act(() => A.publishPrelim({ contestName: settings().contestName, rows: board('prelim').rows, picks, entrants: D.entrants, finalRound: round('final') }), '已公布晉級名單');
  } else if (k === 'pub-final') act(() => A.publishFinal({ contestName: settings().contestName, round: round('final'), rows: board('final').rows }), '已公布決賽排名');
}
function editItems(fn) {
  const id = S.setRound;
  const items = round(id).items.map((it) => ({ ...it }));
  const next = fn(items) ?? items;
  S.dropKeep = true; // 項目順序變了，不要把舊的輸入框內容放回去
  act(() => A.updateRound(id, { items: next }));
}

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b || b.disabled) return;
  const d = b.dataset;
  if (b.id === 'logout') { stopListening(); logout().then(() => location.replace('index.html')); return; }
  if (d.view) { S.view = d.view; resetUi(); render(); globalThis.scrollTo?.(0, 0); return; }
  if (d.round) { S.round = d.round; resetUi(); render(); return; }
  if (d.ask) { S.ask = S.ask === d.ask ? null : d.ask; render(); return; }
  if ('no' in d) { S.ask = null; render(); return; }
  if ('yes' in d) { const k = S.ask; S.ask = null; render(); confirmAction(k); return; }
  if (d.g) { act(() => A.updateRound(S.round, { currentGroup: Number(d.g) })); return; }

  // 選手
  if (d.swap) {
    if (!S.swap || S.swap === d.swap) { S.swap = S.swap ? null : d.swap; render(); return; }
    const a = D.entrants.find((e) => e.id === S.swap);
    const other = D.entrants.find((e) => e.id === d.swap);
    S.swap = null;
    render();
    act(() => A.swapEntrants(S.round, a, other), `已互換 ${a.name} 和 ${other.name}`);
    return;
  }
  if (d.wd) { const e = D.entrants.find((x) => x.id === d.wd); act(() => A.setEntrantStatus(e.id, e.status === 'active' ? 'withdrawn' : 'active')); return; }
  if (d.rename) { S.renameFor = d.rename; render(); $(`#rn-${d.rename}`)?.focus(); return; }
  if ('rncancel' in d) { S.renameFor = null; render(); return; }
  if (d.rnsave) { const v = $(`#rn-${d.rnsave}`).value; const id = d.rnsave; S.renameFor = null; render(); act(() => A.renameEntrant(id, v), '已改名'); return; }
  if ('delall' in d) {
    const input = $('#delall-confirm');
    if (input) input.value = '';
    S.delAllText = '';
    S.swap = null;
    S.renameFor = null;
    render();
    act(() => A.deleteAllEntrants(), (n) => `已刪除 ${n} 位選手`);
    return;
  }
  if ('addnames' in d) {
    const ta = $('#newNames');
    const text = ta.value;
    const names = text.split('\n').map((s) => s.trim()).filter(Boolean);
    const existing = new Set(D.entrants.map((e) => e.name));
    const dup = names.filter((x) => existing.has(x));
    ta.value = '';
    A.addEntrants(names, D.entrants, round('prelim').groupSize)
      .then((n) => toast(`已新增 ${n} 位${dup.length ? `（${dup.join('、')} 跟現有選手同名，請確認不是重複）` : ''}`))
      .catch((e) => { const t = $('#newNames'); if (t && !t.value) t.value = text; toast(errText(e), 'err'); });
    return;
  }

  // 評審
  if (d.tj) { const j = D.judges.find((x) => x.id === d.tj); act(() => A.setJudgeActive(j.id, !j.active), `已${j.active ? '停用' : '啟用'} ${j.displayName}`); return; }
  if (d.pw) { S.pwFor = S.pwFor === d.pw ? null : d.pw; render(); return; }
  if (d.pwsave) {
    const id = d.pwsave;
    const oldPw = $('#pw-old').value;
    const newPw = $('#pw-new').value;
    busy(async () => { await A.changePassword(id, oldPw, newPw); S.pwFor = null; toast('密碼已更新'); });
    return;
  }
  if ('genpw' in d) { $('#jpw').value = genPassword(); return; }
  if ('create' in d) {
    const name = $('#jname').value;
    const pw = $('#jpw').value;
    busy(async () => {
      const r = await A.createJudge(name, pw);
      S.secret = { name: name.trim(), pw, note: r.note };
      $('#jname').value = '';
      $('#jpw').value = '';
      toast(`已建立 ${name.trim()}`);
    });
    return;
  }

  // 設定
  if (d.setround) { S.setRound = d.setround; S.clearText = ''; render(); return; }
  if (d.stp) {
    const [k, dir] = d.stp.split(':');
    const v = Number(dir);
    if (k[0] === 'w') {
      const i = Number(k.slice(1));
      editItems((items) => { items[i].weight = Math.min(5, Math.max(0.5, items[i].weight + v * 0.5)); });
    } else if (k === 'trim') {
      act(() => A.updateRound(S.setRound, { trimCount: Math.min(5, Math.max(0, (round(S.setRound).trimCount ?? 0) + v)) }));
    } else if (k === 'adv') {
      S.picks = null;
      act(() => A.updateRound('prelim', { advanceCount: Math.min(20, Math.max(1, (round('prelim').advanceCount ?? 5) + v)) }));
    } else if (k === 'cm') {
      act(() => A.updateSettings({ commentMaxLength: Math.min(500, Math.max(50, settings().commentMaxLength + v * 50)) }));
    }
    return;
  }
  if (d.mv) { const [i, dir] = d.mv.split(':').map(Number); editItems((items) => { [items[i], items[i + dir]] = [items[i + dir], items[i]]; }); return; }
  if (d.delitem) { editItems((items) => { items.splice(Number(d.delitem), 1); }); return; }
  if ('additem' in d) { editItems((items) => { items.push({ id: newItemId(items), name: '新項目', weight: 1 }); }); return; }
  if ('copyitems' in d) {
    editItems(() => {
      const items = round('prelim').items.map((it) => ({ ...it }));
      if (!items.some((it) => it.id === PRESENCE_ITEM.id)) items.push({ ...PRESENCE_ITEM });
      return items;
    });
    return;
  }
  if ('clear' in d) {
    const id = S.setRound;
    const name = round(id).name;
    const input = $('#clear-confirm');
    if (input) input.value = '';
    S.clearText = '';
    act(() => A.clearRound(id, round(id)), (n) => `已清空 ${n} 筆分數，${name}回到準備中`);
    render();
    return;
  }

  // 公布、匯出
  if (d.unpub) { act(() => (d.unpub === 'prelim' ? A.unpublishPrelim(round('final')) : A.unpublishFinal()), '已取消公布'); return; }
  if (d.csv) download(d.csv);
});

main.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.dataset.pick) {
    const s = new Set(picksNow());
    if (t.checked) s.add(t.dataset.pick);
    else s.delete(t.dataset.pick);
    S.picks = s;
    render();
  } else if (t.dataset.iname != null) {
    const i = Number(t.dataset.iname);
    const name = t.value.trim();
    if (!name) { t.value = round(S.setRound).items[i].name; toast('項目名稱不能空白', 'err'); return; }
    editItems((items) => { items[i].name = name; });
  } else if (t.id === 'cn') {
    act(() => A.updateSettings({ contestName: t.value.trim() || DEFAULT_SETTINGS.contestName }), '已更新比賽名稱');
  }
});
// 確認框打字時不重畫整頁（會打斷輸入法），只切換按鈕能不能按
function syncConfirm(t) {
  if (t.id === 'clear-confirm') {
    S.clearText = t.value;
    const b = main.querySelector('[data-clear]');
    if (b) b.disabled = !canClear();
  } else if (t.id === 'delall-confirm') {
    S.delAllText = t.value;
    const b = main.querySelector('[data-delall]');
    if (b) b.disabled = !canDelAll();
  }
}
main.addEventListener('input', (ev) => syncConfirm(ev.target));
main.addEventListener('compositionstart', () => { composing = true; });
main.addEventListener('compositionend', (ev) => {
  composing = false;
  syncConfirm(ev.target);
  if (pending) { pending = false; schedule(); }
});
// 按 Enter 送出。輸入法選字按的 Enter 不算（isComposing／keyCode 229），不然中文打到一半就存了
const ENTER_TO = { 'pw-old': '[data-pwsave]', 'pw-new': '[data-pwsave]', jname: '[data-create]', jpw: '[data-create]' };
main.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' || ev.isComposing || ev.keyCode === 229) return;
  const id = ev.target.id ?? '';
  const sel = id.startsWith('rn-') ? `[data-rnsave="${id.slice(3)}"]` : ENTER_TO[id];
  if (!sel) return;
  ev.preventDefault();
  main.querySelector(sel)?.click();
});

// ---------- 開始 ----------
const unsubs = [];
function listen() {
  const fail = (what) => (e) => toast(`讀不到${what}：${errText(e)}`, 'err');
  const mark = (k) => { D.ready.add(k); schedule(); };
  unsubs.push(
    onSnapshot(doc(db, 'config', 'settings'), (s) => { D.settings = s.exists() ? s.data() : null; mark('settings'); }, fail('設定')),
    onSnapshot(collection(db, 'rounds'), (qs) => { D.rounds = Object.fromEntries(qs.docs.map((x) => [x.id, x.data()])); mark('rounds'); }, fail('輪次')),
    onSnapshot(collection(db, 'entrants'), (qs) => { D.entrants = qs.docs.map((x) => ({ id: x.id, ...x.data() })); mark('entrants'); }, fail('選手')),
    onSnapshot(collection(db, 'judges'), (qs) => {
      D.judges = qs.docs.map((x) => ({ id: x.id, ...x.data() })).sort((a, b) => String(a.displayName).localeCompare(String(b.displayName), 'zh-Hant'));
      mark('judges');
    }, fail('評審')),
    ...['prelim', 'final'].map((id) => onSnapshot(collection(db, 'rounds', id, 'scores'), (qs) => { D.scores[id] = qs.docs.map((x) => ({ id: x.id, ...x.data() })); schedule(); }, fail('分數'))),
  );
}
/** 停止所有即時監聽（登出前先停，才不會跳出「讀不到…」；測試結束時也要停） */
export function stopListening() {
  while (unsubs.length) unsubs.pop()();
}

await requireRole('admin');
listen();
render();
A.ensureDefaults()
  .then((made) => { if (made.length) toast('第一次使用：已建立預設設定（初賽 6 項、決賽 7 項）'); })
  .catch((e) => toast(`建立預設設定失敗：${errText(e)}`, 'err'));
