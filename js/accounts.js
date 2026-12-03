// 帳號 ↔ email、登入錯誤訊息（純函式，不 import Firebase，node 測試也能用）
// 評審帳號 = 名字（中文可以）。登入時把名字轉成 email 的 @ 前面那段＋假網域，不需要真的信箱。
// 輸入裡有 @ 就照原樣用（管理員用真的 email 登入）。

// .invalid 是保留給「一定不存在」的網域（RFC 2606），不會寄信到任何人那裡。
// 2026-12-03 在正式專案建測試帳號（建完馬上刪）確認 Firebase 接受這種寫法。
export const FAKE_DOMAIN = 'pourover-judge.invalid';

const ASCII_RE = /^[a-z0-9][a-z0-9._-]*$/;

/**
 * 名字 → judgeId（也就是 email 的 @ 前面）
 * - 先 NFKC（全形英數 → 半形）、拿掉所有空白、轉小寫：「陳 宥任」和「陳宥任」是同一個帳號
 * - 英數名字照用；有中文等其他字的，轉成 "u" + UTF-8 十六進位（email 只能放英數）
 */
export function accountId(input) {
  const s = String(input ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  if (!s) throw new Error('請輸入帳號');
  if (s.includes('@')) throw new Error('名字裡不能有 @');
  if (ASCII_RE.test(s)) {
    if (s.length > 30) throw new Error('帳號太長了（最多 30 個字）');
    return s;
  }
  const hex = Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, '0')).join('');
  const id = `u${hex}`;
  if (id.length > 64) throw new Error('名字太長了（最多 10 個中文字）'); // email @ 前面最多 64 個字
  return id;
}

/** 登入框輸入的帳號 → 給 Firebase 的 email */
export function toEmail(input) {
  const s = String(input ?? '').trim();
  if (s.includes('@')) return s.toLowerCase();
  return `${accountId(s)}@${FAKE_DOMAIN}`;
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
    case 'auth/weak-password':
      return '密碼至少 6 個字';
    case undefined:
      return err?.message || '登入失敗';
    default:
      return `登入失敗（${err.code}）`;
  }
}

/** 角色 → 登入後要去的頁面 */
export const pageFor = (role) => ({ admin: 'admin.html', judge: 'judge.html' })[role] ?? null;
