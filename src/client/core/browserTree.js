/**
 * browserTree.js — Browser 树模型
 *
 * 对齐 QGIS 的 QgsDataItem 语义（见 docs/adr/0002 与考证报告）：
 *
 *   · 三态状态机：NotPopulated → Populating → Populated
 *   · hasChildren() 在未填充时**一律返回 true**（乐观显示展开箭头）
 *   · 懒加载：展开才扫描
 *   · 刷新是差分合并（按 class + path 比对），不是重建
 *   · 能力位（capabilities）驱动 UI：能否有子项、能否拖、能否重命名
 *
 * 这是纯数据模型，不含 UI 也不含文件系统访问——
 * 子项由注入的 loader 异步取回。
 */

/* ============================== 常量 ============================== */

export const ItemState = {
  NotPopulated: 'not-populated',
  Populating: 'populating',
  Populated: 'populated',
};

export const ItemType = {
  Collection: 'collection',
  Directory: 'directory',
  Layer: 'layer',
  Error: 'error',
  Favorites: 'favorites',
  Project: 'project',
  Custom: 'custom',
};

/** 能力位（对应 Qgis::BrowserItemCapability） */
export const Capability = {
  Fertile: 1 << 0, // 能创建子项
  Fast: 1 << 1, // 子项可在主线程同步建
  Collapse: 1 << 2, // 忽略展开态（避免触发网络）
  Rename: 1 << 3,
  Delete: 1 << 4,
  ItemRepresentsFile: 1 << 5,
  RefreshChildrenWhenItemIsRefreshed: 1 << 6,
  ReadOnly: 1 << 7,
};

/* ============================== 节点 ============================== */

let seq = 0;
export function __resetBrowserSeq() {
  seq = 0;
}

/**
 * 建一个 Browser 节点。
 * @param {object} opts
 * @param {string} opts.type        ItemType
 * @param {string} opts.path        唯一路径（也是 id）
 * @param {string} [opts.name]
 * @param {string} [opts.providerKey] 'special:Home' / 'ogr' / ...
 * @param {number} [opts.capabilities]
 * @param {number} [opts.layerType]  BrowserLayerType，决定图标
 */
export function createItem(opts) {
  seq += 1;
  return {
    type: opts.type || ItemType.Collection,
    path: opts.path || `item:${seq}`,
    name: opts.name || '',
    providerKey: opts.providerKey || '',
    capabilities: opts.capabilities === undefined ? Capability.Fertile : opts.capabilities,
    layerType: opts.layerType || null,
    state: ItemState.NotPopulated,
    children: [],
    /** 已展开（UI 状态，随节点存但序列化时剔除） */
    expanded: opts.expanded === true,
    /** 错误信息（type=Error 或加载失败时） */
    error: opts.error || null,
    /** 运行时附加（如 gpkg 图层数、文件大小） */
    meta: opts.meta || null,
    sortKey: opts.sortKey || opts.name || '',
  };
}

/** 目录节点 */
export function createDirectory(path, name, opts = {}) {
  return createItem({
    type: ItemType.Directory,
    path,
    name,
    providerKey: opts.providerKey || 'special:Drives',
    capabilities: Capability.Fertile | Capability.Fast | Capability.ItemRepresentsFile,
    sortKey: opts.sortKey,
    meta: opts.meta,
  });
}

/** 图层节点（叶子，双击加入项目） */
export function createLayerItem(opts) {
  return createItem({
    type: ItemType.Layer,
    path: opts.path,
    name: opts.name,
    providerKey: opts.providerKey || 'ogr',
    capabilities: Capability.ItemRepresentsFile | Capability.Fast,
    layerType: opts.layerType || 'Vector',
    meta: opts.meta || null,
    sortKey: opts.name,
  });
}

/** 集合节点（数据库连接、gpkg 容器等） */
export function createCollection(path, name, opts = {}) {
  return createItem({
    type: ItemType.Collection,
    path,
    name,
    providerKey: opts.providerKey || '',
    capabilities: opts.capabilities === undefined ? Capability.Fertile : opts.capabilities,
    sortKey: opts.sortKey,
    meta: opts.meta,
  });
}

/** 错误节点 */
export function createErrorItem(path, message) {
  return createItem({
    type: ItemType.Error,
    path,
    name: message,
    capabilities: 0,
    error: message,
  });
}

/* ============================== 能力查询 ============================== */

export function canFetchMore(item) {
  return item && item.state === ItemState.NotPopulated && (item.capabilities & Capability.Fertile) !== 0;
}

/** 未填充时乐观返回 true（QGIS 行为：先显示展开箭头，展开才知道有没有） */
export function hasChildren(item) {
  if (!item) return false;
  if (item.state === ItemState.Populated) return item.children.length > 0;
  return (item.capabilities & Capability.Fertile) !== 0;
}

export function isLayer(item) {
  return item && item.type === ItemType.Layer;
}

export function isDirectory(item) {
  return item && item.type === ItemType.Directory;
}

export function isExpandable(item) {
  return hasChildren(item);
}

/* ============================== 加载 / 刷新 ============================== */

/**
 * 填充一个节点的子项。
 * @param {object} item
 * @param {(item) => Promise<Array>} loader 返回子项数组
 */
export async function populate(item, loader) {
  if (!item || item.state === ItemState.Populating) return item;
  if (item.state === ItemState.Populated) return item;
  item.state = ItemState.Populating;
  try {
    const children = await loader(item);
    item.children = sortItems(children || []);
    item.state = ItemState.Populated;
    item.error = null;
  } catch (err) {
    item.children = [createErrorItem(`${item.path}#error`, String(err.message || err))];
    item.state = ItemState.Populated;
    item.error = String(err.message || err);
  }
  return item;
}

/**
 * 差分刷新（QGIS 的 refresh(children) 语义）：
 *   · 消失的删掉
 *   · 同名同类型的保留对象，递归刷新其子项
 *   · 新增的追加
 *
 * @param {object} item
 * @param {Array} nextChildren 新取回的子项
 */
export function refreshChildren(item, nextChildren) {
  if (!item) return item;
  const incoming = nextChildren || [];
  const byKey = new Map();
  for (const child of incoming) byKey.set(`${child.type}:${child.path}`, child);

  const merged = [];
  const existingList = item.children || [];
  for (const existing of existingList) {
    const key = `${existing.type}:${existing.path}`;
    const fresh = byKey.get(key);
    if (!fresh) continue; // 消失
    byKey.delete(key);
    // 保留对象身份：就地更新可变字段，不返回新对象
    if (fresh.name) existing.name = fresh.name;
    if (fresh.meta !== undefined) existing.meta = fresh.meta;
    if (fresh.layerType) existing.layerType = fresh.layerType;
    // 递归刷新已填充且声明要递归的子项
    if (existing.state === ItemState.Populated && (existing.capabilities & Capability.RefreshChildrenWhenItemIsRefreshed) !== 0) {
      refreshChildren(existing, existing.children);
    }
    merged.push(existing);
  }
  for (const fresh of byKey.values()) merged.push(fresh);

  item.children = sortItems(merged);
  item.state = ItemState.Populated;
  return item;
}

/** 退回未填充（QGIS 的 depopulate） */
export function depopulate(item) {
  if (!item) return item;
  for (const child of item.children || []) depopulate(child);
  item.children = [];
  item.state = ItemState.NotPopulated;
  return item;
}

/** 排序：目录优先，再按 localeAware 名称；sortKey 有值时优先 */
export function sortItems(items) {
  const collator = new Intl.Collator('zh-Hans-CN');
  return [...(items || [])].sort((a, b) => {
    if (a.sortKey && b.sortKey && a.sortKey !== b.sortKey) return collator.compare(a.sortKey, b.sortKey);
    const aDir = a.type === ItemType.Directory || a.type === ItemType.Collection || a.type === ItemType.Favorites ? 0 : 1;
    const bDir = b.type === ItemType.Directory || b.type === ItemType.Collection || b.type === ItemType.Favorites ? 0 : 1;
    if (aDir !== bDir) return aDir - bDir;
    return collator.compare(a.name, b.name);
  });
}

/* ============================== 查找 ============================== */

export function findItem(items, path) {
  for (const item of items || []) {
    if (item.path === path) return item;
    const hit = findItem(item.children, path);
    if (hit) return hit;
  }
  return null;
}

/** 深度优先遍历 */
export function walkItems(items, visit, depth = 0) {
  for (const item of items || []) {
    visit(item, depth);
    if (item.children && item.children.length) walkItems(item.children, visit, depth + 1);
  }
}

/** 已展开路径集合（持久化用） */
export function expandedPaths(items) {
  const out = [];
  walkItems(items, (item) => {
    if (item.expanded && hasChildren(item)) out.push(item.path);
  });
  return out;
}

/** 按展开路径恢复 */
export function applyExpandedPaths(items, paths) {
  const set = new Set(paths || []);
  walkItems(items, (item) => {
    item.expanded = set.has(item.path);
  });
  return items;
}

/* ============================== 过滤 ============================== */

export const FilterMode = {
  Normal: 'normal',
  Wildcards: 'wildcards',
  Regex: 'regex',
};

/**
 * 编译过滤模式（QGIS 三种模式语义不同，不能统一成 contains）：
 *   Normal    → 按 | 切分，每段包成 *text* 再通配化（包含语义）
 *   Wildcards → 按 | 切分，原样当通配
 *   Regex     → 整串一条正则，不按 | 切分
 */
export function compileFilter(text, mode = FilterMode.Normal, caseSensitive = false) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const flags = caseSensitive ? '' : 'i';

  if (mode === FilterMode.Regex) {
    try {
      return new RegExp(raw, flags);
    } catch {
      return null; // 非法正则当无过滤
    }
  }

  const parts = raw.split('|').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;

  const sources = parts.map((part) => {
    const pattern = mode === FilterMode.Normal ? `*${part}*` : part;
    // Qt 的 wildcardToRegularExpression 结果在首尾都锚定，
    // 所以 Wildcards 模式是「整串匹配」而不是「包含」。
    return `^(?:${wildcardToRegexSource(pattern)})$`;
  });
  try {
    return new RegExp(sources.join('|'), flags);
  } catch {
    return null;
  }
}

/** 通配符转正则片段：* → .*，? → . */
function wildcardToRegexSource(pattern) {
  let out = '';
  for (const ch of pattern) {
    if (ch === '*') out += '.*';
    else if (ch === '?') out += '.';
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return out;
}

/**
 * 过滤树：命中自身、任一祖先或任一后代都保留（QGIS 的路径保留语义）。
 * @returns {Set<string>} 需要显示的 path 集合
 */
export function filterPaths(items, regex) {
  if (!regex) return null; // null = 不过滤
  const keep = new Set();

  const markAncestors = (pathChain) => {
    for (const p of pathChain) keep.add(p);
  };

  const walk = (list, chain) => {
    for (const item of list || []) {
      const selfHit = regex.test(item.name || '');
      const childChain = [...chain, item.path];
      const before = keep.size;
      const subtreeKeep = new Set();
      if (item.children && item.children.length) {
        walk(item.children, childChain);
        for (const c of item.children) {
          if (keep.has(c.path)) subtreeKeep.add(c.path);
        }
      }
      if (selfHit || subtreeKeep.size) {
        markAncestors(childChain);
      }
    }
  };

  walk(items, []);
  return keep;
}