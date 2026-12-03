// 換版本號：所有 HTML 的 ?v= 換成同一個新號碼，並重寫 import map
// 為什麼：GitHub Pages 快取 10 分鐘，只有 HTML 直接引用的檔案有 ?v=，被 import 的 js 沒有
// → 改版後手機可能拿到「新的 admin.js＋舊的 admin-actions.js」，整頁壞掉。
// import map 把每個 js 都對應到 js/x.js?v=N，換號碼就全部一起換新。
// 用法：npm run bump（push 前跑，改了 js／css 才需要）；node tools/bump.mjs --check 只檢查不改
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const IMPORT_RE = /(?:import|export)\s*(?:[^'"]*?\sfrom\s*)?['"](\.[^'"]+)['"]/g;
const ENTRY_RE = /<script type="module" src="(js\/[^"?]+)(?:\?v=\d+)?"><\/script>/g;
const MAP_RE = /\n?\s*<script type="importmap">[\s\S]*?<\/script>/;

export const htmlFiles = () => readdirSync(ROOT).filter((f) => f.endsWith('.html')).sort();

/** 從入口 js 開始，找出會被 import 的所有自己的 js（不含入口本身） */
export function moduleGraph(entry) {
  const seen = new Set();
  const walk = (file) => {
    for (const [, spec] of readFileSync(join(ROOT, file), 'utf8').matchAll(IMPORT_RE)) {
      const dep = normalize(join(dirname(file), spec.split('?')[0]));
      if (dep !== entry && !seen.has(dep)) { seen.add(dep); walk(dep); }
    }
  };
  walk(entry);
  return [...seen].sort();
}

export const entriesOf = (html) => [...html.matchAll(ENTRY_RE)].map((m) => m[1]);
export const versionsOf = (html) => [...html.matchAll(/\?v=(\d+)/g)].map((m) => Number(m[1]));

export function importMapFor(html, v) {
  const files = [...new Set(entriesOf(html).flatMap(moduleGraph))].sort();
  return { imports: Object.fromEntries(files.map((f) => [`./${f}`, `./${f}?v=${v}`])) };
}

export function rewrite(html, v) {
  const map = importMapFor(html, v);
  let out = html.replace(MAP_RE, '');
  if (Object.keys(map.imports).length) {
    const json = JSON.stringify(map, null, 2).replace(/\n/g, '\n  ');
    out = out.replace('</head>', `  <script type="importmap">\n  ${json}\n  </script>\n</head>`);
  }
  return out.replace(/\?v=\d+/g, `?v=${v}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pages = htmlFiles().map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]);
  const cur = Math.max(0, ...pages.flatMap(([, h]) => versionsOf(h)));
  if (process.argv.includes('--check')) {
    const bad = pages.filter(([, h]) => rewrite(h, cur) !== h).map(([f]) => f);
    console.log(bad.length ? `要跑 npm run bump：${bad.join('、')}` : `版本 ${cur}，import map 都對`);
    process.exit(bad.length ? 1 : 0);
  }
  const v = cur + 1;
  for (const [f, h] of pages) writeFileSync(join(ROOT, f), rewrite(h, v));
  console.log(`版本號換成 ${v}：${pages.map(([f]) => f).join('、')}`);
}
