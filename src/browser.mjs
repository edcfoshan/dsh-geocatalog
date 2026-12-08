/**
 * browser.mjs — QGIS Browser 式的磁盘浏览
 *
 * 与 sources.scanLocal 的区别：
 *   scanLocal  只看数据根目录、只认已知扩展名，服务于「目录列表」
 *   browseDir  看任意磁盘路径、列出所有文件与子目录，服务于「Browser 面板」
 *
 * 安全边界：绝对路径访问是本机能力（Host 半侧），仅回环/同源请求可达。
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/** 会被当作「可添加为图层」的扩展名（小写，含点） */
export const LAYER_EXT = new Set([
  '.geojson',
  '.json',
  '.geojsonl',
  '.ndjson',
  '.topojson',
  '.csv',
  '.tsv',
  '.shp',
  '.gpkg',
  '.kml',
  '.gpx',
]);

/** Shapefile 的附属文件，不应单独成行 */
const SHP_SIDECAR = new Set(['.dbf', '.shx', '.prj', '.cpg', '.sbn', '.sbx', '.qix', '.fix', '.shp.xml']);

/** 不列出的目录 */
const HIDE_DIRS = new Set(['node_modules', '$RECYCLE.BIN', 'System Volume Information', '__pycache__']);

/** 顶层「固定节点」，对应 QGIS Browser 的固定根 */
export function browserRoots() {
  const home = os.homedir();
  const roots = [
    { id: 'special:home', label: '主目录', kind: 'special', path: home, icon: 'home' },
  ];
  if (process.platform === 'win32') {
    const drives = [];
    for (let c = 65; c <= 90; c++) {
      const letter = String.fromCharCode(c);
      const root = `${letter}:\\`;
      try {
        if (fs.existsSync(root)) drives.push({ id: `special:drive:${letter}`, label: `${letter}:`, kind: 'drive', path: root, icon: 'drive' });
      } catch {
        /* 忽略不可访问的盘符 */
      }
    }
    roots.push(...drives);
  } else {
    roots.push({ id: 'special:root', label: '/', kind: 'drive', path: '/', icon: 'drive' });
    if (fs.existsSync('/Volumes')) {
      for (const name of safeReaddir('/Volumes')) {
        const p = path.join('/Volumes', name);
        roots.push({ id: `special:vol:${name}`, label: name, kind: 'drive', path: p, icon: 'drive' });
      }
    }
  }
  return roots;
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * 列一个目录。
 * @param {string} dirPath 绝对路径；空则返回固定根
 * @returns {{path:string, parent:string|null, entries:Array}}
 */
export function browseDir(dirPath) {
  if (!dirPath) {
    return { path: '', parent: null, entries: browserRoots(), roots: true };
  }
  const abs = path.resolve(dirPath);
  let st;
  try {
    st = fs.statSync(abs);
  } catch (err) {
    throw new Error(`无法访问 ${abs}：${err.code || err.message}`);
  }
  if (!st.isDirectory()) throw new Error(`${abs} 不是目录`);

  let dirents = [];
  try {
    dirents = fs.readdirSync(abs, { withFileTypes: true });
  } catch (err) {
    throw new Error(`无法读取 ${abs}：${err.code || err.message}`);
  }

  const dirs = [];
  const files = [];
  // 同名 .shp 的附属文件先收集，避免重复成行
  const shpBases = new Set();
  for (const d of dirents) {
    if (d.isFile() && path.extname(d.name).toLowerCase() === '.shp') {
      shpBases.add(path.basename(d.name, path.extname(d.name)).toLowerCase());
    }
  }

  for (const d of dirents) {
    if (d.name.startsWith('.')) continue;
    const full = path.join(abs, d.name);
    const ext = path.extname(d.name).toLowerCase();
    if (d.isDirectory()) {
      if (HIDE_DIRS.has(d.name)) continue;
      dirs.push({
        name: d.name,
        path: full,
        kind: 'folder',
        hasLayers: false,
      });
      continue;
    }
    if (!d.isFile()) continue;
    if (ext === '.meta.json') continue;
    if (SHP_SIDECAR.has(ext) && shpBases.has(path.basename(d.name, ext).toLowerCase())) continue;
    if (!LAYER_EXT.has(ext)) {
      // 非地理文件也列，但标记为不可添加
      let size = 0;
      try {
        size = fs.statSync(full).size;
      } catch {
        /* 忽略 */
      }
      files.push({ name: d.name, path: full, kind: 'file', ext, size, layerable: false });
      continue;
    }
    let size = 0;
    let mtime = 0;
    try {
      const s = fs.statSync(full);
      size = s.size;
      mtime = s.mtimeMs;
    } catch {
      /* 忽略 */
    }
    files.push({
      name: d.name,
      path: full,
      kind: 'file',
      ext,
      size,
      mtime,
      layerable: true,
      multiLayer: ext === '.gpkg',
      shapefile: ext === '.shp',
    });
  }

  const collator = new Intl.Collator('zh-Hans-CN');
  dirs.sort((a, b) => collator.compare(a.name, b.name));
  files.sort((a, b) => collator.compare(a.name, b.name));

  const parent = path.dirname(abs);
  return {
    path: abs,
    parent: parent === abs ? null : parent,
    entries: [...dirs, ...files],
    roots: false,
  };
}