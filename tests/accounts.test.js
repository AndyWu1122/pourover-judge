import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAKE_DOMAIN, toEmail, judgeIdOf, loginErrorMessage, pageFor } from '../js/accounts.js';

test('帳號補假網域；大小寫、前後空白不影響', () => {
  assert.equal(toEmail('judge01'), `judge01@${FAKE_DOMAIN}`);
  assert.equal(toEmail('  Judge01 '), `judge01@${FAKE_DOMAIN}`);
  assert.equal(toEmail('a.b_c-1'), `a.b_c-1@${FAKE_DOMAIN}`);
});

test('有 @ 的照原樣用（管理員可以用真的 email）', () => {
  assert.equal(toEmail('Someone@Example.com'), 'someone@example.com');
});

test('不合法的帳號名直接擋下（不會送到 Firebase）', () => {
  for (const bad of ['', '   ', '評審一', 'judge 01', '-judge', 'a'.repeat(31), 'judge/01']) {
    assert.throws(() => toEmail(bad), /帳號只能用/, JSON.stringify(bad));
  }
});

test('email → judgeId：只認假網域', () => {
  assert.equal(judgeIdOf(`judge01@${FAKE_DOMAIN}`), 'judge01');
  assert.equal(judgeIdOf(`JUDGE01@${FAKE_DOMAIN.toUpperCase()}`), 'judge01');
  assert.equal(judgeIdOf('judge01@gmail.com'), null);
  assert.equal(judgeIdOf(`@${FAKE_DOMAIN}`), null);
  assert.equal(judgeIdOf(null), null);
});

test('登入錯誤訊息', () => {
  assert.equal(loginErrorMessage({ code: 'auth/invalid-credential' }), '帳號或密碼錯誤');
  assert.equal(loginErrorMessage({ code: 'auth/too-many-requests' }), '錯太多次了，請等幾分鐘再試');
  assert.equal(loginErrorMessage({ code: 'auth/network-request-failed' }), '連不上網路，請確認網路後再試');
  assert.equal(loginErrorMessage({ code: 'auth/something-new' }), '登入失敗（auth/something-new）');
  assert.match(loginErrorMessage(new Error('帳號只能用英文字母')), /帳號只能用/);
});

test('角色對應頁面', () => {
  assert.equal(pageFor('admin'), 'admin.html');
  assert.equal(pageFor('judge'), 'judge.html');
  assert.equal(pageFor(null), null);
});
