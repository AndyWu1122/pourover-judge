// 檢查每個檔案 import 的名字都真的存在（打錯一個字整頁就壞了，瀏覽器才會發現）
// - Firebase：網址版本要跟 js/firebase.js 一樣（13.4.0），名字要在 npm 的同一版裡找得到
// - 自己的檔案：對方要真的有 export 那個名字
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const FB = { app: await import('firebase/app'), auth: await import('firebase/auth'), firestore: await import('firebase/firestore') };
const files = [...readdirSync('js').map((f) => `js/${f}`), ...readdirSync('.').filter((f) => f.endsWith('.html'))];
const IMPORT_RE = /import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g;
const GSTATIC_RE = /^https:\/\/www\.gstatic\.com\/firebasejs\/([\d.]+)\/firebase-(app|auth|firestore)\.js$/;
const names = (list) => list.split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean);
const exportsOf = (path) => {
  const src = readFileSync(path, 'utf8');
  const out = new Set([...src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) for (const n of m[1].split(',')) out.add(n.trim().split(/\s+as\s+/).pop());
  return out;
};

test('Firebase 版本一致、import 的名字都存在', () => {
  let count = 0;
  for (const f of files) {
    for (const [, list, spec] of readFileSync(f, 'utf8').matchAll(IMPORT_RE)) {
      const m = GSTATIC_RE.exec(spec);
      if (!m) continue;
      assert.equal(m[1], '13.4.0', `${f} 用了不同版本的 Firebase：${spec}`);
      for (const n of names(list)) {
        assert.ok(n in FB[m[2]], `${f}：firebase-${m[2]} 沒有 ${n}`);
        count++;
      }
    }
  }
  assert.ok(count > 20, `只找到 ${count} 個 Firebase import，掃描可能壞了`);
});

test('自己的檔案之間 import 的名字都存在', () => {
  let count = 0;
  for (const f of files) {
    for (const [, list, spec] of readFileSync(f, 'utf8').matchAll(IMPORT_RE)) {
      if (!spec.startsWith('.')) continue;
      const target = normalize(join(dirname(f), spec.split('?')[0]));
      const exp = exportsOf(target);
      for (const n of names(list)) {
        assert.ok(exp.has(n), `${f}：${target} 沒有 export ${n}`);
        count++;
      }
    }
  }
  assert.ok(count > 20, `只找到 ${count} 個 import，掃描可能壞了`);
});
