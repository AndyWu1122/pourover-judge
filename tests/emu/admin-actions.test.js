// 管理頁的寫入動作，在模擬器（Auth＋Firestore＋正式的安全規則）裡從頭跑一遍比賽流程
// 跑法：npm run test:emu（會用 tests/loader 把 gstatic 網址換成 npm 的 firebase）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initializeApp, deleteApp } from 'firebase/app';
import { initializeAuth, inMemoryPersistence, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import {
  initializeFirestore, connectFirestoreEmulator, doc, getDoc, getDocs, collection, setDoc, updateDoc, serverTimestamp, setLogLevel,
} from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { makeActions } from '../../js/admin-actions.js';
import { accountId, toEmail } from '../../js/accounts.js';
import { rankRound, cupLabel } from '../../js/scoring.js';
import { DEFAULT_SETTINGS } from '../../js/admin-core.js';

setLogLevel('silent');
const PROJECT = 'demo-pourover';
const [fsHost, fsPort] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8085').split(':');
const AUTH_URL = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'}`;
const config = { apiKey: 'demo-key', authDomain: `${PROJECT}.firebaseapp.com`, projectId: PROJECT };
const connectAuth = (auth) => connectAuthEmulator(auth, AUTH_URL, { disableWarnings: true });

const apps = [];
let n = 0;
function client() {
  const app = initializeApp(config, `client-${n++}`);
  apps.push(app);
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuth(auth);
  const db = initializeFirestore(app, {});
  connectFirestoreEmulator(db, fsHost, Number(fsPort));
  return { auth, db };
}

let env;
let admin;
let A;
const JUDGE = '陳宥任';
const get = async (...p) => (await getDoc(doc(admin.db, ...p))).data();
const entrants = async () => (await getDocs(collection(admin.db, 'entrants'))).docs.map((d) => ({ id: d.id, ...d.data() }));
const scoreDocs = async (r) => (await getDocs(collection(admin.db, 'rounds', r, 'scores'))).docs.map((d) => d.data());
const scoreOf = (round, entrantId, judgeId, v = 8) => ({
  entrantId, judgeId, scores: Object.fromEntries(round.itemIds.map((k) => [k, v])), comment: '好喝',
  createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
});
async function judgeClient(password) {
  const c = client();
  await signInWithEmailAndPassword(c.auth, toEmail(JUDGE), password);
  return c;
}

before(async () => {
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
  await env.clearFirestore();
  await fetch(`${AUTH_URL}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
});
after(async () => {
  for (const app of apps) await deleteApp(app).catch(() => {});
  await env?.cleanup();
});

test('管理員第一次進來：建立預設設定，第二次不重建', async () => {
  admin = client();
  const cred = await createUserWithEmailAndPassword(admin.auth, 'andy@example.com', 'admin-pass');
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'admins', cred.user.uid), { name: 'Andy' }));
  A = makeActions({ db: admin.db, firebaseConfig: config, connectAuth });
  assert.deepEqual(await A.ensureDefaults(), ['settings', 'prelim', 'final']);
  assert.deepEqual(await A.ensureDefaults(), []);
  assert.equal((await get('rounds', 'prelim')).advanceCount, 5);
  assert.equal((await get('rounds', 'final')).items.at(-1).name, '台風');
  assert.equal((await get('config', 'settings')).contestName, DEFAULT_SETTINGS.contestName);
});

test('新增選手（空白行略過）、接著排、抽籤、換位', async () => {
  assert.equal(await A.addEntrants(['甲', '乙', ' ', '丙', '丁', '戊'], [], 3), 5);
  await A.addEntrants(['己', '庚'], await entrants(), 3);
  let es = await entrants();
  assert.deepEqual(es.map((e) => cupLabel(e.cups.prelim)).sort(), ['1-1', '1-2', '1-3', '2-1', '2-2', '2-3', '3-1']);
  let s = 11;
  await A.drawSlots('prelim', es, 3, () => (s = (s * 16807) % 2147483647) / 2147483647);
  es = await entrants();
  assert.deepEqual(es.map((e) => cupLabel(e.cups.prelim)).sort(), ['1-1', '1-2', '1-3', '2-1', '2-2', '2-3', '3-1']);
  const [a, b] = es;
  await A.swapEntrants('prelim', a, b);
  const after2 = new Map((await entrants()).map((e) => [e.id, e.cups.prelim]));
  assert.deepEqual(after2.get(a.id), b.cups.prelim);
  assert.deepEqual(after2.get(b.id), a.cups.prelim);
  await A.renameEntrant(a.id, '  甲改  ');
  assert.equal((await get('entrants', a.id)).name, '甲改');
  await assert.rejects(A.renameEntrant(a.id, '  '), /空白/);
});

test('用中文名字建評審帳號 → 評審真的登得進去、讀得到選手；管理員沒被登出', async () => {
  const { id, note } = await A.createJudge(JUDGE, 'judge-pass1');
  assert.equal(id, accountId(JUDGE));
  assert.equal(note, '');
  const j = await get('judges', id);
  assert.deepEqual([j.displayName, j.active], [JUDGE, true]);
  const jc = await judgeClient('judge-pass1');
  assert.equal(jc.auth.currentUser.uid, j.uid);
  assert.equal((await getDocs(collection(jc.db, 'entrants'))).size, 7);
  assert.equal(admin.auth.currentUser.email, 'andy@example.com');
});

test('同名再建：密碼對 → 加回名單；密碼錯、名字或密碼不合法 → 清楚的錯誤', async () => {
  await assert.rejects(A.createJudge(JUDGE, 'wrong-pass'), /密碼不對/);
  const again = await A.createJudge(` 陳 宥任 `, 'judge-pass1');
  assert.match(again.note, /加回/);
  await assert.rejects(A.createJudge('a@b', 'xxxxxx'), /@/);
  await assert.rejects(A.createJudge('王小明', '123'), /至少 6/);
  await assert.rejects(A.createJudge('', 'xxxxxx'), /請輸入/);
});

test('改密碼：舊密碼錯不能改；改完新密碼能登入、舊的不行', async () => {
  const id = accountId(JUDGE);
  await assert.rejects(A.changePassword(id, 'nope-nope', 'newpass1'), /舊密碼不對/);
  await assert.rejects(A.changePassword(id, 'judge-pass1', '123'), /至少 6/);
  await A.changePassword(id, 'judge-pass1', 'newpass1');
  await judgeClient('newpass1');
  await assert.rejects(judgeClient('judge-pass1'));
});

test('停用評審 → 讀不到資料；再啟用就恢復', async () => {
  const id = accountId(JUDGE);
  const jc = await judgeClient('newpass1');
  await A.setJudgeActive(id, false);
  await assert.rejects(getDocs(collection(jc.db, 'entrants')));
  await A.setJudgeActive(id, true);
  assert.equal((await getDocs(collection(jc.db, 'entrants'))).size, 7);
});

test('開放初賽 → 評審送得出分數；鎖定後改不了；重新開放又可以', async () => {
  let p = await get('rounds', 'prelim');
  await assert.rejects(A.openRound('prelim', p, DEFAULT_SETTINGS, { hasEntrants: false }), /還沒有選手/);
  await A.openRound('prelim', p, DEFAULT_SETTINGS, { hasEntrants: true });
  p = await get('rounds', 'prelim');
  assert.deepEqual([p.status, p.itemIds.length, p.allowedScores.length, p.commentMaxLength, p.currentGroup], ['open', 6, 21, 200, 1]);
  const jid = accountId(JUDGE);
  const jc = await judgeClient('newpass1');
  const es = (await entrants()).sort((a, b) => a.cups.prelim.group - b.cups.prelim.group || a.cups.prelim.no - b.cups.prelim.no);
  for (const [i, e] of es.entries()) await setDoc(doc(jc.db, 'rounds', 'prelim', 'scores', `${e.id}_${jid}`), scoreOf(p, e.id, jid, 9 - i * 0.5));
  await A.updateRound('prelim', { currentGroup: 3 });
  await A.lockRound('prelim');
  const ref = doc(jc.db, 'rounds', 'prelim', 'scores', `${es[0].id}_${jid}`);
  await assert.rejects(updateDoc(ref, { comment: '鎖定後改', updatedAt: serverTimestamp() }));
  await A.openRound('prelim', await get('rounds', 'prelim'), DEFAULT_SETTINGS, { hasEntrants: true });
  await updateDoc(ref, { comment: '重新開放後改', updatedAt: serverTimestamp() });
  await A.lockRound('prelim');
  assert.equal((await scoreDocs('prelim')).length, 7);
});

test('公布晉級名單 → 決賽號碼照名次、觀眾讀得到名字（沒有分數）；取消再改名單', async () => {
  const p = await get('rounds', 'prelim');
  let es = await entrants();
  const rows = rankRound({ roundId: 'prelim', round: p, entrants: es, scoreDocs: await scoreDocs('prelim') });
  const top3 = rows.slice(0, 3).map((r) => r.entrantId);
  await A.publishPrelim({ contestName: '測試大賽', rows, picks: top3, entrants: es, finalRound: await get('rounds', 'final') });
  const viewer = client();
  const pub = (await getDoc(doc(viewer.db, 'public', 'prelim'))).data();
  assert.deepEqual([...pub.advancers].sort(), rows.slice(0, 3).map((r) => r.name).sort());
  assert.equal(JSON.stringify(pub).includes('score'), false, '初賽不公開分數');
  es = await entrants();
  const fin = top3.map((id) => es.find((e) => e.id === id).cups.final.no);
  assert.deepEqual(fin, [1, 2, 3], '第 1 名 1 號、第 2 名 2 號…');
  assert.equal(es.filter((e) => e.advanced).length, 3);
  assert.equal((await get('rounds', 'prelim')).published, true);
  await assert.rejects(A.openRound('prelim', await get('rounds', 'prelim'), DEFAULT_SETTINGS, { hasEntrants: true }), /先取消公布/);

  await A.unpublishPrelim(await get('rounds', 'final'));
  assert.equal((await getDoc(doc(viewer.db, 'public', 'prelim'))).exists(), false);
  const top2 = top3.slice(0, 2);
  await A.publishPrelim({ contestName: '測試大賽', rows, picks: top2, entrants: await entrants(), finalRound: await get('rounds', 'final') });
  es = await entrants();
  assert.equal(es.find((e) => e.id === top3[2]).cups.final, undefined, '被拿掉的人沒有決賽號碼了');
  assert.deepEqual(top2.map((id) => es.find((e) => e.id === id).cups.final.no), [1, 2], '留下的人號碼不變');
});

test('決賽：開放（7 項）→ 評分 → 鎖定 → 公布完整排名；決賽開始後不能改初賽名單', async () => {
  let f = await get('rounds', 'final');
  const es = (await entrants()).filter((e) => e.cups.final);
  await A.openRound('final', f, DEFAULT_SETTINGS, { hasEntrants: es.length > 0 });
  f = await get('rounds', 'final');
  assert.deepEqual([f.status, f.itemIds.length, f.currentGroup], ['open', 7, null]);
  await assert.rejects(A.unpublishPrelim(f), /決賽已經開始/);
  const jid = accountId(JUDGE);
  const jc = await judgeClient('newpass1');
  for (const e of es) await setDoc(doc(jc.db, 'rounds', 'final', 'scores', `${e.id}_${jid}`), scoreOf(f, e.id, jid, e.cups.final.no === 1 ? 9 : 7.5));
  await A.lockRound('final');
  f = await get('rounds', 'final');
  const rows = rankRound({ roundId: 'final', round: f, entrants: await entrants(), scoreDocs: await scoreDocs('final') });
  await A.publishFinal({ contestName: '測試大賽', round: f, rows });
  const pub = (await getDoc(doc(client().db, 'public', 'final'))).data();
  assert.deepEqual(pub.rows.map((r) => [r.rank, r.score]), [[1, 63], [2, 52.5]]);
  assert.equal(pub.items.length, 7);
  await A.unpublishFinal();
  assert.equal((await get('rounds', 'final')).published, false);
});

test('清空本輪分數 → 回到準備中；已公布的要先取消', async () => {
  await assert.rejects(A.clearRound('prelim', await get('rounds', 'prelim')), /先取消公布/);
  await A.updateRound('final', { published: false });
  assert.equal(await A.clearRound('final', await get('rounds', 'final')), 2);
  assert.equal((await scoreDocs('final')).length, 0);
  assert.equal((await get('rounds', 'final')).status, 'setup');
});

test('刪除全部選手：還有輪次不是準備中就擋；都清空後一次刪光', async () => {
  // 上一段：初賽已公布（鎖定），決賽清空了
  await assert.rejects(A.deleteAllEntrants(), /初賽不是「準備中」/);
  assert.ok((await entrants()).length > 0, '被擋的時候一位都不能刪');
  await A.unpublishPrelim(await get('rounds', 'final'));
  await A.clearRound('prelim', await get('rounds', 'prelim'));
  const n = (await entrants()).length;
  assert.equal(await A.deleteAllEntrants(), n);
  assert.equal((await entrants()).length, 0);
});
