// 管理頁會做的寫入（Firestore、建評審帳號）。畫面在 admin.js；這裡不碰 DOM，
// 模擬器測得到（tests/emu/admin-actions.test.js）。
import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  initializeAuth, inMemoryPersistence, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, updatePassword, signOut,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, deleteField,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { FAKE_DOMAIN, accountId, toEmail, loginErrorMessage } from './accounts.js';
import {
  DEFAULT_SETTINGS, ROUND_IDS, defaultRound, openPatch, nextSlots, drawSlots, publicPrelimDoc, publicFinalDoc,
} from './admin-core.js';

const authText = (e) => (e?.code === 'auth/email-already-in-use' ? '帳號已經存在' : loginErrorMessage(e));
let seq = 0;

/**
 * db：管理員登入後的 Firestore；firebaseConfig：建帳號用的第二個 app 要用
 * connectAuth：測試時把第二個 app 的 Auth 接到模擬器（正式版不用）
 */
export function makeActions({ db, firebaseConfig, connectAuth = () => {} }) {
  const ref = (...path) => doc(db, ...path);

  // 帳號操作用另一個 Firebase app，管理員自己不會被登出；只存在記憶體，用完就丟
  async function withTempAuth(fn) {
    const app = initializeApp(firebaseConfig, `temp-auth-${Date.now()}-${seq++}`);
    try {
      const auth = initializeAuth(app, { persistence: inMemoryPersistence });
      connectAuth(auth);
      const out = await fn(auth);
      await signOut(auth).catch(() => {});
      return out;
    } finally {
      await deleteApp(app).catch(() => {});
    }
  }

  async function commitChunks(ops) {
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      ops.slice(i, i + 400).forEach((op) => op(batch));
      await batch.commit();
    }
  }

  return {
    /** 第一次使用：沒有設定、輪次就建預設的。回傳建了哪些 */
    async ensureDefaults() {
      const made = [];
      if (!(await getDoc(ref('config', 'settings'))).exists()) {
        await setDoc(ref('config', 'settings'), { ...DEFAULT_SETTINGS, updatedAt: serverTimestamp() });
        made.push('settings');
      }
      for (const id of ROUND_IDS) {
        if (!(await getDoc(ref('rounds', id))).exists()) {
          await setDoc(ref('rounds', id), defaultRound(id));
          made.push(id);
        }
      }
      return made;
    },

    updateSettings: (patch) => updateDoc(ref('config', 'settings'), { ...patch, updatedAt: serverTimestamp() }),
    updateRound: (roundId, patch) => updateDoc(ref('rounds', roundId), patch),

    /** 開放評分：準備中 → 第一次開放（鎖住項目）；已鎖定 → 重新開放 */
    async openRound(roundId, round, settings, { hasEntrants }) {
      if (round.status === 'setup') {
        if (!hasEntrants) throw new Error(`${round.name}還沒有選手`);
        const patch = openPatch(round, settings);
        await updateDoc(ref('rounds', roundId), {
          ...patch,
          openedAt: serverTimestamp(),
          currentGroup: round.groupSize ? (round.currentGroup ?? 1) : null,
        });
      } else if (round.status === 'locked') {
        if (round.published) throw new Error('已經公布了，要先取消公布才能重新開放');
        await updateDoc(ref('rounds', roundId), { status: 'open' });
      }
    },
    lockRound: (roundId) => updateDoc(ref('rounds', roundId), { status: 'locked', lockedAt: serverTimestamp() }),

    /** 清空這輪所有分數、回到準備中（項目又可以改） */
    async clearRound(roundId, round) {
      if (round.published) throw new Error('已經公布了，要先取消公布');
      const snap = await getDocs(collection(db, 'rounds', roundId, 'scores'));
      await commitChunks(snap.docs.map((d) => (b) => b.delete(d.ref)));
      await updateDoc(ref('rounds', roundId), { status: 'setup' });
      return snap.size;
    },

    // ---------- 選手 ----------
    async addEntrants(names, entrants, groupSize) {
      const clean = names.map((s) => String(s).trim()).filter(Boolean);
      if (!clean.length) throw new Error('沒有名字可以新增');
      const slots = nextSlots(entrants, 'prelim', groupSize, clean.length);
      const batch = writeBatch(db);
      clean.forEach((name, i) => batch.set(doc(collection(db, 'entrants')), {
        name, note: '', status: 'active', cups: { prelim: slots[i] }, advanced: false, createdAt: serverTimestamp(),
      }));
      await batch.commit();
      return clean.length;
    },
    async drawSlots(roundId, entrants, groupSize, rng = Math.random) {
      const ids = entrants.filter((e) => e.cups?.[roundId]).map((e) => e.id);
      const slots = drawSlots(ids, groupSize, rng);
      await commitChunks([...slots].map(([id, slot]) => (b) => b.update(ref('entrants', id), { [`cups.${roundId}`]: slot })));
    },
    async swapEntrants(roundId, a, b) {
      const batch = writeBatch(db);
      batch.update(ref('entrants', a.id), { [`cups.${roundId}`]: b.cups[roundId] });
      batch.update(ref('entrants', b.id), { [`cups.${roundId}`]: a.cups[roundId] });
      await batch.commit();
    },
    setEntrantStatus: (id, status) => updateDoc(ref('entrants', id), { status }),
    async renameEntrant(id, name) {
      const n = String(name ?? '').trim();
      if (!n) throw new Error('名字不能空白');
      await updateDoc(ref('entrants', id), { name: n });
    },
    deleteEntrant: (id) => deleteDoc(ref('entrants', id)),
    /** 刪除全部選手（彩排完清掉測試名單用）。兩輪都要在準備中（沒有分數），不然分數會對不到人。回傳刪了幾位 */
    async deleteAllEntrants() {
      for (const id of ROUND_IDS) {
        const r = (await getDoc(ref('rounds', id))).data();
        if (r && r.status !== 'setup') throw new Error(`${r.name}不是「準備中」：先到「評分設定」清空${r.name}的分數（已公布的要先取消公布）`);
      }
      const snap = await getDocs(collection(db, 'entrants'));
      await commitChunks(snap.docs.map((d) => (b) => b.delete(d.ref)));
      return snap.size;
    },

    // ---------- 評審 ----------
    /** 建評審帳號：名字就是帳號（中文可以）。回傳 { id, note } */
    async createJudge(name, password) {
      const displayName = String(name ?? '').trim();
      const id = accountId(displayName);
      if (String(password ?? '').length < 6) throw new Error('密碼至少 6 個字');
      const email = toEmail(displayName);
      const { uid, note } = await withTempAuth(async (auth) => {
        try {
          const c = await createUserWithEmailAndPassword(auth, email, password);
          return { uid: c.user.uid, note: '' };
        } catch (e) {
          if (e.code !== 'auth/email-already-in-use') throw new Error(authText(e));
        }
        try {
          const c = await signInWithEmailAndPassword(auth, email, password);
          return { uid: c.user.uid, note: '這個名字的帳號之前就建過，密碼正確，已經加回評審名單' };
        } catch {
          throw new Error('這個名字的帳號之前就建過，但密碼不對。要重建：先到 Firebase 網站 Authentication 刪掉它，再建一次');
        }
      });
      await setDoc(ref('judges', id), { displayName, uid, active: true, createdAt: serverTimestamp() }, { merge: true });
      return { id, note };
    },
    /** 改密碼：網頁端只能用舊密碼登入那個帳號再改 */
    async changePassword(judgeId, oldPassword, newPassword) {
      if (String(newPassword ?? '').length < 6) throw new Error('新密碼至少 6 個字');
      await withTempAuth(async (auth) => {
        let cred;
        try {
          cred = await signInWithEmailAndPassword(auth, `${judgeId}@${FAKE_DOMAIN}`, oldPassword);
        } catch (e) {
          throw new Error(['auth/invalid-credential', 'auth/invalid-login-credentials', 'auth/wrong-password', 'auth/user-not-found'].includes(e.code) ? '舊密碼不對' : authText(e));
        }
        try {
          await updatePassword(cred.user, newPassword);
        } catch (e) {
          throw new Error(authText(e));
        }
      });
    },
    setJudgeActive: (id, active) => updateDoc(ref('judges', id), { active }),

    // ---------- 公布 ----------
    /** 公布晉級名單：標記晉級、給決賽號碼（照初賽名次接在後面）、寫觀眾頁資料 */
    async publishPrelim({ contestName, rows, picks, entrants, finalRound }) {
      if (finalRound && finalRound.status !== 'setup') throw new Error('決賽已經開始，不能再改晉級名單');
      const pick = new Set(picks);
      if (!pick.size) throw new Error('沒有勾任何人');
      const prelim = entrants.filter((e) => e.cups?.prelim);
      const byId = new Map(prelim.map((e) => [e.id, e]));
      let next = prelim.filter((e) => pick.has(e.id) && e.cups.final).reduce((m, e) => Math.max(m, e.cups.final.no), 0);
      const finalNo = new Map();
      for (const r of rows) {
        const e = byId.get(r.entrantId);
        if (e && pick.has(e.id) && !e.cups.final) finalNo.set(e.id, { group: 1, no: ++next });
      }
      for (const id of pick) if (byId.has(id) && !byId.get(id).cups.final && !finalNo.has(id)) finalNo.set(id, { group: 1, no: ++next });
      const batch = writeBatch(db);
      for (const e of prelim) {
        if (pick.has(e.id)) batch.update(ref('entrants', e.id), { advanced: true, ...(finalNo.has(e.id) ? { 'cups.final': finalNo.get(e.id) } : {}) });
        else batch.update(ref('entrants', e.id), { advanced: false, ...(e.cups.final ? { 'cups.final': deleteField() } : {}) });
      }
      const names = prelim.filter((e) => pick.has(e.id)).map((e) => e.name);
      batch.set(ref('public', 'prelim'), { ...publicPrelimDoc(contestName, names), publishedAt: serverTimestamp() });
      batch.update(ref('rounds', 'prelim'), { published: true, publishedAt: serverTimestamp() });
      await batch.commit();
    },
    async unpublishPrelim(finalRound) {
      if (finalRound && finalRound.status !== 'setup') throw new Error('決賽已經開始，不能取消初賽的公布');
      const batch = writeBatch(db);
      batch.delete(ref('public', 'prelim'));
      batch.update(ref('rounds', 'prelim'), { published: false });
      await batch.commit();
    },
    async publishFinal({ contestName, round, rows }) {
      const batch = writeBatch(db);
      batch.set(ref('public', 'final'), { ...publicFinalDoc(contestName, round, rows), publishedAt: serverTimestamp() });
      batch.update(ref('rounds', 'final'), { published: true, publishedAt: serverTimestamp() });
      await batch.commit();
    },
    async unpublishFinal() {
      const batch = writeBatch(db);
      batch.delete(ref('public', 'final'));
      batch.update(ref('rounds', 'final'), { published: false });
      await batch.commit();
    },
  };
}
