/**
 * sync-plugin.mjs — 把根目录 src/ 的运行时模块同步进插件包，使插件自包含。
 * 运行： node scripts/sync-plugin.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const DEST = path.join(ROOT, 'plugin', 'src');

const FILES = [
  'handler.mjs',
  'sources.mjs',
  'browser.mjs',
  'versioning.mjs',
  'rules.mjs',
  'geo.mjs',
  'crs.mjs',
  'expression.mjs',
  'catalog.mjs',
  'exporters.mjs',
  'shapefile.mjs',
  'gpkg.mjs',
  'postgis.mjs',
];

fs.mkdirSync(DEST, { recursive: true });

let copied = 0;
for (const f of FILES) {
  const from = path.join(SRC, f);
  if (!fs.existsSync(from)) {
    console.log(`  ~ 跳过 ${f}（不存在）`);
    continue;
  }
  fs.copyFileSync(from, path.join(DEST, f));
  copied++;
  console.log(`  ✓ ${f}`);
}

console.log(`\n已同步 ${copied} 个模块 → plugin/src/`);

/* ---------------------------- 同步 vendor ---------------------------- */

const VENDOR_SRC = path.join(ROOT, 'public', 'vendor');
const VENDOR_DEST = path.join(ROOT, 'plugin', 'vendor');

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  let n = 0;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) {
      n += copyDir(src, dst);
    } else {
      fs.copyFileSync(src, dst);
      n++;
    }
  }
  return n;
}

if (fs.existsSync(VENDOR_SRC)) {
  const n = copyDir(VENDOR_SRC, VENDOR_DEST);
  console.log(`已同步 ${n} 个静态资源 → plugin/vendor/`);
} else {
  console.log('未找到 public/vendor，跳过静态资源同步');
}