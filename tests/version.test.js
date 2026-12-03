// 快取：每個 HTML 的 import map 要涵蓋它會載入的所有 js，而且全站同一個版本號（見 tools/bump.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { htmlFiles, entriesOf, versionsOf, rewrite } from '../tools/bump.mjs';

const pages = htmlFiles().map((f) => [f, readFileSync(f, 'utf8')]);
const all = pages.flatMap(([, h]) => versionsOf(h));

test('全站同一個版本號', () => {
  assert.ok(all.length > 5);
  assert.equal(new Set(all).size, 1, `版本號不一樣：${[...new Set(all)].join(', ')} → 跑 npm run bump`);
});

test('import map 涵蓋每一頁會載入的 js（新增或改了 import 要跑 npm run bump）', () => {
  for (const [f, h] of pages) {
    if (!entriesOf(h).length) continue;
    assert.match(h, /<script type="importmap">/, `${f} 沒有 import map`);
    assert.ok(h.indexOf('type="importmap"') < h.indexOf('type="module"'), `${f}：import map 要在 module 前面`);
    assert.equal(rewrite(h, all[0]), h, `${f} 的 import map 跟實際 import 對不上 → 跑 npm run bump`);
  }
});
