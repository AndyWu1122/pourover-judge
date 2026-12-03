// index.html：登入表單、已登入就直接導頁
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { auth } from './firebase.js';
import { login, logout, roleOf } from './auth.js';
import { loginErrorMessage, pageFor } from './accounts.js';

const form = document.getElementById('login');
const msg = document.getElementById('msg');
const btn = document.getElementById('submit');

function show(text) {
  msg.textContent = text;
  msg.hidden = !text;
}
function setBusy(busy, label = '登入') {
  btn.disabled = busy;
  btn.textContent = label;
}

async function route(user) {
  setBusy(true, '確認身份中…');
  try {
    const info = await roleOf(user);
    if (info.role) {
      location.replace(pageFor(info.role));
      return;
    }
    await logout();
    // 附上 UID：管理員對照 admins／judges 文件時用得到（UID 不是機密）
    show(`這個帳號不在評審名單裡，請找管理員確認。（UID：${user.uid}）`);
  } catch (e) {
    await logout().catch(() => {});
    show(`無法確認身份（${e.code || e.message}），請稍後再試或找管理員。`);
  }
  setBusy(false);
}

// 打開頁面時已經登入（例如評審重新整理）→ 直接導頁；登入成功後也是從這裡導
onAuthStateChanged(auth, (user) => {
  if (user) route(user);
});

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  show('');
  const account = form.account.value;
  const password = form.password.value;
  if (!account.trim() || !password) {
    show('請輸入帳號和密碼');
    return;
  }
  setBusy(true, '登入中…');
  try {
    await login(account, password);
  } catch (e) {
    show(loginErrorMessage(e));
    setBusy(false);
  }
});

document.getElementById('show').addEventListener('change', (ev) => {
  form.password.type = ev.target.checked ? 'text' : 'password';
});
