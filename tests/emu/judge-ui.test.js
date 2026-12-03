// 評審打分頁的畫面測試：jsdom 載入 judge.html、跑 js/judge.js（接模擬器），用中文名字的評審帳號
// 實際拖滑桿、按 − ＋、送出、修改、遇到鎖定。跑法：npm run test:emu
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
import { deleteApp } from 'firebase/app';
import { createUserWithEmailAndPassword } from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, setLogLevel, terminate } from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import * as fb from '../fixtures/firebase-emu.js';
import { toEmail, accountId } from '../../js/accounts.js';
import { defaultRound, openPatch, DEFAULT_SETTINGS } from '../../js/admin-core.js';

setLogLevel('silent');
const JUDGE = '陳宥任';
const JID = accountId(JUDGE);
let env;
let w;
let page;
const scrolled = []; // jsdom 沒有 scrollIntoView：自己記下捲到哪個元素
const q = (s) => w.document.querySelector(s);
const qa = (s) => [...w.document.querySelectorAll(s)];
const screen = () => q('#main').textContent;
const toastText = () => (q('#toast').hidden ? '' : q('#toast').textContent);
function click(el, what = '按鈕') {
  assert.ok(el, `找不到${what}`);
  assert.equal(el.disabled, false, `${what}是停用的`);
  el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
}
async function waitFor(fn, what, ms = 10000) {
  const t0 = Date.now();
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`等不到：${what}\n畫面：${screen().slice(0, 400)}\n提示：${toastText()}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
// withSecurityRulesDisabled 不會把 callback 的回傳值傳回來，要自己帶出來
async function admin(fn) {
  let out;
  await env.withSecurityRulesDisabled(async (ctx) => { out = await fn(ctx.firestore()); });
  return out;
}
const scoreDoc = (eid) => admin(async (db) => (await getDoc(doc(db, 'rounds', 'prelim', 'scores', `${eid}_${JID}`))).data());
const slider = (i) => qa('.it input[type=range]')[i];
function drag(i, v) {
  const s = slider(i);
  s.value = String(v);
  s.dispatchEvent(new w.Event('input', { bubbles: true }));
}
const go = () => q('#go');

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-pourover', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
  await env.clearFirestore();
  await fetch(`${fb.AUTH_URL}/emulator/v1/projects/demo-pourover/accounts`, { method: 'DELETE' });
  const cred = await createUserWithEmailAndPassword(fb.auth, toEmail(JUDGE), 'judge-pass');
  await admin(async (db) => {
    await setDoc(doc(db, 'judges', JID), { displayName: JUDGE, uid: cred.user.uid, active: true });
    await setDoc(doc(db, 'rounds', 'prelim'), defaultRound('prelim'));
    await setDoc(doc(db, 'rounds', 'final'), defaultRound('final'));
    const es = [['甲', 1, 1], ['乙', 1, 2], ['丙', 2, 1], ['丁', 2, 2], ['戊', 2, 3]];
    for (const [i, [name, group, no]] of es.entries()) {
      await setDoc(doc(db, 'entrants', `e${i}`), { name, status: name === '戊' ? 'withdrawn' : 'active', cups: { prelim: { group, no } } });
    }
  });
  const dom = new JSDOM(readFileSync('judge.html', 'utf8'), { url: 'http://localhost/judge.html', virtualConsole: new VirtualConsole() });
  w = dom.window;
  globalThis.document = w.document;
  globalThis.localStorage = w.localStorage;
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  w.Element.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this); };
  page = await import('../../js/judge.js');
});

after(async () => {
  page?.stopListening();
  await terminate(fb.db).catch(() => {});
  await deleteApp(fb.app).catch(() => {});
  w?.close();
  delete globalThis.localStorage;
  await env?.cleanup();
});

// 列表順序固定：1-1 甲、1-2 乙、2-1 丙、2-2 丁、2-3 戊（棄權）
const ROW = { 甲: 0, 乙: 1, 丙: 2, 丁: 3, 戊: 4 };
const curGroup = () => q('.grp.cur')?.textContent;

test('還沒開放：顯示等待開始；開放後自動出現選手列表，組別照順序、標出目前這組', async () => {
  await waitFor(() => screen().includes('等待開始'), '等待開始');
  await admin((db) => updateDoc(doc(db, 'rounds', 'prelim'), { ...openPatch(defaultRound('prelim'), DEFAULT_SETTINGS), currentGroup: 2 }));
  await waitFor(() => qa('.row').length === 5, '5 位選手');
  assert.deepEqual(qa('.grp').map((g) => g.textContent), ['第 1 組', '第 2 組現在這組'], '目前這組不搬到最上面');
  assert.deepEqual(qa('.row .cupb').map((c) => c.textContent), ['1-1', '1-2', '2-1', '2-2', '2-3']);
  assert.equal(qa('.row')[ROW.戊].disabled, true, '棄權的不能點');
  assert.match(screen(), /已評 0 \/ 4/);
  assert.match(screen(), new RegExp(`登入：${JUDGE}`));
  await waitFor(() => scrolled.at(-1)?.matches('.grp.cur'), '一打開就捲到現在這組（第 2 組）');
});

test('管理員切換目前組別 → 評審的列表馬上標到新的組（順序不動）；打分頁上方提示', async () => {
  await admin((db) => updateDoc(doc(db, 'rounds', 'prelim'), { currentGroup: 1 }));
  await waitFor(() => curGroup() === '第 1 組現在這組', '標到第 1 組');
  assert.deepEqual(qa('.row .cupb').map((c) => c.textContent), ['1-1', '1-2', '2-1', '2-2', '2-3'], '順序沒變');
  click(qa('.row')[ROW.甲], '進 1-1 打分頁');
  await waitFor(() => qa('.it').length === 6, '打分頁');
  assert.equal(q('#banner').hidden, true, '評的就是目前這組，不用提示');
  await admin((db) => updateDoc(doc(db, 'rounds', 'prelim'), { currentGroup: 2 }));
  await waitFor(() => /現在輪到 第 2 組/.test(q('#banner')?.textContent ?? '') && !q('#banner').hidden, '打分頁提示換組了');
  click(q('#banner [data-back]'), '提示上的回列表');
  await waitFor(() => curGroup() === '第 2 組現在這組', '回列表標到第 2 組');
});

test('打分：沒填完不能送；拖滑桿、按 ＋ 從 7 開始；送出後顯示已送出', async () => {
  click(qa('.row')[ROW.丙], '2-1 丙');
  await waitFor(() => qa('.it').length === 6, '6 個項目');
  assert.equal(q('.nm').textContent, '丙');
  assert.equal(go().textContent, '還有 6 項沒填');
  assert.equal(go().disabled, true);
  for (let i = 0; i < 5; i++) drag(i, 8);
  assert.equal(go().textContent, '還有 1 項沒填');
  click(qa('.it')[5].querySelector('[data-d="0.5"]'), '尾韻 +');
  assert.equal(qa('.it .iv')[5].textContent, '7.0');
  click(qa('.it')[5].querySelector('[data-d="0.5"]'), '尾韻 +');
  assert.equal(q('#tot').textContent, '47.5');
  const cm = q('#cm');
  cm.value = '柑橘調很明亮';
  cm.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(q('#cnt').textContent, '6 / 200');
  assert.equal(go().textContent, '送出分數');
  click(go(), '送出分數');
  const d = await waitFor(() => scoreDoc('e2'), '分數寫進資料庫');
  assert.deepEqual([d.scores.aroma, d.scores.aftertaste, d.comment, d.judgeId], [8, 7.5, '柑橘調很明亮', JID]);
  await waitFor(() => go().textContent === '已送出 ✓' && /已送出/.test(q('#state').textContent), '已送出');
});

test('回列表看到 ✓ 總分；再進去修改 → 送出修改，createdAt 不變', async () => {
  click(q('[data-back]'), '回選手列表');
  await waitFor(() => qa('.rs')[ROW.丙].textContent === '✓ 47.5', '列表顯示 ✓ 47.5');
  assert.match(screen(), /已評 1 \/ 4/);
  const before2 = await scoreDoc('e2');
  click(qa('.row')[ROW.丙], '2-1 丙');
  await waitFor(() => slider(0) && slider(0).value === '8', '帶出已送出的分數');
  assert.equal(q('#cm').value, '柑橘調很明亮');
  click(qa('.it')[0].querySelector('[data-d="-0.5"]'), '香氣 −');
  assert.equal(go().textContent, '送出修改');
  assert.match(q('#state').textContent, /有修改還沒送出/);
  click(q('[data-back]'), '先回列表');
  await waitFor(() => qa('.rs')[ROW.丙].textContent === '有修改未送出', '列表提醒有修改未送出');
  click(qa('.row')[ROW.丙], '再進去');
  await waitFor(() => go()?.textContent === '送出修改', '修改還在（草稿）');
  click(go(), '送出修改');
  await waitFor(async () => (await scoreDoc('e2')).scores.aroma === 7.5, '修改寫進資料庫');
  const after2 = await scoreDoc('e2');
  assert.equal(after2.createdAt.toMillis(), before2.createdAt.toMillis());
  await waitFor(() => go().textContent === '已送出 ✓', '已送出');
});

test('手機返回鍵回列表並捲到剛評的人；提示條回列表捲到現在這組；沒填的滑桿點中間 = 5 分；有沒送出的就登出會提醒', async () => {
  // 現在停在 2-1 丙的打分頁（點進來時多了一筆瀏覽紀錄）
  assert.equal(w.history.state?.judgeView, 'score');
  w.history.back(); // 手機的返回鍵
  await waitFor(() => qa('.row').length === 5, '返回鍵回到列表');
  assert.equal(scrolled.at(-1)?.dataset.pick, 'e2', '捲到剛剛評的丙');
  click(qa('.row')[ROW.甲], '1-1 甲');
  await waitFor(() => qa('.it').length === 6, '甲的打分頁');
  // 目前是第 2 組、甲在第 1 組 → 有提示條
  await waitFor(() => !q('#banner').hidden, '現在輪到第 2 組的提示');
  // 沒填過的滑桿停在正中間：直接點（值沒變、沒有 input 事件）也要算 5 分
  slider(0).dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.equal(qa('.it .iv')[0].textContent, '5.0');
  assert.equal(go().textContent, '還有 5 項沒填');
  click(q('#banner [data-back]'), '提示條的回列表');
  await waitFor(() => qa('.row').length === 5, '回列表');
  assert.ok(scrolled.at(-1)?.matches('.grp.cur'), '捲到現在這組');
  assert.equal(qa('.rs')[ROW.甲].textContent, '未送出');
  let asked = '';
  w.confirm = (msg) => { asked = msg; return false; };
  click(q('[data-logout]'), '登出');
  assert.match(asked, /還有 1 位的分數還沒送到伺服器/);
  assert.equal(qa('.row').length, 5, '按取消就不登出');
});

test('打到一半被鎖定 → 送出失敗、清楚提示；畫面變成只能看', async () => {
  await waitFor(() => qa('.row').length === 5, '列表（上一段停在列表）');
  click(qa('.row')[ROW.丁], '2-2 丁');
  await waitFor(() => qa('.it').length === 6, '打分頁');
  for (let i = 0; i < 6; i++) drag(i, 9);
  await admin((db) => updateDoc(doc(db, 'rounds', 'prelim'), { status: 'locked' }));
  await waitFor(() => go().textContent === '評分已鎖定' && slider(0).disabled, '畫面變成鎖定');
  assert.match(screen(), /評分已鎖定，只能看/);
  click(q('[data-back]'), '回列表');
  await waitFor(() => /評分已鎖定，只能看自己打過的分數/.test(screen()), '列表顯示已鎖定');
  assert.equal(qa('.rs')[ROW.丁].textContent, '未送出', '沒送出的草稿還留著');
  assert.equal(await scoreDoc('e3'), undefined);
});

test('鎖定前一刻送出、伺服器拒絕 → 顯示送出失敗', async () => {
  await admin((db) => updateDoc(doc(db, 'rounds', 'prelim'), { status: 'open' }));
  await waitFor(() => !/評分已鎖定/.test(screen()), '重新開放');
  click(qa('.row')[ROW.丁], '2-2 丁');
  await waitFor(() => go()?.textContent === '送出分數', '草稿還在，可以送');
  await admin((db) => setDoc(doc(db, 'judges', JID), { active: false }, { merge: true })); // 伺服器拒絕、但畫面還沒收到鎖定
  click(go(), '送出分數');
  await waitFor(() => /送出失敗/.test(q('#state').textContent), '送出失敗', 15000);
  assert.match(toastText(), /請找管理員/);
  assert.equal(await scoreDoc('e3'), undefined);
});
