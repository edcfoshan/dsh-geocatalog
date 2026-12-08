/**
 * project.js — 项目对象
 *
 * 项目 = 图层树 + 地图视图 + 元信息。它是可序列化的纯数据，
 * 不含文件系统操作（那在 Host 侧的 projectFile.mjs）。
 *
 * 格式参照 QGIS 的 .qgz 字段组织，但不做 zip 包装：
 *   .qgz 打包是因为要装二进制缩略图与符号库，我们没有这些。
 */

import { serializeTree, deserializeTree, createGroup, createLayer } from './layerTree.js';

export const PROJECT_FORMAT = 'geocatalog-project';
export const PROJECT_VERSION = 1;
export const PROJECT_EXT = '.geocat.json';

/** 新建空项目 */
export function createProject(opts = {}) {
  const now = new Date().toISOString();
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: opts.name || '未命名项目',
    description: opts.description || '',
    createdAt: opts.createdAt || now,
    updatedAt: now,
    /** 项目坐标系。目前恒为 EPSG:4326，保留字段以便将来支持 */
    crs: opts.crs || 'EPSG:4326',
    /** 地图视图（地图画布打开时恢复） */
    mapView: opts.mapView || { center: [104.0, 34.5], zoom: 4 },
    /** 图层树（数组顺序 = Z 序，索引 0 最上层） */
    layers: opts.layers || [],
  };
}

/** 序列化为可写盘的普通对象 */
export function serializeProject(project) {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: project.name,
    description: project.description || '',
    createdAt: project.createdAt,
    updatedAt: project.updatedAt || new Date().toISOString(),
    crs: project.crs || 'EPSG:4326',
    mapView: project.mapView || { center: [104.0, 34.5], zoom: 4 },
    layers: serializeTree(project.layers || []),
  };
}

/**
 * 从磁盘内容恢复项目。
 * 容错：格式不对抛错，但图层项有问题时跳过该层并记录到 warnings，
 * 因为"打开一个旧项目"比"严格校验"更重要。
 */
export function deserializeProject(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('项目内容为空或不是对象');
  if (raw.format && raw.format !== PROJECT_FORMAT) {
    throw new Error(`不是 GeoCatalog 项目文件（format=${raw.format}）`);
  }
  if (typeof raw.version === 'number' && raw.version > PROJECT_VERSION) {
    throw new Error(`项目版本 ${raw.version} 高于本程序支持的 ${PROJECT_VERSION}`);
  }
  const warnings = [];
  let layers = [];
  try {
    layers = deserializeTree(raw.layers || []);
  } catch (err) {
    warnings.push(`图层树解析失败：${err.message}`);
    layers = [];
  }
  // 剔除结构不完整的图层
  const valid = [];
  const check = (nodes) => {
    for (const n of nodes) {
      if (n.kind === 'layer') {
        if (!n.sourceId) {
          warnings.push(`跳过缺少数据源的图层「${n.name}」`);
          continue;
        }
        valid.push(n);
      } else {
        const before = valid.length;
        check(n.children || []);
        if (valid.length === before && (n.children || []).length) {
          warnings.push(`组「${n.name}」的子项全部无效`);
        }
      }
    }
  };
  check(layers);

  return {
    project: {
      ...createProject({
        name: raw.name || '未命名项目',
        description: raw.description || '',
        createdAt: raw.createdAt,
        crs: raw.crs,
        mapView: raw.mapView,
        layers,
      }),
      updatedAt: raw.updatedAt || new Date().toISOString(),
    },
    warnings,
  };
}

/** 校验项目对象，返回问题列表（空数组 = 合法） */
export function validateProject(project) {
  const issues = [];
  if (!project || typeof project !== 'object') return ['项目不是对象'];
  if (project.format !== PROJECT_FORMAT) issues.push(`format 应为 ${PROJECT_FORMAT}`);
  if (!project.name) issues.push('缺少项目名');
  if (!Array.isArray(project.layers)) issues.push('layers 应为数组');

  const ids = new Set();
  const walk = (nodes, path) => {
    (nodes || []).forEach((node, i) => {
      const where = `${path}[${i}]`;
      if (!node.id) issues.push(`${where} 缺少 id`);
      else if (ids.has(node.id)) issues.push(`${where} id 重复：${node.id}`);
      else ids.add(node.id);
      if (node.kind === 'layer' && !node.sourceId) issues.push(`${where} 图层缺少 sourceId`);
      if (node.kind === 'group') walk(node.children, `${where}.children`);
    });
  };
  walk(project.layers, 'layers');
  return issues;
}

/** 项目统计（界面状态栏用） */
export function projectStats(project) {
  let layerCount = 0;
  let groupCount = 0;
  let filteredCount = 0;
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (n.kind === 'layer') {
        layerCount++;
        if (n.filter) filteredCount++;
      } else {
        groupCount++;
        walk(n.children);
      }
    }
  };
  walk(project.layers);
  return { layerCount, groupCount, filteredCount };
}

/** 项目名 → 文件名 */
export function projectFileName(name) {
  const safe = String(name || '未命名项目')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80);
  return `${safe}${PROJECT_EXT}`;
}

/* ------------------------------ 便捷构造 ------------------------------ */

/** 从一个数据源条目建图层节点 */
export function layerFromSource(entry) {
  return createLayer({
    name: entry.name,
    sourceId: entry.id,
    layerName: entry.layer || null,
  });
}

/** 把一组数据源条目包进新组 */
export function groupFromSources(entries, groupName = '新建组') {
  return createGroup({
    name: groupName,
    children: entries.map(layerFromSource),
  });
}