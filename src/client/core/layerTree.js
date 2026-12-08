/**
 * layerTree.js — 图层树模型
 *
 * 这是项目的状态核心，不含任何 UI。UI 只是它的一个渲染器。
 * 语义对齐 QGIS 的 QgsLayerTreeNode / QgsLayerTreeGroup / QgsLayerTreeLayer：
 *
 *   · 节点只有两类：group 与 layer
 *   · 可见性三态：true（全开）/ false（全关）/ 'partial'（子节点不一致）
 *   · Z 序：数组越靠前画得越靠上（数组索引 0 = 最上层）
 *   · 互斥组：组内同时只有一个子节点可见
 *   · 渲染器分类作为图层的子节点出现，可单独勾选
 *
 * 所有变更函数都返回新树（不可变），便于 React 与撤销。
 */

/* ============================== 节点构造 ============================== */

let seq = 0;
function nextId(prefix) {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

/** 重置 id 计数器（仅测试用） */
export function __resetIdSeq() {
  seq = 0;
}

/**
 * 建一个组。
 * @param {object} opts
 * @param {string} [opts.name]
 * @param {boolean} [opts.mutuallyExclusive] 互斥组
 * @param {boolean} [opts.renderAsGroup] 子图层拍平后整体渲染
 */
export function createGroup(opts = {}) {
  return {
    kind: 'group',
    id: opts.id || nextId('grp'),
    name: opts.name || '组',
    children: opts.children || [],
    checked: opts.checked === undefined ? true : opts.checked,
    expanded: opts.expanded === undefined ? true : opts.expanded,
    mutuallyExclusive: opts.mutuallyExclusive === true,
    renderAsGroup: opts.renderAsGroup === true,
  };
}

/**
 * 建一个图层节点。
 * @param {object} opts
 * @param {string} opts.sourceId   数据源 id（abs:… / data/… / pg:…）
 * @param {string} [opts.name]
 * @param {string} [opts.layerName] GeoPackage 图层名
 */
export function createLayer(opts = {}) {
  return {
    kind: 'layer',
    id: opts.id || nextId('lyr'),
    name: opts.name || opts.sourceId || '图层',
    sourceId: opts.sourceId || '',
    layerName: opts.layerName || null,
    checked: opts.checked === undefined ? true : opts.checked,
    expanded: opts.expanded === false ? false : true,
    filter: opts.filter || '',
    style: opts.style || null,
    renderer: opts.renderer || null,
    /** 运行时状态，不序列化 */
    runtime: opts.runtime || null,
  };
}

/* ============================== 可见性 ============================== */

/**
 * 节点自身的勾选位（QGIS 的 itemVisibilityChecked）。
 * 与祖先、子节点完全无关。
 */
export function nodeChecked(node) {
  return node.checked === true;
}

/**
 * 节点的实际可见性（QGIS 的 isVisible）：
 * 自己勾选 **且所有祖先都勾选**。
 *
 * 注意：取消勾选组不会改写子节点的勾选位，只是让它们不可见。
 */
export function isNodeVisible(node, ancestors = []) {
  if (!node.checked) return false;
  for (const a of ancestors) if (!a.checked) return false;
  return true;
}

/**
 * 复选框的显示状态。
 * QGIS 的组复选框是**二元**的——只反映自身勾选位，不由子节点推导。
 * 三态（PartiallyChecked）只存在于旧工程文件的兼容读取，现代面板不出现。
 */
export function checkboxState(node) {
  return node.checked === true;
}

/** 组内是否有任何一个可见子节点（用于渲染时的弱化样式，不用于复选框） */
export function groupHasVisibleChild(node) {
  if (node.kind !== 'group') return false;
  return (node.children || []).some((c) => c.checked === true);
}

/* ============================== 树遍历 ============================== */

/** 深度优先遍历，回调 (node, parent, depth) */
export function walk(nodes, visit, parent = null, depth = 0) {
  for (const node of nodes || []) {
    visit(node, parent, depth);
    if (node.kind === 'group') walk(node.children, visit, node, depth + 1);
  }
}

/** 按 id 找节点，返回 { node, parent, index, siblings } */
export function findNode(nodes, id, parent = null) {
  for (let i = 0; i < (nodes || []).length; i++) {
    const node = nodes[i];
    if (node.id === id) return { node, parent, index: i, siblings: nodes };
    if (node.kind === 'group') {
      const hit = findNode(node.children, id, node);
      if (hit) return hit;
    }
  }
  return null;
}

/** 所有图层节点（扁平） */
export function allLayers(nodes) {
  const out = [];
  walk(nodes, (n) => {
    if (n.kind === 'layer') out.push(n);
  });
  return out;
}

/** 有效可见的图层，按绘制顺序（Z 序：数组越靠前越上层，绘制时应逆序） */
export function visibleLayers(nodes) {
  const out = [];
  const walkVisible = (list, ancestors) => {
    for (const node of list || []) {
      const visible = node.checked === true && ancestors.every((a) => a.checked === true);
      if (node.kind === 'layer') {
        if (visible) out.push(node);
      } else {
        walkVisible(node.children, [...ancestors, node]);
      }
    }
  };
  walkVisible(nodes, []);
  return out;
}

/* ============================== 变更操作 ============================== */

/** 不可变替换某个节点 */
export function replaceNode(nodes, id, updater) {
  return (nodes || []).map((node) => {
    if (node.id === id) {
      const next = updater(node);
      return typeof next === 'function' ? next(node) : next;
    }
    if (node.kind === 'group') {
      const kids = replaceNode(node.children, id, updater);
      return kids === node.children ? node : { ...node, children: kids };
    }
    return node;
  });
}

/**
 * 点击复选框（QGIS `setData(CheckStateRole)` 的完整状态机）。
 *
 *   @param {boolean} value      目标勾选状态
 *   @param {boolean} hierarchical Ctrl 按住时为 true
 *
 * 规则（源码逐条对应）：
 *   1. 想勾选 + 节点无子节点 → 勾选自己，并向上勾选所有祖先
 *   2. hierarchical（Ctrl）→ 递归写自己 + 全部子孙
 *   3. 其它 → 只改自己
 */
export function applyCheck(nodes, id, value, hierarchical = false) {
  const hit = findNode(nodes, id);
  if (!hit) return nodes;
  const { node, parent } = hit;
  const hasChildren = node.kind === 'group' && node.children.length > 0;

  // 规则 1：勾选叶子 → 连带祖先
  if (value === true && !hasChildren) {
    let next = setSelfChecked(nodes, id, true);
    let p = parent;
    while (p) {
      next = setSelfChecked(next, p.id, true);
      const up = findNode(next, p.id);
      p = up ? up.parent : null;
    }
    return next;
  }

  // 规则 2：Ctrl → 递归
  if (hierarchical) return setRecursive(nodes, id, value);

  // 规则 3：只改自己
  return setSelfChecked(nodes, id, value);
}

/** 只改自身勾选位，不动子孙 */
function setSelfChecked(nodes, id, value) {
  return replaceNode(nodes, id, (node) => ({ ...node, checked: value === true }));
}

/** 递归写自己与全部子孙的勾选位（尊重互斥组的「只有一个」约束走 setRecursive 的调用方处理） */
export function setRecursive(nodes, id, value) {
  return replaceNode(nodes, id, (node) => {
    if (value !== true) {
      const off = (n) =>
        n.kind === 'layer' ? { ...n, checked: false } : { ...n, checked: false, children: n.children.map(off) };
      return off(node);
    }
    // 打开：互斥组内只允许一个
    const on = (n, isRoot) => {
      if (n.kind === 'layer') return { ...n, checked: true };
      const exclusiveIdx = n.mutuallyExclusive ? ensureExclusiveIndex(n) : -1;
      const children = n.children.map((child, i) => {
        if (n.mutuallyExclusive && exclusiveIdx >= 0) {
          return i === exclusiveIdx ? on(child, false) : forceOff(child);
        }
        return on(child, false);
      });
      return { ...n, checked: true, children };
    };
    const formatted = on(node, true);
    return formatted;
  });
}

function forceOff(node) {
  if (node.kind === 'layer') return { ...node, checked: false };
  return { ...node, checked: false, children: node.children.map(forceOff) };
}

/** 互斥组：取第一个已勾选的直接子节点；都没有则 0（若有子节点） */
function ensureExclusiveIndex(group) {
  const idx = (group.children || []).findIndex((c) => c.checked === true);
  if (idx >= 0) return idx;
  return group.children.length ? 0 : -1;
}

/** 取消勾选自己也连同所有祖先取消（QGIS 的 setItemVisibilityCheckedParentRecursive） */
export function uncheckWithAncestors(nodes, id) {
  const hit = findNode(nodes, id);
  if (!hit) return nodes;
  let next = setSelfChecked(nodes, id, false);
  let p = hit.parent;
  while (p) {
    next = setSelfChecked(next, p.id, false);
    const up = findNode(next, p.id);
    p = up ? up.parent : null;
  }
  return next;
}

/** 勾选自己也连带所有祖先（菜单项 Check and All its Parents） */
export function checkWithAncestors(nodes, id) {
  const hit = findNode(nodes, id);
  if (!hit) return nodes;
  let next = setSelfChecked(nodes, id, true);
  let p = hit.parent;
  while (p) {
    next = setSelfChecked(next, p.id, true);
    const up = findNode(next, p.id);
    p = up ? up.parent : null;
  }
  return next;
}

/** 切换（无 Ctrl）：按当前自身勾选位取反，走 applyCheck */
export function toggleChecked(nodes, id) {
  const hit = findNode(nodes, id);
  if (!hit) return nodes;
  return applyCheck(nodes, id, hit.node.checked !== true, false);
}

/**
 * 互斥组联动：节点被打开时，同组其他直接子节点全部关闭。
 * 若唯一的选中项被关闭，则整组无选中（不是回退到上一个）。
 */
export function enforceExclusiveOnOpen(nodes, id) {
  const hit = findNode(nodes, id);
  if (!hit) return nodes;
  const parent = hit.parent;
  if (!parent || parent.kind !== 'group' || !parent.mutuallyExclusive) return nodes;
  if (hit.node.checked !== true) return nodes;

  return replaceNode(nodes, parent.id, (group) => ({
    ...group,
    children: group.children.map((child) => (child.id === id ? child : forceOff(child))),
  }));
}

/** 旧名保留：切换可见性并处理互斥组 */
export function toggleCheckedExclusive(nodes, id) {
  const hit = findNode(nodes, id);
  if (!hit) return nodes;
  const next = applyCheck(nodes, id, hit.node.checked !== true, false);
  return enforceExclusiveOnOpen(next, id);
}

/** 重命名 */
export function renameNode(nodes, id, name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return nodes;
  return replaceNode(nodes, id, (node) => ({ ...node, name: trimmed }));
}

/** 展开/折叠 */
export function setExpanded(nodes, id, expanded) {
  return replaceNode(nodes, id, (node) => ({ ...node, expanded: expanded === true }));
}

/** 设置子集表达式 */
export function setFilter(nodes, id, filter) {
  return replaceNode(nodes, id, (node) => (node.kind === 'layer' ? { ...node, filter: String(filter || '') } : node));
}

/** 设置样式 */
export function setStyle(nodes, id, style) {
  return replaceNode(nodes, id, (node) => (node.kind === 'layer' ? { ...node, style: { ...(node.style || {}), ...style } } : node));
}

/** 设置渲染器（含分类子节点） */
export function setRenderer(nodes, id, renderer) {
  return replaceNode(nodes, id, (node) => (node.kind === 'layer' ? { ...node, renderer } : node));
}

/** 切换某个渲染器分类的可见性 */
export function setCategoryChecked(nodes, layerId, categoryIndex, checked) {
  return replaceNode(nodes, layerId, (node) => {
    if (node.kind !== 'layer' || !node.renderer || !Array.isArray(node.renderer.categories)) return node;
    const categories = node.renderer.categories.map((c, i) => (i === categoryIndex ? { ...c, checked: checked === true } : c));
    return { ...node, renderer: { ...node.renderer, categories } };
  });
}

/* ------------------------------ 插入 / 移动 / 删除 ------------------------------ */

/** 在指定父节点（或根）的指定位置插入节点 */
export function insertNode(nodes, parentId, index, node) {
  if (!parentId) {
    const copy = [...nodes];
    const at = index === undefined || index < 0 ? copy.length : Math.min(index, copy.length);
    copy.splice(at, 0, node);
    return copy;
  }
  return replaceNode(nodes, parentId, (group) => {
    if (group.kind !== 'group') return group;
    const children = [...group.children];
    const at = index === undefined || index < 0 ? children.length : Math.min(index, children.length);
    children.splice(at, 0, node);
    return { ...group, children };
  });
}

/** 移除节点，返回 [新树, 被移除的节点] */
export function removeNode(nodes, id) {
  const hit = findNode(nodes, id);
  if (!hit) return [nodes, null];
  const { parent, siblings, index } = hit;
  const next = siblings.filter((_, i) => i !== index);
  if (!parent) return [next, hit.node];
  return [replaceNode(nodes, parent.id, (g) => ({ ...g, children: next })), hit.node];
}

/**
 * 把节点移动到目标父节点的指定位置。
 *
 * `targetIndex` 的语义是**移动完成后节点在目标兄弟数组里的下标**（0 = 最上层）。
 * 拖拽落点的"插入到第 N 行之前"需要在调用方换算，见 dropRowToIndex()。
 *
 * 目标父节点为 null 表示根层。禁止把组拖进自己的后代（会形成环）。
 */
export function moveNode(nodes, id, targetParentId, targetIndex) {
  if (id === targetParentId) return nodes;

  const hit = findNode(nodes, id);
  if (!hit) return nodes;

  // 环检测：目标父节点不能是自身或自身的后代
  if (targetParentId) {
    let descendant = false;
    walk(hit.node.kind === 'group' ? hit.node.children : [], (n) => {
      if (n.id === targetParentId) descendant = true;
    });
    if (descendant) return nodes;
  }

  const [without, removed] = removeNode(nodes, id);
  if (!removed) return nodes;

  // 目标位置按"移除后"的数组计算；目标数组可能因移除而缩短
  let index = targetIndex;
  if (typeof index !== 'number' || index < 0) index = undefined;
  return insertNode(without, targetParentId, index, removed);
}

/**
 * 把拖拽落点行号换算成 moveNode 需要的最终下标。
 * @param {number} dropRow   落点在**移动前**数组中的行号（插入到该行之前）
 * @param {number} sourceIndex 被拖节点在移动前数组中的行号
 */
export function dropRowToIndex(dropRow, sourceIndex) {
  return dropRow > sourceIndex ? dropRow - 1 : dropRow;
}

/** 相对位移（上移/下移一位） */
export function moveByOffset(nodes, id, offset) {
  const hit = findNode(nodes, id);
  if (!hit) return nodes;
  const finalIndex = hit.index + offset;
  if (finalIndex < 0 || finalIndex >= hit.siblings.length) return nodes;
  const parentId = hit.parent ? hit.parent.id : null;
  return moveNode(nodes, id, parentId, finalIndex);
}

/** 把节点移到最顶 / 最底 */
export function moveToEdge(nodes, id, edge) {
  const hit = findNode(nodes, id);
  if (!hit) return nodes;
  const parentId = hit.parent ? hit.parent.id : null;
  const lastIndex = hit.siblings.length - 1;
  return moveNode(nodes, id, parentId, edge === 'top' ? 0 : lastIndex);
}

/** 把若干节点收进一个新组（QGIS 的 Group Selected） */
export function groupSelected(nodes, ids, groupName = '组') {
  const valid = ids.filter((id) => findNode(nodes, id));
  if (valid.length < 1) return nodes;

  // 以最靠上的那个的位置作为插入点
  const positions = valid.map((id) => {
    const hit = findNode(nodes, id);
    return { id, parentId: hit.parent ? hit.parent.id : null, index: hit.index, hit };
  });
  const sameParent = positions.every((p) => p.parentId === positions[0].parentId);
  const anchor = positions.sort((a, b) => a.index - b.index)[0];

  const extracted = [];
  let next = nodes;
  for (const id of valid) {
    const [rest, removed] = removeNode(next, id);
    next = rest;
    if (removed) extracted.push(removed);
  }
  // 保持原有相对顺序
  extracted.sort((a, b) => {
    const ai = positions.find((p) => p.id === a.id);
    const bi = positions.find((p) => p.id === b.id);
    return (ai ? ai.index : 0) - (bi ? bi.index : 0);
  });

  const group = createGroup({ name: groupName, children: extracted });
  if (sameParent) {
    return insertNode(next, anchor.parentId, anchor.index, group);
  }
  return insertNode(next, null, undefined, group);
}

/* ============================== 序列化 ============================== */

/** 序列化为项目文件里的图层树（剔除运行时状态） */
export function serializeTree(nodes) {
  return (nodes || []).map((node) => {
    if (node.kind === 'group') {
      return {
        kind: 'group',
        id: node.id,
        name: node.name,
        checked: node.checked === true,
        expanded: node.expanded === true,
        mutuallyExclusive: node.mutuallyExclusive === true,
        renderAsGroup: node.renderAsGroup === true,
        children: serializeTree(node.children),
      };
    }
    return {
      kind: 'layer',
      id: node.id,
      name: node.name,
      sourceId: node.sourceId,
      layerName: node.layerName,
      checked: node.checked === true,
      expanded: node.expanded === true,
      filter: node.filter || '',
      style: node.style || null,
      renderer: node.renderer
        ? {
            type: node.renderer.type,
            field: node.renderer.field || null,
            categories: (node.renderer.categories || []).map((c) => ({
              value: c.value,
              label: c.label,
              color: c.color,
              checked: c.checked !== false,
            })),
          }
        : null,
    };
  });
}

/** 从项目文件恢复图层树 */
export function deserializeTree(data) {
  if (!Array.isArray(data)) return [];
  return data.map((raw) => {
    if (raw.kind === 'group') {
      return createGroup({
        id: raw.id,
        name: raw.name,
        checked: raw.checked !== false,
        expanded: raw.expanded !== false,
        mutuallyExclusive: raw.mutuallyExclusive === true,
        renderAsGroup: raw.renderAsGroup === true,
        children: deserializeTree(raw.children),
      });
    }
    return createLayer({
      id: raw.id,
      name: raw.name,
      sourceId: raw.sourceId,
      layerName: raw.layerName,
      checked: raw.checked !== false,
      expanded: raw.expanded !== false,
      filter: raw.filter || '',
      style: raw.style || null,
      renderer: raw.renderer || null,
    });
  });
}