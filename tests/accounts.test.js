import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAKE_DOMAIN, accountId, toEmail, judgeIdOf, loginErrorMessage, pageFor } from '../js/accounts.js';

test('中文名字 → u＋十六進位；空白、全形不影響', () => {
  const id = accountId('陳宥任');
  assert.match(id, /^u[0-9a-f]+$/);
  assert.equal(id, `u${Buffer.from('陳宥任').toString('hex')}`); // = ue999b3e5aea5e4bbbb
  assert.equal(accountId(' 陳 宥任 '), id);
  assert.equal(accountId('陳　宥任'), id, '全形空白也拿掉');
  assert.notEqual(accountId('陳宥仁'), id, '不同字就是不同帳號');
  assert.equal(toEmail('陳宥任'), `${id}@${FAKE_DOMAIN}`);
});

test('英數帳號照用；大小寫、全形英數、空白不影響', () => {
  assert.equal(accountId('judge01'), 'judge01');
  assert.equal(accountId('  Judge 01 '), 'judge01');
  assert.equal(accountId('ｊｕｄｇｅ０１'), 'judge01');
  assert.equal(toEmail('Andy'), `andy@${FAKE_DOMAIN}`);
});

test('有 @ 的照原樣用（管理員可以用真的 email）', () => {
  assert.equal(toEmail('Someone@Example.com'), 'someone@example.com');
});

test('名字太長、空白、帶 @ 的擋下', () => {
  assert.throws(() => accountId(''), /請輸入/);
  assert.throws(() => accountId('   '), /請輸入/);
  assert.throws(() => accountId('a@b'), /@/);
  assert.doesNotThrow(() => accountId('一二三四五六七八九十'));
  assert.throws(() => accountId('一二三四五六七八九十壹'), /太長/);
  assert.throws(() => accountId('a'.repeat(31)), /太長/);
});

test('email → judgeId：只認假網域', () => {
  assert.equal(judgeIdOf(`judge01@${FAKE_DOMAIN}`), 'judge01');
  assert.equal(judgeIdOf(toEmail('陳宥任')), accountId('陳宥任'));
  assert.equal(judgeIdOf('judge01@gmail.com'), null);
  assert.equal(judgeIdOf(`@${FAKE_DOMAIN}`), null);
  assert.equal(judgeIdOf(null), null);
});

test('登入錯誤訊息', () => {
  assert.equal(loginErrorMessage({ code: 'auth/invalid-credential' }), '帳號或密碼錯誤');
  assert.equal(loginErrorMessage({ code: 'auth/too-many-requests' }), '錯太多次了，請等幾分鐘再試');
  assert.equal(loginErrorMessage({ code: 'auth/network-request-failed' }), '連不上網路，請確認網路後再試');
  assert.equal(loginErrorMessage({ code: 'auth/something-new' }), '登入失敗（auth/something-new）');
  assert.match(loginErrorMessage(new Error('名字太長了')), /太長/);
});

test('角色對應頁面', () => {
  assert.equal(pageFor('admin'), 'admin.html');
  assert.equal(pageFor('judge'), 'judge.html');
  assert.equal(pageFor(null), null);
});
