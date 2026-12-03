// 管理頁的畫面測試：用 jsdom 載入 admin.html、跑 js/admin.js（接模擬器），真的去點按鈕，
// 從新增選手一路做到公布、匯出 CSV。跑法：npm run test:emu
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
import { initializeApp, deleteApp } from 'firebase/app';
import { initializeAuth, inMemoryPersistence, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import {
  initializeFirestore, connectFirestoreEmulator, doc, getDoc, getDocs, setDoc, collection, serverTimestamp, setLogLevel, terminate,
} from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import * as fb from '../fixtures/firebase-emu.js';
import { toEmail, accountId } from '../../js/accounts.js';

setLogLevel('silent');
let env;
let w;
let judgeApp;
let adminPage;
const q = (s) => w.document.querySelector(s);
const qa = (s) => [...w.document.querySelectorAll(s)];
const screen = () => q('#main').textContent;
const toastText = () => (q('#toast').hidden ? '' : q('#toast').textContent);
function click(el, what = '按鈕') {
  assert.ok(el, `找不到${what}`);
  assert.equal(el.disabled, false, `${what}是停用的`);
  el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
}
const fire = (el, type) => el.dispatchEvent(new w.Event(type, { bubbles: true }));
const nav = (v) => click(q(`.side [data-view="${v}"]`), `選單 ${v}`);
async function waitFor(fn, what, ms = 10000) {
  const t0 = Date.now();
  for (;;) {
    let v;
    try { v = fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`等不到：${what}\n畫面：${screen().slice(0, 400)}\n提示：${toastText()}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
const prelim = async () => (await getDoc(doc(fb.db, 'rounds', 'prelim'))).data();

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-pourover', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
  await env.clearFirestore();
  await fetch(`${fb.AUTH_URL}/emulator/v1/projects/demo-pourover/accounts`, { method: 'DELETE' });
  const cred = await createUserWithEmailAndPassword(fb.auth, 'andy@example.com', 'admin-pass');
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'admins', cred.user.uid), { name: 'Andy' }));
  const dom = new JSDOM(readFileSync('admin.html', 'utf8'), { virtualConsole: new VirtualConsole() });
  w = dom.window;
  globalThis.document = w.document;
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  adminPage = await import('../../js/admin.js'); // 會等 requireRole('admin')，管理員已經登入
});

after(async () => {
  // 先取消監聽再關連線：直接關的話模擬器會記著已關掉的監聽，下一個測試清空資料時回 500
  adminPage?.stopListening();
  if (judgeApp) await deleteApp(judgeApp).catch(() => {});
  await terminate(fb.db).catch(() => {});
  await deleteApp(fb.app).catch(() => {});
  w?.close();
  await env?.cleanup();
});

test('第一次進來：自動建預設設定、顯示比賽進行', async () => {
  await waitFor(() => screen().includes('還沒有選手'), '「還沒有選手」');
  await waitFor(() => /預設設定/.test(toastText()), '建立預設設定的提示');
  assert.equal(q('#cname').textContent, '成大咖啡社初階班手沖大賽');
  assert.equal(q('.pill').textContent, '準備中');
});

test('選手：貼上新增、抽籤、換位、改名、棄權', async () => {
  nav('entrants');
  await waitFor(() => q('#newNames'), '新增選手的輸入框');
  q('#newNames').value = '甲\n乙\n\n丙\n丁\n戊\n己\n庚';
  click(q('[data-addnames]'), '新增');
  await waitFor(() => qa('.erow').length === 7, '7 位選手');
  assert.deepEqual(qa('.grp').map((g) => g.textContent), ['第 1 組', '第 2 組', '第 3 組']);
  assert.equal(q('#newNames').value, '', '新增後輸入框清空');
  click(q('[data-ask="shuffle"]'), '抽籤');
  click(q('[data-yes]'), '確定抽籤');
  await waitFor(() => /已重新抽籤/.test(toastText()), '抽籤完成');
  const before2 = qa('.erow .nm').map((x) => x.textContent);
  click(qa('[data-swap]')[0], '換位 1');
  click(qa('[data-swap]')[1], '換位 2');
  await waitFor(() => { const n = qa('.erow .nm').map((x) => x.textContent); return n[0] === before2[1] && n[1] === before2[0]; }, '互換');
  click(qa('[data-rename]')[0], '改名');
  const input = await waitFor(() => q('.erow input.in'), '改名輸入框');
  input.value = '甲改';
  const enter = (el, isComposing) => el.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true }));
  enter(input, true); // 輸入法選字的 Enter：不能存
  assert.ok(q('.erow input.in'), '選字的 Enter 不會存');
  enter(input, false);
  await waitFor(() => qa('.erow .nm').some((x) => x.textContent === '甲改'), '改名完成');
  click(qa('[data-wd]')[6], '棄權');
  await waitFor(() => qa('.erow.wd').length === 1, '1 位棄權');
  click(qa('[data-wd]')[6], '復原');
  await waitFor(() => qa('.erow.wd').length === 0, '復原');
});

test('評審：用中文名字建帳號（隨機密碼），只顯示一次', async () => {
  nav('judges');
  await waitFor(() => q('#jname'), '評審表單');
  q('#jname').value = '陳宥任';
  click(q('[data-genpw]'), '隨機產生');
  const pw = q('#jpw').value;
  assert.equal(pw.length, 8);
  q('#jpw').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); // 密碼框按 Enter = 建立帳號
  await waitFor(() => q('.secret'), '建立成功的訊息', 15000);
  assert.ok(q('.secret').textContent.includes(pw));
  await waitFor(() => qa('#main tbody tr').length === 1 && screen().includes('啟用 1 位'), '名單有 1 位');
  assert.equal(q('#jname').value, '');
  nav('live');
  nav('judges');
  assert.equal(q('.secret'), null, '離開再回來就看不到密碼');
  globalThis.__judgePw = pw;
});

test('評分設定：權重、改名、新增、刪除項目都存得進去', async () => {
  nav('settings');
  await waitFor(() => qa('.item').length === 6, '初賽 6 項');
  click(q('[data-stp="w0:1"]'), '香氣權重 +');
  await waitFor(() => q('.head b').textContent === '65', '滿分 65');
  const body = q('#iname-prelim-1');
  body.value = 'BODY';
  fire(body, 'change');
  await waitFor(async () => (await prelim()).items[1].name === 'BODY', '改名寫進資料庫');
  await waitFor(async () => (await prelim()).items[1].name === 'BODY', '改名寫進資料庫');
  click(q('[data-additem]'), '新增項目');
  await waitFor(() => qa('.item').length === 7, '7 項');
  click(q('[data-delitem="6"]'), '刪除第 7 項');
  await waitFor(() => qa('.item').length === 6, '回到 6 項');
  click(q('[data-stp="w0:-1"]'), '香氣權重 −');
  await waitFor(() => q('.head b').textContent === '60', '滿分 60');
  const p = await prelim();
  assert.deepEqual(p.items.map((it) => it.name), ['香氣', 'BODY', '酸值', '甜感', '風味', '尾韻']);
  click(q('[data-setround="final"]'), '切到決賽');
  await waitFor(() => qa('.item').length === 7 && q('#iname-final-6').value === '台風', '決賽 7 項含台風');
});

test('比賽進行：開放 → 評審打分 → 排行即時更新 → 切組 → 鎖定', async () => {
  nav('live');
  click(await waitFor(() => q('[data-ask="open"]'), '開放評分'), '開放評分');
  click(q('[data-yes]'), '確定開放');
  await waitFor(() => q('.pill.open'), '評分中');
  await waitFor(() => qa('.gbtn').length === 3, '3 組');
  assert.equal(q('.gbtn[aria-pressed=true] b').textContent, '第 1 組');

  judgeApp = initializeApp(fb.firebaseConfig, 'judge-ui');
  const jauth = initializeAuth(judgeApp, { persistence: inMemoryPersistence });
  fb.connectAuth(jauth);
  const jdb = initializeFirestore(judgeApp, {});
  connectFirestoreEmulator(jdb, fb.FS_HOST, Number(fb.FS_PORT));
  await signInWithEmailAndPassword(jauth, toEmail('陳宥任'), globalThis.__judgePw);
  const p = await prelim();
  const jid = accountId('陳宥任');
  const first = (await getDocs(collection(fb.db, 'entrants'))).docs.map((d) => ({ id: d.id, ...d.data() })).find((e) => e.cups.prelim.group === 1 && e.cups.prelim.no === 1);
  await setDoc(doc(jdb, 'rounds', 'prelim', 'scores', `${first.id}_${jid}`), {
    entrantId: first.id, judgeId: jid, scores: Object.fromEntries(p.itemIds.map((k) => [k, 8])), comment: '柑橘調,很亮',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  await waitFor(() => qa('#main tbody tr')[0]?.textContent.includes('48.00'), '排行出現 48.00');
  assert.match(qa('#main tbody tr')[0].textContent, /1-1/);
  assert.match(screen(), /1\/1/);

  click(q('[data-g="2"]'), '第 2 組');
  await waitFor(() => q('.gbtn[aria-pressed=true] b')?.textContent === '第 2 組', '目前第 2 組');
  await waitFor(() => /還沒評：1-2、1-3/.test(screen()), '提醒還沒評的杯號');
  assert.equal((await prelim()).currentGroup, 2);

  click(q('[data-ask="lock"]'), '鎖定評分');
  click(q('[data-yes]'), '確定鎖定');
  await waitFor(() => q('.pill.locked'), '已鎖定');
});

test('公布與匯出：公布晉級名單、匯出原始分數 CSV', async () => {
  nav('publish');
  await waitFor(() => qa('[data-pick]').length === 1 && qa('[data-pick]')[0].checked, '1 位可排名、預設勾選');
  click(q('[data-ask="pub-prelim"]'), '公布晉級名單');
  click(q('[data-yes]'), '確定公布');
  await waitFor(() => q('[data-unpub="prelim"]'), '已公布');
  const pub = (await getDoc(doc(fb.db, 'public', 'prelim'))).data();
  assert.equal(pub.advancers.length, 1);

  let blob;
  const orig = URL.createObjectURL;
  URL.createObjectURL = (b) => { blob = b; return 'blob:test'; };
  try {
    click(q('[data-csv="raw"]'), '匯出原始分數');
  } finally {
    URL.createObjectURL = orig;
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], '有 BOM（blob.text() 會自動拿掉 BOM，所以看 byte）');
  const csv = await blob.text();
  assert.match(csv, /陳宥任/);
  assert.match(csv, /計入/);
  assert.match(csv, /"柑橘調,很亮"/);
  assert.equal(screen().includes('沒有權限'), false);
});

test('刪除全部選手：有分數時不能按；清空分數後輸入「全部刪除」才刪', async () => {
  nav('entrants');
  await waitFor(() => q('[data-delall]'), '刪除全部選手的按鈕');
  assert.equal(q('#delall-confirm').disabled, true, '初賽已公布，輸入框停用');
  assert.match(screen(), /初賽不是「準備中」/);
  // 取消公布 → 清空初賽分數
  nav('publish');
  click(await waitFor(() => q('[data-unpub="prelim"]'), '取消公布'), '取消公布');
  await waitFor(() => /已取消公布/.test(toastText()), '取消公布完成');
  nav('settings');
  click(await waitFor(() => q('[data-setround="prelim"]'), '設定頁的初賽'), '設定頁的初賽');
  const cc = await waitFor(() => q('#clear-confirm'), '清空確認框');
  cc.value = '初賽';
  fire(cc, 'input');
  click(await waitFor(() => (q('[data-clear]')?.disabled === false ? q('[data-clear]') : null), '清空按鈕可按'), '清空分數');
  await waitFor(() => /回到準備中/.test(toastText()), '清空完成');
  assert.equal((await prelim()).status, 'setup');
  // 刪除全部
  nav('entrants');
  const input = await waitFor(() => (q('#delall-confirm')?.disabled === false ? q('#delall-confirm') : null), '輸入框可以打字');
  assert.equal(q('[data-delall]').disabled, true, '還沒輸入不能按');
  // 智慧輸入法：組字中不能重畫（框框被換掉，字會斷掉只剩英文）
  fire(input, 'compositionstart');
  input.value = 'quan';
  fire(input, 'input');
  assert.equal(q('#delall-confirm'), input, '打字時框框不能被換掉');
  await setDoc(doc(fb.db, 'config', 'settings'), { contestName: '組字中改名' }, { merge: true });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(q('#delall-confirm'), input, '組字中資料更新也不重畫');
  input.value = '全部';
  fire(input, 'compositionend');
  await waitFor(() => q('#cname').textContent === '組字中改名', '選完字後補畫');
  assert.equal(q('#delall-confirm').value, '全部', '補畫後字還在');
  assert.equal(q('[data-delall]').disabled, true, '打錯字不能按');
  q('#delall-confirm').value = '全部刪除';
  fire(q('#delall-confirm'), 'input');
  assert.equal(q('[data-delall]').disabled, false, '打對就能按');
  click(q('[data-delall]'), '刪除全部選手');
  await waitFor(() => /已刪除 \d+ 位選手/.test(toastText()), '刪除完成');
  await waitFor(() => screen().includes('還沒有選手'), '列表變空');
  assert.equal((await getDocs(collection(fb.db, 'entrants'))).size, 0);
});
