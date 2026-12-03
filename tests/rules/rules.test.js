// 安全規則測試（要在模擬器裡跑：npm run test:rules）
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs,
  serverTimestamp, Timestamp, setLogLevel,
} from 'firebase/firestore';

// 被擋的寫入會印一大堆 PERMISSION_DENIED（那是 assertFails 預期的），關掉免得看起來像出錯
setLogLevel('silent');
import { FAKE_DOMAIN } from '../../js/accounts.js';
import { allowedScores } from '../../js/scoring.js';

const ITEMS = [
  { id: 'aroma', name: '香氣', weight: 1 },
  { id: 'body', name: 'Body', weight: 1 },
  { id: 'acidity', name: '酸值', weight: 1 },
  { id: 'sweetness', name: '甜感', weight: 1 },
  { id: 'flavor', name: '風味', weight: 1 },
  { id: 'aftertaste', name: '尾韻', weight: 1 },
];
const FINAL_ITEMS = [...ITEMS, { id: 'presence', name: '台風', weight: 1 }];
const roundDoc = (name, status, items) => ({
  name, status, items, itemIds: items.map((it) => it.id),
  allowedScores: allowedScores(), commentMaxLength: 200, trimCount: 2,
});
const good = () => ({ aroma: 8, body: 7.5, acidity: 8.5, sweetness: 7, flavor: 8, aftertaste: 7.5 });

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-pourover',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Timestamp.now();
    await setDoc(doc(db, 'admins', 'u-admin'), { name: 'Andy' });
    await setDoc(doc(db, 'config', 'settings'), { contestName: '測試大賽', scoreMin: 0, scoreMax: 10, scoreStep: 0.5, commentMaxLength: 200 });
    await setDoc(doc(db, 'judges', 'judge01'), { displayName: '一號', uid: 'u-j1', active: true });
    await setDoc(doc(db, 'judges', 'judge02'), { displayName: '二號', uid: 'u-j2', active: true });
    await setDoc(doc(db, 'judges', 'judge03'), { displayName: '停用', uid: 'u-j3', active: false });
    await setDoc(doc(db, 'entrants', 'e1'), { name: '甲', status: 'active', cups: { prelim: { group: 1, no: 1 } } });
    await setDoc(doc(db, 'entrants', 'e2'), { name: '乙', status: 'withdrawn', cups: { prelim: { group: 1, no: 2 } } });
    await setDoc(doc(db, 'entrants', 'e3'), { name: '丙', status: 'active', cups: { final: { group: 1, no: 1 } } });
    await setDoc(doc(db, 'rounds', 'prelim'), roundDoc('初賽', 'open', ITEMS));
    await setDoc(doc(db, 'rounds', 'final'), roundDoc('決賽', 'setup', FINAL_ITEMS));
    await setDoc(doc(db, 'rounds', 'prelim', 'scores', 'e1_judge02'), { entrantId: 'e1', judgeId: 'judge02', scores: good(), comment: '', createdAt: now, updatedAt: now });
    await setDoc(doc(db, 'public', 'prelim'), { roundName: '初賽', advancers: ['甲'] });
  });
});

const as = (uid, email) => env.authenticatedContext(uid, { email }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const admin = () => as('u-admin', 'andy@example.com');
const judge = (n, uid = `u-j${n}`) => as(uid, `judge0${n}@${FAKE_DOMAIN}`);
const scoreRef = (db, id = 'e1_judge01', round = 'prelim') => doc(db, 'rounds', round, 'scores', id);
const newScore = (over = {}) => ({
  entrantId: 'e1', judgeId: 'judge01', scores: good(), comment: '柑橘調很明亮',
  createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over,
});
const setRound = (status, id = 'prelim') =>
  env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'rounds', id), { status }));

test('觀眾（沒登入）：只讀得到公布的成績', async () => {
  const db = anon();
  await assertSucceeds(getDoc(doc(db, 'public', 'prelim')));
  for (const p of [['entrants', 'e1'], ['rounds', 'prelim'], ['config', 'settings'], ['judges', 'judge01'], ['admins', 'u-admin']]) {
    await assertFails(getDoc(doc(db, ...p)));
  }
  await assertFails(getDoc(scoreRef(db, 'e1_judge02')));
  await assertFails(setDoc(doc(db, 'public', 'prelim'), { hacked: true }));
});

test('管理員：全部讀寫、可以刪分數；不能從網頁寫 admins', async () => {
  const db = admin();
  await assertSucceeds(getDoc(doc(db, 'admins', 'u-admin')));
  await assertSucceeds(setDoc(doc(db, 'config', 'settings'), { contestName: '改名' }, { merge: true }));
  await assertSucceeds(setDoc(doc(db, 'entrants', 'e9'), { name: '新選手', status: 'active', cups: {} }));
  await assertSucceeds(setDoc(doc(db, 'judges', 'judge09'), { displayName: '九號', uid: 'u-j9', active: true }));
  await assertSucceeds(getDocs(collection(db, 'judges')));
  await assertSucceeds(updateDoc(doc(db, 'rounds', 'prelim'), { currentGroup: 2 }));
  await assertSucceeds(getDocs(collection(db, 'rounds', 'prelim', 'scores')));
  await assertSucceeds(setDoc(doc(db, 'public', 'final'), { roundName: '決賽', rows: [] }));
  await assertSucceeds(deleteDoc(scoreRef(db, 'e1_judge02')));
  await assertFails(setDoc(doc(db, 'admins', 'u-other'), { name: '偷加' }));
  await assertFails(setDoc(scoreRef(db, 'e1_judge01'), newScore()), '管理員不是評審，不能代替評審打分');
});

test('評審：讀得到選手、輪次、自己的白名單；讀不到設定、別人的白名單、別人的分數', async () => {
  const db = judge(1);
  await assertSucceeds(getDocs(collection(db, 'entrants')));
  await assertSucceeds(getDoc(doc(db, 'rounds', 'final')));
  await assertSucceeds(getDoc(doc(db, 'judges', 'judge01')));
  await assertSucceeds(getDoc(doc(db, 'admins', 'u-j1')), '登入時查自己是不是管理員（文件不存在也要能查）');
  await assertFails(getDoc(doc(db, 'config', 'settings')));
  await assertFails(getDoc(doc(db, 'judges', 'judge02')));
  await assertFails(getDocs(collection(db, 'judges')));
  await assertFails(getDoc(scoreRef(db, 'e1_judge02')));
  await assertFails(getDocs(collection(db, 'rounds', 'prelim', 'scores')), '不帶條件的查詢要被擋');
  await assertSucceeds(getDocs(query(collection(db, 'rounds', 'prelim', 'scores'), where('judgeId', '==', 'judge01'))));
});

test('評審：送出、修改自己的分數', async () => {
  const db = judge(1);
  await assertSucceeds(setDoc(scoreRef(db), newScore()));
  await assertSucceeds(getDoc(scoreRef(db)));
  await assertSucceeds(updateDoc(scoreRef(db), { scores: { ...good(), aroma: 9.5 }, comment: '改一下', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(scoreRef(db), { scores: { ...good(), aroma: 0, body: 10 }, comment: '', updatedAt: serverTimestamp() }), '0 分和 10 分都可以');
  await assertFails(setDoc(scoreRef(db), newScore()), '整份覆蓋會改到 createdAt → 擋');
  await assertFails(updateDoc(scoreRef(db), { entrantId: 'e2', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(scoreRef(db), { comment: '沒更新時間' }));
  await assertFails(deleteDoc(scoreRef(db)), '評審不能刪分數');
});

test('評審：不能寫別人的分數、不能改別人的', async () => {
  const db = judge(1);
  await assertFails(setDoc(scoreRef(db, 'e1_judge02'), newScore({ judgeId: 'judge02' })));
  await assertFails(setDoc(scoreRef(db, 'e1_judge02'), newScore()), '文件 ID 跟內容對不上');
  await assertFails(setDoc(scoreRef(db, 'e1_judge01'), newScore({ judgeId: 'judge02' })));
  await assertFails(updateDoc(scoreRef(db, 'e1_judge02'), { comment: '亂改', updatedAt: serverTimestamp() }));
});

test('不合法的分數內容都會被擋', async () => {
  const db = judge(1);
  const bad = {
    '10.5 分': newScore({ scores: { ...good(), aroma: 10.5 } }),
    '7.3 分': newScore({ scores: { ...good(), aroma: 7.3 } }),
    '負分': newScore({ scores: { ...good(), aroma: -0.5 } }),
    '分數是字串': newScore({ scores: { ...good(), aroma: '8' } }),
    '少一項': newScore({ scores: (({ aftertaste, ...s }) => s)(good()) }),
    '多一項（決賽才有的台風）': newScore({ scores: { ...good(), presence: 8 } }),
    '多一個欄位': newScore({ total: 48 }),
    '少 comment': (({ comment, ...d }) => d)(newScore()),
    '評語 201 字': newScore({ comment: '咖'.repeat(201) }),
    '時間不是伺服器時間': newScore({ updatedAt: Timestamp.fromDate(new Date('2026-12-23T10:00:00Z')) }),
    '建立時間不是伺服器時間': newScore({ createdAt: Timestamp.fromDate(new Date('2026-12-23T10:00:00Z')) }),
  };
  for (const [why, data] of Object.entries(bad)) await assertFails(setDoc(scoreRef(db), data), why);
  await assertSucceeds(setDoc(scoreRef(db), newScore({ comment: '咖'.repeat(200) })), '評語剛好 200 字可以');
});

test('選手：棄權、沒參加這輪、不存在 → 不能評', async () => {
  const db = judge(1);
  await assertFails(setDoc(scoreRef(db, 'e2_judge01'), newScore({ entrantId: 'e2' })), '棄權');
  await assertFails(setDoc(scoreRef(db, 'e3_judge01'), newScore({ entrantId: 'e3' })), 'e3 只有決賽');
  await assertFails(setDoc(scoreRef(db, 'e404_judge01'), newScore({ entrantId: 'e404' })), '不存在');
});

test('輪次：鎖定後不能新增、不能修改；準備中的輪次不能評；重新開放後又可以', async () => {
  const db = judge(1);
  await assertSucceeds(setDoc(scoreRef(db), newScore()));
  await setRound('locked');
  await assertFails(updateDoc(scoreRef(db), { comment: '鎖定後改', updatedAt: serverTimestamp() }));
  await assertFails(setDoc(scoreRef(judge(2), 'e1_judge02x'), newScore({ judgeId: 'judge02' })));
  await assertSucceeds(getDoc(scoreRef(db)), '鎖定後還是看得到自己的分數');
  await setRound('open');
  await assertSucceeds(updateDoc(scoreRef(db), { comment: '重新開放後改', updatedAt: serverTimestamp() }));
  // 決賽還在 setup：e3 有參加決賽也不能評
  await assertFails(setDoc(scoreRef(db, 'e3_judge01', 'final'), newScore({ entrantId: 'e3', scores: { ...good(), presence: 8 } })));
  await setRound('open', 'final');
  await assertSucceeds(setDoc(scoreRef(db, 'e3_judge01', 'final'), newScore({ entrantId: 'e3', scores: { ...good(), presence: 8 } })), '決賽開放後，7 項（含台風）可以');
  await assertFails(setDoc(scoreRef(db, 'e3_judge01', 'final'), newScore({ entrantId: 'e3' })), '決賽少了台風 → 擋');
});

test('冒名、停用、不在白名單的帳號都不能評，也讀不到資料', async () => {
  const squatter = judge(1, 'u-evil'); // email 是 judge01，但 uid 不對（例如有人搶先註冊）
  await assertFails(setDoc(scoreRef(squatter), newScore()));
  await assertFails(getDoc(doc(squatter, 'judges', 'judge01')));
  await assertFails(getDocs(collection(squatter, 'entrants')));
  const disabled = judge(3);
  await assertFails(setDoc(scoreRef(disabled, 'e1_judge03'), newScore({ judgeId: 'judge03' })));
  await assertFails(getDoc(doc(disabled, 'rounds', 'prelim')));
  const stranger = as('u-x', `someone@${FAKE_DOMAIN}`);
  await assertFails(getDocs(collection(stranger, 'entrants')));
  await assertFails(setDoc(scoreRef(stranger, 'e1_someone'), newScore({ judgeId: 'someone' })));
  const noEmail = env.authenticatedContext('u-noemail').firestore();
  await assertFails(getDocs(collection(noEmail, 'entrants')));
});

test('評審不能寫選手、輪次、公布、設定', async () => {
  const db = judge(1);
  await assertFails(updateDoc(doc(db, 'entrants', 'e1'), { name: '改名' }));
  await assertFails(updateDoc(doc(db, 'rounds', 'prelim'), { status: 'open' }));
  await assertFails(setDoc(doc(db, 'public', 'final'), { rows: [] }));
  await assertFails(setDoc(doc(db, 'config', 'settings'), { contestName: 'x' }));
  await assertFails(setDoc(doc(db, 'judges', 'judge01'), { displayName: '一號', uid: 'u-j1', active: true, extra: 1 }));
});
