/**
 * catalog.mjs — ArcCatalog 式目录树 + 元数据（.meta.json）读写
 * id 约定：相对 dataDir 的父目录，形如 "data/xxx.geojson"，与 geo.listDataFiles 一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import { GEO_EXT } from './geo.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git']);
const META_SUFFIX = '.meta.json';

export const META_SCHEMA = [
  { key: 'title', label: '标题', type: 'text', required: true, placeholder: '数据集中文名称' },
  { key: 'abstract', label: '摘要', type: 'textarea', placeholder: '数据内容、范围、用途的一段说明' },
  { key: 'purpose', label: '用途', type: 'text', placeholder: '为什么采集 / 供谁使用' },
  { key: 'source', label: '来源', type: 'text', required: true, placeholder: '生产系统 / 供应商 / 采集方式' },
  { key: 'owner', label: '责任人', type: 'text', required: true, placeholder: '数据 owner 或部门' },
  { key: 'publisher', label: '发布方', type: 'text' },
  { key: 'classification', label: '密级', type: 'select', options: ['公开', '内部', '敏感', '机密'] },
  { key: 'license', label: '许可协议', type: 'text', placeholder: 'CC-BY-4.0 / 内部许可 / …' },
  { key: 'crs', label: '坐标系', type: 'text', placeholder: 'EPSG:4326' },
  { key: 'idField', label: '主键字段', type: 'text', placeholder: 'id' },
  { key: 'updatedAt', label: '更新时间', type: 'date', required: true },
  { key: 'createdAt', label: '创建时间', type: 'date' },
  { key: 'spatialExtent', label: '空间范围', type: 'text', placeholder: 'WGS84 包围盒' },
  { key: 'lineage', label: '血缘', type: 'textarea', placeholder: '上游系统、加工步骤、更新频率' },
  { key: 'qualityNote', label: '质量说明', type: 'textarea', placeholder: '已知问题、抽样结论、使用限制' },
  { key: 'tags', label: '标签', type: 'tags', placeholder: '用逗号分隔' },
];

export function metaPathOf(file) {
  return `${file}${META_SUFFIX}`;
}

export function readMeta(file) {
  const p = metaPathOf(file);
  try {
    return { meta: JSON.parse(fs.readFileSync(p, 'utf8')), metaFile: p, exists: true };
  } catch {
    return { meta: {}, metaFile: p, exists: false };
  }
}

export function writeMeta(file, patch) {
  const { meta } = readMeta(file);
  const next = { ...meta, ...patch };
  for (const k of Object.keys(next)) {
    if (next[k] === '' || next[k] === null || next[k] === undefined) delete next[k];
  }
  next.__updatedAt = new Date().toISOString();
  fs.writeFileSync(metaPathOf(file), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function metaCompleteness(meta) {
  const required = META_SCHEMA.filter((s) => s.required).map((s) => s.key);
  const optional = META_SCHEMA.filter((s) => !s.required).map((s) => s.key);
  const filled = required.filter((k) => meta[k] !== undefined && meta[k] !== '');
  const optionalFilled = optional.filter((k) => meta[k] !== undefined && meta[k] !== '');
  return {
    required: required.length,
    requiredFilled: filled.length,
    optional: optional.length,
    optionalFilled: optionalFilled.length,
    missing: required.filter((k) => meta[k] === undefined || meta[k] === ''),
    ratio: Number((filled.length / required.length).toFixed(2)),
  };
}

/* ------------------------------ 目录树 ------------------------------ */

export function idOf(dataDir, full) {
  return path.relative(path.dirname(dataDir), full).replace(/\\/g, '/');
}

export function buildTree(dataDir) {
  const root = {
    id: idOf(dataDir, dataDir),
    name: path.basename(dataDir) || 'data',
    type: 'folder',
    icon: 'root',
    depth: 0,
    children: [],
  };
  scan(dataDir, root, 0, dataDir);
  return root;
}

function scan(dir, node, depth, dataDir) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const folders = [];
  const files = [];
  for (const e of entries) {
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const isGov = e.name === '_governed';
      const isRep = e.name === '_reports';
      const child = {
        id: idOf(dataDir, full),
        name: isGov ? '治理输出' : isRep ? '治理报告' : e.name,
        rawName: e.name,
        type: 'folder',
        icon: isGov ? 'gov' : isRep ? 'report' : 'folder',
        depth: depth + 1,
        children: [],
      };
      if (depth < 4) scan(full, child, depth + 1, dataDir);
      folders.push(child);
      continue;
    }
    if (e.name.endsWith(META_SUFFIX)) continue;
    const ext = path.extname(e.name).toLowerCase();
    if (!GEO_EXT.has(ext) && ext !== '.md') continue;
    const st = fs.statSync(full);
    files.push({
      id: idOf(dataDir, full),
      name: e.name,
      type: ext === '.md' ? 'doc' : 'dataset',
      ext,
      size: st.size,
      mtime: st.mtimeMs,
      hasMeta: fs.existsSync(metaPathOf(full)),
      depth: depth + 1,
    });
  }
  const collator = new Intl.Collator('zh-Hans-CN');
  folders.sort((a, b) => collator.compare(a.name, b.name));
  files.sort((a, b) => collator.compare(a.name, b.name));
  node.children = [...folders, ...files];
}

/** 统计：目录下数据集数量 */
export function countDatasets(node) {
  if (node.type === 'dataset') return 1;
  return (node.children || []).reduce((a, c) => a + countDatasets(c), 0);
}