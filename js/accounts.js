// 帳號 ↔ email、登入錯誤訊息（純函式，不 import Firebase，node 測試也能用）
// 評審帳號 = 帳號名＋假網域（不需要真的信箱）；輸入裡有 @ 就照原樣用（管理員可以用真的 email）。

// .invalid 是保留給「一定不存在」的網域（RFC 2606），不會寄信到任何人那裡。
// 還沒確認 Firebase 接受這種寫法：第一次建評審帳號時確認，不行就換成 example.com（也是保留網域）。
export const FAKE_DOMAIN = 'pourover-judge.invalid';

const ACCOUNT_RE = /^[a-z0-9][a-z0-9._-]{0,29}$/;

/** 登入框輸入的帳號 → 給 Firebase 的 email */
export function toEmail(input) {
  const s = String(input ?? '').trim().toLowerCase();
  if (s.includes('@')) return s;
  if (!ACCOUNT_RE.test(s)) throw new Error('帳號只能用英文字母、數字和 . _ -（最多 30 個字）');
  return `${s}@${FAKE_DOMAIN}`;
}

/** email → 評審帳號名（judgeId）；不是假網域的（例如管理員的 Gmail）回傳 null */
export function judgeIdOf(email) {
  const [local, domain] = String(email ?? '').toLowerCase().split('@');
  return domain === FAKE_DOMAIN && local ? local : null;
}

/** 登入失敗的錯誤 → 給人看的中文訊息 */
export function loginErrorMessage(err) {
  switch (err?.code) {
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return '帳號或密碼錯誤';
    case 'auth/invalid-email':
      return '帳號格式不對';
    case 'auth/too-many-requests':
      return '錯太多次了，請等幾分鐘再試';
    case 'auth/network-request-failed':
      return '連不上網路，請確認網路後再試';
    case 'auth/user-disabled':
      return '這個帳號被停用了，請找管理員';
    case undefined:
      return err?.message || '登入失敗';
    default:
      return `登入失敗（${err.code}）`;
  }
}

/** 角色 → 登入後要去的頁面 */
export const pageFor = (role) => ({ admin: 'admin.html', judge: 'judge.html' })[role] ?? null;
