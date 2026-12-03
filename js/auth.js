// 登入、登出、判斷身份（瀏覽器用；純函式在 accounts.js）
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { auth, db } from './firebase.js';
import { toEmail, judgeIdOf } from './accounts.js';

export const login = (account, password) => signInWithEmailAndPassword(auth, toEmail(account), password);
export const logout = () => signOut(auth);

/**
 * 登入者是誰：{ role: 'admin' }／{ role: 'judge', judgeId, displayName }／{ role: null }
 * 判斷評審要三個條件都對（見 CONTEXT「judges」）：email 帳號名＝judgeId、uid 一樣、active。
 * 真正的權限由安全規則擋，這裡只是決定要導到哪一頁。
 */
export async function roleOf(user) {
  const admin = await getDoc(doc(db, 'admins', user.uid));
  if (admin.exists()) return { role: 'admin' };
  const judgeId = judgeIdOf(user.email);
  if (judgeId) {
    try {
      const j = await getDoc(doc(db, 'judges', judgeId));
      const d = j.exists() ? j.data() : null;
      if (d && d.uid === user.uid && d.active === true) return { role: 'judge', judgeId, displayName: d.displayName ?? judgeId };
    } catch (e) {
      // 不在白名單時，規則會直接拒絕讀取（文件不存在或 uid 不對）→ 當成不是評審
      if (e.code !== 'permission-denied') throw e;
    }
  }
  return { role: null };
}

/**
 * 給 judge.html／admin.html 用：沒登入或身份不對就回登入頁。
 * 回傳 { user, role, judgeId, displayName }
 */
export function requireRole(role) {
  return new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, async (user) => {
      stop();
      if (!user) return location.replace('index.html');
      try {
        const info = await roleOf(user);
        if (info.role) saveRole(user.uid, info);
        if (info.role === role) return resolve({ user, ...info });
      } catch (e) {
        // 場地網路斷了、重新整理：用上次確認過的身份（真正的權限還是由安全規則擋）
        const cached = cachedRole(user.uid);
        if (cached?.role === role) return resolve({ user, ...cached, offline: true });
        console.error('確認身份失敗', e);
      }
      location.replace('index.html');
    });
  });
}

const ROLE_KEY = 'pourover-role';
function saveRole(uid, info) {
  try { globalThis.localStorage?.setItem(ROLE_KEY, JSON.stringify({ uid, ...info })); } catch { /* 存不了就算了 */ }
}
function cachedRole(uid) {
  try {
    const c = JSON.parse(globalThis.localStorage?.getItem(ROLE_KEY) ?? 'null');
    return c?.uid === uid ? c : null;
  } catch {
    return null;
  }
}
