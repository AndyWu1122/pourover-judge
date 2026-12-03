// 測試用的 import 對應（node --import ./tests/loader/register.mjs）
// 1. 瀏覽器用的 gstatic 網址 → npm 裝的 firebase（同一版 13.4.0），node 才能跑網頁的程式
// 2. 環境變數 POUROVER_TEST_STUB=1 時，js/ 裡的 './firebase.js' → tests/fixtures/firebase-emu.js（接模擬器）
const RE = /^https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/firebase-(app|auth|firestore)\.js$/;
const STUB = new URL('../fixtures/firebase-emu.js', import.meta.url).href;
const useStub = process.env.POUROVER_TEST_STUB === '1';

export async function resolve(specifier, context, next) {
  const m = RE.exec(specifier);
  if (m) return next(`firebase/${m[1]}`, context);
  if (useStub && specifier === './firebase.js' && context.parentURL?.includes('/js/')) return { url: STUB, shortCircuit: true };
  return next(specifier, context);
}
