// 由 scripts/build.mjs 从 plugin/src-ui/ 生成。请勿直接编辑此文件。
// 源码在 plugin/src-ui/，改完运行 npm run build。
window.__ModuleLoader__.load({
  id: 'dsh-geocatalog',
  factory(require) {
    const module = { exports: {} };
    const exports = module.exports;
    var __create = Object.create;
    var __defProp = Object.defineProperty;
    var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
    var __getOwnPropNames = Object.getOwnPropertyNames;
    var __getProtoOf = Object.getPrototypeOf;
    var __hasOwnProp = Object.prototype.hasOwnProperty;
    var __esm = (fn, res, err) => function __init() {
      if (err) throw err[0];
      try {
        return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
      } catch (e) {
        throw err = [e], e;
      }
    };
    var __export = (target, all) => {
      for (var name in all)
        __defProp(target, name, { get: all[name], enumerable: true });
    };
    var __copyProps = (to, from, except, desc) => {
      if (from && typeof from === "object" || typeof from === "function") {
        for (let key of __getOwnPropNames(from))
          if (!__hasOwnProp.call(to, key) && key !== except)
            __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
      }
      return to;
    };
    var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
      // If the importer is in node compatibility mode or this is not an ESM
      // file that has been converted to a CommonJS file using a Babel-
      // compatible transform (i.e. "__esModule" has not been set), then set
      // "default" to the CommonJS "module.exports" for node compatibility.
      isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
      mod
    ));
    var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

    // src/client/core/browserTree.js
    var browserTree_exports = {};
    __export(browserTree_exports, {
      Capability: () => Capability,
      FilterMode: () => FilterMode,
      ItemState: () => ItemState,
      ItemType: () => ItemType,
      __resetBrowserSeq: () => __resetBrowserSeq,
      applyExpandedPaths: () => applyExpandedPaths,
      canFetchMore: () => canFetchMore,
      compileFilter: () => compileFilter,
      createCollection: () => createCollection,
      createDirectory: () => createDirectory,
      createErrorItem: () => createErrorItem,
      createItem: () => createItem,
      createLayerItem: () => createLayerItem,
      depopulate: () => depopulate,
      expandedPaths: () => expandedPaths,
      filterPaths: () => filterPaths,
      findItem: () => findItem,
      hasChildren: () => hasChildren,
      isDirectory: () => isDirectory,
      isExpandable: () => isExpandable,
      isLayer: () => isLayer,
      populate: () => populate,
      refreshChildren: () => refreshChildren,
      sortItems: () => sortItems,
      walkItems: () => walkItems
    });
    function __resetBrowserSeq() {
      seq = 0;
    }
    function createItem(opts) {
      seq += 1;
      return {
        type: opts.type || ItemType.Collection,
        path: opts.path || `item:${seq}`,
        name: opts.name || "",
        providerKey: opts.providerKey || "",
        capabilities: opts.capabilities === void 0 ? Capability.Fertile : opts.capabilities,
        layerType: opts.layerType || null,
        state: ItemState.NotPopulated,
        children: [],
        /** 已展开（UI 状态，随节点存但序列化时剔除） */
        expanded: opts.expanded === true,
        /** 错误信息（type=Error 或加载失败时） */
        error: opts.error || null,
        /** 运行时附加（如 gpkg 图层数、文件大小） */
        meta: opts.meta || null,
        sortKey: opts.sortKey || opts.name || ""
      };
    }
    function createDirectory(path, name, opts = {}) {
      return createItem({
        type: ItemType.Directory,
        path,
        name,
        providerKey: opts.providerKey || "special:Drives",
        capabilities: Capability.Fertile | Capability.Fast | Capability.ItemRepresentsFile,
        sortKey: opts.sortKey,
        meta: opts.meta
      });
    }
    function createLayerItem(opts) {
      return createItem({
        type: ItemType.Layer,
        path: opts.path,
        name: opts.name,
        providerKey: opts.providerKey || "ogr",
        capabilities: Capability.ItemRepresentsFile | Capability.Fast,
        layerType: opts.layerType || "Vector",
        meta: opts.meta || null,
        sortKey: opts.name
      });
    }
    function createCollection(path, name, opts = {}) {
      return createItem({
        type: ItemType.Collection,
        path,
        name,
        providerKey: opts.providerKey || "",
        capabilities: opts.capabilities === void 0 ? Capability.Fertile : opts.capabilities,
        sortKey: opts.sortKey,
        meta: opts.meta
      });
    }
    function createErrorItem(path, message) {
      return createItem({
        type: ItemType.Error,
        path,
        name: message,
        capabilities: 0,
        error: message
      });
    }
    function canFetchMore(item) {
      return item && item.state === ItemState.NotPopulated && (item.capabilities & Capability.Fertile) !== 0;
    }
    function hasChildren(item) {
      if (!item) return false;
      if (item.state === ItemState.Populated) return item.children.length > 0;
      return (item.capabilities & Capability.Fertile) !== 0;
    }
    function isLayer(item) {
      return item && item.type === ItemType.Layer;
    }
    function isDirectory(item) {
      return item && item.type === ItemType.Directory;
    }
    function isExpandable(item) {
      return hasChildren(item);
    }
    async function populate(item, loader) {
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
    function refreshChildren(item, nextChildren) {
      if (!item) return item;
      const incoming = nextChildren || [];
      const byKey = /* @__PURE__ */ new Map();
      for (const child of incoming) byKey.set(`${child.type}:${child.path}`, child);
      const merged = [];
      const existingList = item.children || [];
      for (const existing of existingList) {
        const key = `${existing.type}:${existing.path}`;
        const fresh = byKey.get(key);
        if (!fresh) continue;
        byKey.delete(key);
        if (fresh.name) existing.name = fresh.name;
        if (fresh.meta !== void 0) existing.meta = fresh.meta;
        if (fresh.layerType) existing.layerType = fresh.layerType;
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
    function depopulate(item) {
      if (!item) return item;
      for (const child of item.children || []) depopulate(child);
      item.children = [];
      item.state = ItemState.NotPopulated;
      return item;
    }
    function sortItems(items) {
      const collator = new Intl.Collator("zh-Hans-CN");
      return [...items || []].sort((a, b) => {
        if (a.sortKey && b.sortKey && a.sortKey !== b.sortKey) return collator.compare(a.sortKey, b.sortKey);
        const aDir = a.type === ItemType.Directory || a.type === ItemType.Collection || a.type === ItemType.Favorites ? 0 : 1;
        const bDir = b.type === ItemType.Directory || b.type === ItemType.Collection || b.type === ItemType.Favorites ? 0 : 1;
        if (aDir !== bDir) return aDir - bDir;
        return collator.compare(a.name, b.name);
      });
    }
    function findItem(items, path) {
      for (const item of items || []) {
        if (item.path === path) return item;
        const hit = findItem(item.children, path);
        if (hit) return hit;
      }
      return null;
    }
    function walkItems(items, visit, depth = 0) {
      for (const item of items || []) {
        visit(item, depth);
        if (item.children && item.children.length) walkItems(item.children, visit, depth + 1);
      }
    }
    function expandedPaths(items) {
      const out = [];
      walkItems(items, (item) => {
        if (item.expanded && hasChildren(item)) out.push(item.path);
      });
      return out;
    }
    function applyExpandedPaths(items, paths) {
      const set = new Set(paths || []);
      walkItems(items, (item) => {
        item.expanded = set.has(item.path);
      });
      return items;
    }
    function compileFilter(text, mode = FilterMode.Normal, caseSensitive = false) {
      const raw = String(text || "").trim();
      if (!raw) return null;
      const flags = caseSensitive ? "" : "i";
      if (mode === FilterMode.Regex) {
        try {
          return new RegExp(raw, flags);
        } catch {
          return null;
        }
      }
      const parts = raw.split("|").map((s) => s.trim()).filter(Boolean);
      if (!parts.length) return null;
      const sources = parts.map((part) => {
        const pattern = mode === FilterMode.Normal ? `*${part}*` : part;
        return `^(?:${wildcardToRegexSource(pattern)})$`;
      });
      try {
        return new RegExp(sources.join("|"), flags);
      } catch {
        return null;
      }
    }
    function wildcardToRegexSource(pattern) {
      let out = "";
      for (const ch of pattern) {
        if (ch === "*") out += ".*";
        else if (ch === "?") out += ".";
        else out += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      }
      return out;
    }
    function filterPaths(items, regex) {
      if (!regex) return null;
      const keep = /* @__PURE__ */ new Set();
      const markAncestors = (pathChain) => {
        for (const p of pathChain) keep.add(p);
      };
      const walk2 = (list, chain) => {
        for (const item of list || []) {
          const selfHit = regex.test(item.name || "");
          const childChain = [...chain, item.path];
          const before = keep.size;
          const subtreeKeep = /* @__PURE__ */ new Set();
          if (item.children && item.children.length) {
            walk2(item.children, childChain);
            for (const c of item.children) {
              if (keep.has(c.path)) subtreeKeep.add(c.path);
            }
          }
          if (selfHit || subtreeKeep.size) {
            markAncestors(childChain);
          }
        }
      };
      walk2(items, []);
      return keep;
    }
    var ItemState, ItemType, Capability, seq, FilterMode;
    var init_browserTree = __esm({
      "src/client/core/browserTree.js"() {
        ItemState = {
          NotPopulated: "not-populated",
          Populating: "populating",
          Populated: "populated"
        };
        ItemType = {
          Collection: "collection",
          Directory: "directory",
          Layer: "layer",
          Error: "error",
          Favorites: "favorites",
          Project: "project",
          Custom: "custom"
        };
        Capability = {
          Fertile: 1 << 0,
          // 能创建子项
          Fast: 1 << 1,
          // 子项可在主线程同步建
          Collapse: 1 << 2,
          // 忽略展开态（避免触发网络）
          Rename: 1 << 3,
          Delete: 1 << 4,
          ItemRepresentsFile: 1 << 5,
          RefreshChildrenWhenItemIsRefreshed: 1 << 6,
          ReadOnly: 1 << 7
        };
        seq = 0;
        FilterMode = {
          Normal: "normal",
          Wildcards: "wildcards",
          Regex: "regex"
        };
      }
    });

    // src/client/core/layerTree.js
    var layerTree_exports = {};
    __export(layerTree_exports, {
      __resetIdSeq: () => __resetIdSeq,
      allLayers: () => allLayers,
      applyCheck: () => applyCheck,
      checkWithAncestors: () => checkWithAncestors,
      checkboxState: () => checkboxState,
      createGroup: () => createGroup,
      createLayer: () => createLayer,
      deserializeTree: () => deserializeTree,
      dropRowToIndex: () => dropRowToIndex,
      enforceExclusiveOnOpen: () => enforceExclusiveOnOpen,
      findNode: () => findNode,
      groupHasVisibleChild: () => groupHasVisibleChild,
      groupSelected: () => groupSelected,
      insertNode: () => insertNode,
      isNodeVisible: () => isNodeVisible,
      moveByOffset: () => moveByOffset,
      moveNode: () => moveNode,
      moveToEdge: () => moveToEdge,
      nodeChecked: () => nodeChecked,
      removeNode: () => removeNode,
      renameNode: () => renameNode,
      replaceNode: () => replaceNode,
      serializeTree: () => serializeTree,
      setCategoryChecked: () => setCategoryChecked,
      setExpanded: () => setExpanded,
      setFilter: () => setFilter,
      setRecursive: () => setRecursive,
      setRenderer: () => setRenderer,
      setStyle: () => setStyle,
      toggleChecked: () => toggleChecked,
      toggleCheckedExclusive: () => toggleCheckedExclusive,
      uncheckWithAncestors: () => uncheckWithAncestors,
      visibleLayers: () => visibleLayers,
      walk: () => walk
    });
    function nextId(prefix) {
      seq2 += 1;
      return `${prefix}-${Date.now().toString(36)}-${seq2}`;
    }
    function __resetIdSeq() {
      seq2 = 0;
    }
    function createGroup(opts = {}) {
      return {
        kind: "group",
        id: opts.id || nextId("grp"),
        name: opts.name || "\u7EC4",
        children: opts.children || [],
        checked: opts.checked === void 0 ? true : opts.checked,
        expanded: opts.expanded === void 0 ? true : opts.expanded,
        mutuallyExclusive: opts.mutuallyExclusive === true,
        renderAsGroup: opts.renderAsGroup === true
      };
    }
    function createLayer(opts = {}) {
      return {
        kind: "layer",
        id: opts.id || nextId("lyr"),
        name: opts.name || opts.sourceId || "\u56FE\u5C42",
        sourceId: opts.sourceId || "",
        layerName: opts.layerName || null,
        checked: opts.checked === void 0 ? true : opts.checked,
        expanded: opts.expanded === false ? false : true,
        filter: opts.filter || "",
        style: opts.style || null,
        renderer: opts.renderer || null,
        /** 运行时状态，不序列化 */
        runtime: opts.runtime || null
      };
    }
    function nodeChecked(node) {
      return node.checked === true;
    }
    function isNodeVisible(node, ancestors = []) {
      if (!node.checked) return false;
      for (const a of ancestors) if (!a.checked) return false;
      return true;
    }
    function checkboxState(node) {
      return node.checked === true;
    }
    function groupHasVisibleChild(node) {
      if (node.kind !== "group") return false;
      return (node.children || []).some((c) => c.checked === true);
    }
    function walk(nodes, visit, parent = null, depth = 0) {
      for (const node of nodes || []) {
        visit(node, parent, depth);
        if (node.kind === "group") walk(node.children, visit, node, depth + 1);
      }
    }
    function findNode(nodes, id, parent = null) {
      for (let i = 0; i < (nodes || []).length; i++) {
        const node = nodes[i];
        if (node.id === id) return { node, parent, index: i, siblings: nodes };
        if (node.kind === "group") {
          const hit = findNode(node.children, id, node);
          if (hit) return hit;
        }
      }
      return null;
    }
    function allLayers(nodes) {
      const out = [];
      walk(nodes, (n) => {
        if (n.kind === "layer") out.push(n);
      });
      return out;
    }
    function visibleLayers(nodes) {
      const out = [];
      const walkVisible = (list, ancestors) => {
        for (const node of list || []) {
          const visible = node.checked === true && ancestors.every((a) => a.checked === true);
          if (node.kind === "layer") {
            if (visible) out.push(node);
          } else {
            walkVisible(node.children, [...ancestors, node]);
          }
        }
      };
      walkVisible(nodes, []);
      return out;
    }
    function replaceNode(nodes, id, updater) {
      return (nodes || []).map((node) => {
        if (node.id === id) {
          const next = updater(node);
          return typeof next === "function" ? next(node) : next;
        }
        if (node.kind === "group") {
          const kids = replaceNode(node.children, id, updater);
          return kids === node.children ? node : { ...node, children: kids };
        }
        return node;
      });
    }
    function applyCheck(nodes, id, value, hierarchical = false) {
      const hit = findNode(nodes, id);
      if (!hit) return nodes;
      const { node, parent } = hit;
      const hasChildren2 = node.kind === "group" && node.children.length > 0;
      if (value === true && !hasChildren2) {
        let next = setSelfChecked(nodes, id, true);
        let p = parent;
        while (p) {
          next = setSelfChecked(next, p.id, true);
          const up = findNode(next, p.id);
          p = up ? up.parent : null;
        }
        return next;
      }
      if (hierarchical) return setRecursive(nodes, id, value);
      return setSelfChecked(nodes, id, value);
    }
    function setSelfChecked(nodes, id, value) {
      return replaceNode(nodes, id, (node) => ({ ...node, checked: value === true }));
    }
    function setRecursive(nodes, id, value) {
      return replaceNode(nodes, id, (node) => {
        if (value !== true) {
          const off = (n) => n.kind === "layer" ? { ...n, checked: false } : { ...n, checked: false, children: n.children.map(off) };
          return off(node);
        }
        const on = (n, isRoot) => {
          if (n.kind === "layer") return { ...n, checked: true };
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
      if (node.kind === "layer") return { ...node, checked: false };
      return { ...node, checked: false, children: node.children.map(forceOff) };
    }
    function ensureExclusiveIndex(group) {
      const idx = (group.children || []).findIndex((c) => c.checked === true);
      if (idx >= 0) return idx;
      return group.children.length ? 0 : -1;
    }
    function uncheckWithAncestors(nodes, id) {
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
    function checkWithAncestors(nodes, id) {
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
    function toggleChecked(nodes, id) {
      const hit = findNode(nodes, id);
      if (!hit) return nodes;
      return applyCheck(nodes, id, hit.node.checked !== true, false);
    }
    function enforceExclusiveOnOpen(nodes, id) {
      const hit = findNode(nodes, id);
      if (!hit) return nodes;
      const parent = hit.parent;
      if (!parent || parent.kind !== "group" || !parent.mutuallyExclusive) return nodes;
      if (hit.node.checked !== true) return nodes;
      return replaceNode(nodes, parent.id, (group) => ({
        ...group,
        children: group.children.map((child) => child.id === id ? child : forceOff(child))
      }));
    }
    function toggleCheckedExclusive(nodes, id) {
      const hit = findNode(nodes, id);
      if (!hit) return nodes;
      const next = applyCheck(nodes, id, hit.node.checked !== true, false);
      return enforceExclusiveOnOpen(next, id);
    }
    function renameNode(nodes, id, name) {
      const trimmed = String(name || "").trim();
      if (!trimmed) return nodes;
      return replaceNode(nodes, id, (node) => ({ ...node, name: trimmed }));
    }
    function setExpanded(nodes, id, expanded) {
      return replaceNode(nodes, id, (node) => ({ ...node, expanded: expanded === true }));
    }
    function setFilter(nodes, id, filter) {
      return replaceNode(nodes, id, (node) => node.kind === "layer" ? { ...node, filter: String(filter || "") } : node);
    }
    function setStyle(nodes, id, style) {
      return replaceNode(nodes, id, (node) => node.kind === "layer" ? { ...node, style: { ...node.style || {}, ...style } } : node);
    }
    function setRenderer(nodes, id, renderer) {
      return replaceNode(nodes, id, (node) => node.kind === "layer" ? { ...node, renderer } : node);
    }
    function setCategoryChecked(nodes, layerId, categoryIndex, checked) {
      return replaceNode(nodes, layerId, (node) => {
        if (node.kind !== "layer" || !node.renderer || !Array.isArray(node.renderer.categories)) return node;
        const categories = node.renderer.categories.map((c, i) => i === categoryIndex ? { ...c, checked: checked === true } : c);
        return { ...node, renderer: { ...node.renderer, categories } };
      });
    }
    function insertNode(nodes, parentId, index, node) {
      if (!parentId) {
        const copy = [...nodes];
        const at = index === void 0 || index < 0 ? copy.length : Math.min(index, copy.length);
        copy.splice(at, 0, node);
        return copy;
      }
      return replaceNode(nodes, parentId, (group) => {
        if (group.kind !== "group") return group;
        const children = [...group.children];
        const at = index === void 0 || index < 0 ? children.length : Math.min(index, children.length);
        children.splice(at, 0, node);
        return { ...group, children };
      });
    }
    function removeNode(nodes, id) {
      const hit = findNode(nodes, id);
      if (!hit) return [nodes, null];
      const { parent, siblings, index } = hit;
      const next = siblings.filter((_, i) => i !== index);
      if (!parent) return [next, hit.node];
      return [replaceNode(nodes, parent.id, (g) => ({ ...g, children: next })), hit.node];
    }
    function moveNode(nodes, id, targetParentId, targetIndex) {
      if (id === targetParentId) return nodes;
      const hit = findNode(nodes, id);
      if (!hit) return nodes;
      if (targetParentId) {
        let descendant = false;
        walk(hit.node.kind === "group" ? hit.node.children : [], (n) => {
          if (n.id === targetParentId) descendant = true;
        });
        if (descendant) return nodes;
      }
      const [without, removed] = removeNode(nodes, id);
      if (!removed) return nodes;
      let index = targetIndex;
      if (typeof index !== "number" || index < 0) index = void 0;
      return insertNode(without, targetParentId, index, removed);
    }
    function dropRowToIndex(dropRow, sourceIndex) {
      return dropRow > sourceIndex ? dropRow - 1 : dropRow;
    }
    function moveByOffset(nodes, id, offset) {
      const hit = findNode(nodes, id);
      if (!hit) return nodes;
      const finalIndex = hit.index + offset;
      if (finalIndex < 0 || finalIndex >= hit.siblings.length) return nodes;
      const parentId = hit.parent ? hit.parent.id : null;
      return moveNode(nodes, id, parentId, finalIndex);
    }
    function moveToEdge(nodes, id, edge) {
      const hit = findNode(nodes, id);
      if (!hit) return nodes;
      const parentId = hit.parent ? hit.parent.id : null;
      const lastIndex = hit.siblings.length - 1;
      return moveNode(nodes, id, parentId, edge === "top" ? 0 : lastIndex);
    }
    function groupSelected(nodes, ids, groupName = "\u7EC4") {
      const valid = ids.filter((id) => findNode(nodes, id));
      if (valid.length < 1) return nodes;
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
      extracted.sort((a, b) => {
        const ai = positions.find((p) => p.id === a.id);
        const bi = positions.find((p) => p.id === b.id);
        return (ai ? ai.index : 0) - (bi ? bi.index : 0);
      });
      const group = createGroup({ name: groupName, children: extracted });
      if (sameParent) {
        return insertNode(next, anchor.parentId, anchor.index, group);
      }
      return insertNode(next, null, void 0, group);
    }
    function serializeTree(nodes) {
      return (nodes || []).map((node) => {
        if (node.kind === "group") {
          return {
            kind: "group",
            id: node.id,
            name: node.name,
            checked: node.checked === true,
            expanded: node.expanded === true,
            mutuallyExclusive: node.mutuallyExclusive === true,
            renderAsGroup: node.renderAsGroup === true,
            children: serializeTree(node.children)
          };
        }
        return {
          kind: "layer",
          id: node.id,
          name: node.name,
          sourceId: node.sourceId,
          layerName: node.layerName,
          checked: node.checked === true,
          expanded: node.expanded === true,
          filter: node.filter || "",
          style: node.style || null,
          renderer: node.renderer ? {
            type: node.renderer.type,
            field: node.renderer.field || null,
            categories: (node.renderer.categories || []).map((c) => ({
              value: c.value,
              label: c.label,
              color: c.color,
              checked: c.checked !== false
            }))
          } : null
        };
      });
    }
    function deserializeTree(data) {
      if (!Array.isArray(data)) return [];
      return data.map((raw) => {
        if (raw.kind === "group") {
          return createGroup({
            id: raw.id,
            name: raw.name,
            checked: raw.checked !== false,
            expanded: raw.expanded !== false,
            mutuallyExclusive: raw.mutuallyExclusive === true,
            renderAsGroup: raw.renderAsGroup === true,
            children: deserializeTree(raw.children)
          });
        }
        return createLayer({
          id: raw.id,
          name: raw.name,
          sourceId: raw.sourceId,
          layerName: raw.layerName,
          checked: raw.checked !== false,
          expanded: raw.expanded !== false,
          filter: raw.filter || "",
          style: raw.style || null,
          renderer: raw.renderer || null
        });
      });
    }
    var seq2;
    var init_layerTree = __esm({
      "src/client/core/layerTree.js"() {
        seq2 = 0;
      }
    });

    // plugin/src-ui/index.jsx
    var index_exports = {};
    __export(index_exports, {
      apply: () => apply,
      inject: () => inject
    });
    module.exports = __toCommonJS(index_exports);

    // plugin/src-ui/jsx.js
    var import_react = __toESM(require("react"), 1);
    var h = import_react.default.createElement;
    var Fragment = import_react.default.Fragment;

    // plugin/src-ui/ui.jsx
    var T = {
      bar: "var(--dsw-alias-border-l1)",
      barStrong: "var(--dsw-alias-border-l2)",
      bg0: "var(--dsw-alias-bg-base)",
      bg1: "var(--dsw-alias-bg-layer-1)",
      bg2: "var(--dsw-alias-bg-layer-2)",
      overlay: "var(--dsw-alias-bg-overlay)",
      t1: "var(--dsw-alias-label-primary)",
      t2: "var(--dsw-alias-label-secondary)",
      t3: "var(--dsw-alias-label-tertiary)",
      accent: "var(--dsw-alias-brand-primary)",
      err: "var(--dsw-alias-state-error-primary)",
      ok: "var(--dsw-alias-state-success-primary)",
      warn: "var(--dsw-alias-state-warn-primary)"
    };
    var ICONS = {
      addLayer: "M12 5v14M5 12h14",
      browser: "M3 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z",
      layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
      zoomLayer: "M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4",
      zoomFull: "M3 3h6v2H5v4H3zM15 3h6v6h-2V5h-4zM3 15h2v4h4v2H3zM19 15h2v6h-6v-2h4z",
      filter: "M3 5h18l-7 8v6l-4-2v-4z",
      props: "M4 6h16M4 12h16M4 18h10",
      refresh: "M20 12a8 8 0 11-2.3-5.6M20 4v4h-4",
      remove: "M6 6l12 12M18 6L6 12",
      up: "M12 19V5M6 11l6-6 6 6",
      down: "M12 5v14M6 13l6 6 6-6",
      importFile: "M12 3v12M8 11l4 4 4-4M4 19h16",
      table: "M4 5h16v14H4zM4 10h16M10 10v9",
      meta: "M6 3h9l3 3v15H6zM9 9h6M9 13h6M9 17h4",
      shield: "M12 3l7 3v5c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z",
      info: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 8v.5M12 11v5",
      folder: "M3 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z",
      folderOpen: "M3 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v1H3zM3 10h18l-2 8H3z",
      point: "M12 8a4 4 0 100 8 4 4 0 000-8z",
      line: "M3 17l6-8 4 5 8-9",
      poly: "M3 8l6-5 8 3-2 9-9 1z",
      db: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6",
      home: "M3 11l9-8 9 8M6 9v11h12V9",
      drive: "M4 5h16v6H4zM4 13h16v6H4zM7 8h.01M7 16h.01",
      star: "M12 3l2.6 6.1 6.4.6-4.8 4.3 1.4 6.3L12 17l-5.6 3.3L7.8 14 3 9.7l6.4-.6z",
      bookmark: "M6 3h12v18l-6-4-6 4z",
      project: "M4 4h7l2 2h7v14H4z",
      eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z",
      warn: "M12 3l9 16H3zM12 9v4M12 16v.5",
      error: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 8v5M12 16v.5",
      loading: "M12 3a9 9 0 019 9",
      trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
      copy: "M8 8h12v12H8zM4 4h12v4",
      save: "M5 3h11l3 3v15H5zM8 3v6h7V3M8 14h8v7H8z",
      open: "M3 6h6l2 2h10v11H3z",
      chevronRight: "M9 6l6 6-6 6",
      chevronDown: "M6 9l6 6 6-6",
      drag: "M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01"
    };
    function Icon({ name, size = 16, color, className }) {
      const d = ICONS[name] || ICONS.info;
      return /* @__PURE__ */ h(
        "svg",
        {
          width: size,
          height: size,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: color || "currentColor",
          strokeWidth: 1.7,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": "true",
          className,
          style: { display: "block", flex: "0 0 auto" }
        },
        /* @__PURE__ */ h("path", { d })
      );
    }
    function CatalogIcon({ size = 16 }) {
      return /* @__PURE__ */ h("svg", { width: size, height: size, viewBox: "0 0 24 24", "aria-hidden": "true", style: { display: "block" } }, /* @__PURE__ */ h("circle", { cx: "12", cy: "12", r: "10", fill: "none", stroke: "currentColor", strokeWidth: "1.7" }), /* @__PURE__ */ h("path", { d: "M2 12h20M12 2c3.2 2.8 3.2 17.2 0 20M12 2c-3.2 2.8-3.2 17.2 0 20", fill: "none", stroke: "currentColor", strokeWidth: "1.4", opacity: "0.75" }), /* @__PURE__ */ h("circle", { cx: "16.4", cy: "8.2", r: "1.9", fill: "#b4762a" }));
    }
    function ToolButton({ icon, label, onClick, active, disabled, title, compact }) {
      return /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          onClick,
          disabled,
          title: title || label,
          "aria-label": label || title,
          style: {
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            height: 26,
            padding: compact ? "0 5px" : "0 8px",
            fontSize: 12,
            borderRadius: 3,
            border: `1px solid ${active ? T.accent : "transparent"}`,
            background: active ? `color-mix(in srgb, ${T.accent} 14%, transparent)` : "transparent",
            color: disabled ? T.t3 : T.t1,
            cursor: disabled ? "default" : "pointer",
            opacity: disabled ? 0.5 : 1,
            whiteSpace: "nowrap"
          }
        },
        icon && /* @__PURE__ */ h(Icon, { name: icon, size: 15 }),
        label && /* @__PURE__ */ h("span", null, label)
      );
    }
    function PanelHeader({ title, right, onCollapse }) {
      return /* @__PURE__ */ h(
        "div",
        {
          style: {
            display: "flex",
            alignItems: "center",
            gap: 6,
            height: 24,
            padding: "0 8px",
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: 0.3,
            textTransform: "uppercase",
            color: T.t2,
            background: T.bg2,
            borderBottom: `1px solid ${T.bar}`,
            flex: "0 0 auto",
            userSelect: "none"
          }
        },
        /* @__PURE__ */ h("span", { style: { flex: 1 } }, title),
        right,
        onCollapse && /* @__PURE__ */ h(
          "button",
          {
            type: "button",
            onClick: onCollapse,
            title: "\u6536\u8D77\u9762\u677F",
            style: { border: 0, background: "transparent", color: T.t3, cursor: "pointer", fontSize: 11, padding: "0 2px" }
          },
          "\u25BE"
        )
      );
    }
    function Checkbox({ state, onChange, title, disabled }) {
      const isPartial = state === "partial";
      return /* @__PURE__ */ h(
        "input",
        {
          type: "checkbox",
          checked: state === true || isPartial,
          ref: (el) => {
            if (el) el.indeterminate = isPartial;
          },
          disabled,
          onChange: (e) => onChange(e.target.checked),
          onClick: (e) => e.stopPropagation(),
          title,
          style: { margin: 0, cursor: disabled ? "default" : "pointer", flex: "0 0 auto" }
        }
      );
    }
    function InlineEdit({ value, onCommit, onCancel }) {
      return /* @__PURE__ */ h(
        "input",
        {
          defaultValue: value,
          autoFocus: true,
          onFocus: (e) => e.target.select(),
          onBlur: (e) => onCommit(e.target.value),
          onKeyDown: (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onCommit(e.currentTarget.value);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onCancel();
            }
            e.stopPropagation();
          },
          style: {
            flex: 1,
            minWidth: 0,
            height: 18,
            fontSize: 12,
            padding: "0 3px",
            border: `1px solid ${T.accent}`,
            borderRadius: 2,
            background: T.bg0,
            color: T.t1,
            outline: "none"
          }
        }
      );
    }
    function ContextMenu({ x, y, items, onClose }) {
      if (!items || !items.length) return null;
      const width = 210;
      const left = Math.min(x, window.innerWidth - width - 8);
      const top = Math.min(y, window.innerHeight - Math.min(items.length * 26 + 8, 400));
      return /* @__PURE__ */ h(
        "div",
        {
          onClick: onClose,
          onContextMenu: (e) => {
            e.preventDefault();
            onClose();
          },
          style: { position: "fixed", inset: 0, zIndex: 60 }
        },
        /* @__PURE__ */ h(
          "div",
          {
            onClick: (e) => e.stopPropagation(),
            style: {
              position: "fixed",
              left,
              top,
              minWidth: width,
              maxHeight: 400,
              overflow: "auto",
              background: T.overlay,
              border: `1px solid ${T.bar}`,
              borderRadius: 4,
              boxShadow: "0 8px 24px rgba(0,0,0,0.22)",
              padding: 3,
              zIndex: 61
            }
          },
          items.map(
            (item, i) => item === "---" ? /* @__PURE__ */ h("div", { key: `sep-${i}`, style: { height: 1, background: T.bar, margin: "3px 4px" } }) : /* @__PURE__ */ h(
              "button",
              {
                key: item.label + i,
                type: "button",
                disabled: item.disabled,
                onClick: () => {
                  onClose();
                  item.onClick && item.onClick();
                },
                style: {
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  width: "100%",
                  border: 0,
                  background: item.checked ? `color-mix(in srgb, ${T.accent} 12%, transparent)` : "transparent",
                  color: item.disabled ? T.t3 : T.t1,
                  fontSize: 12,
                  padding: "5px 8px",
                  borderRadius: 3,
                  cursor: item.disabled ? "default" : "pointer",
                  textAlign: "left",
                  opacity: item.disabled ? 0.55 : 1
                }
              },
              /* @__PURE__ */ h("span", { style: { width: 14, display: "inline-flex" } }, item.checked ? "\u2713" : item.icon ? /* @__PURE__ */ h(Icon, { name: item.icon, size: 13 }) : null),
              /* @__PURE__ */ h("span", { style: { flex: 1 } }, item.label),
              item.hint && /* @__PURE__ */ h("span", { style: { fontSize: 10.5, color: T.t3 } }, item.hint)
            )
          )
        )
      );
    }
    function EmptyHint({ children }) {
      return /* @__PURE__ */ h("div", { style: { padding: 12, fontSize: 11.5, color: T.t3, lineHeight: 1.7 } }, children);
    }
    function Splitter({ direction = "col", onDrag }) {
      return /* @__PURE__ */ h(
        "div",
        {
          onPointerDown: (e) => {
            e.preventDefault();
            const startX = e.clientX;
            const startY = e.clientY;
            const move = (ev) => onDrag({ dx: ev.clientX - startX, dy: ev.clientY - startY, x: ev.clientX, y: ev.clientY });
            const up = () => {
              window.removeEventListener("pointermove", move);
              window.removeEventListener("pointerup", up);
            };
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up);
          },
          style: {
            [direction === "col" ? "width" : "height"]: 4,
            flex: `0 0 4px`,
            cursor: direction === "col" ? "col-resize" : "row-resize",
            background: "transparent"
          }
        }
      );
    }

    // plugin/src-ui/Panel.jsx
    var import_react5 = require("react");

    // plugin/src-ui/BrowserPanel.jsx
    var import_react2 = require("react");

    // plugin/src-ui/api.js
    var BASE = "/geocatalog";
    async function jfetch(url, opts = {}) {
      const res = await fetch(url, {
        headers: { "content-type": "application/json" },
        ...opts,
        body: opts.body ? JSON.stringify(opts.body) : void 0
      });
      const text = await res.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        throw new Error("\u54CD\u5E94\u4E0D\u662F JSON\uFF1A" + text.slice(0, 120));
      }
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    }
    var api = {
      health: () => jfetch(`${BASE}/api/health`),
      /** 磁盘浏览 */
      browse: (dirPath) => jfetch(`${BASE}/api/browse?path=${encodeURIComponent(dirPath || "")}`),
      /** 把一个文件展开为可添加的图层 */
      fileLayers: (filePath) => jfetch(`${BASE}/api/file/layers?path=${encodeURIComponent(filePath)}`),
      /** 引用 / 复制导入 */
      importFile: (filePath, mode = "reference") => jfetch(`${BASE}/api/import`, { method: "POST", body: { path: filePath, mode } }),
      /** 图层详情（含几何与分析） */
      dataset: (id, { geom = true, limit = 5e4, where = "" } = {}) => {
        const qs = new URLSearchParams({ geom: geom ? "1" : "0", limit: String(limit) });
        if (where && where.trim()) qs.set("where", where.trim());
        return jfetch(`${BASE}/api/dataset/${encodeURIComponent(id)}?${qs}`);
      },
      /** 元数据 */
      meta: (id) => jfetch(`${BASE}/api/meta/${encodeURIComponent(id)}`),
      saveMeta: (id, meta) => jfetch(`${BASE}/api/meta/${encodeURIComponent(id)}`, { method: "PUT", body: { meta } }),
      /** 治理 */
      fix: (id, fixes) => jfetch(`${BASE}/api/fix/${encodeURIComponent(id)}`, { method: "POST", body: { fixes } }),
      exportAs: (id, format) => jfetch(`${BASE}/api/export/${encodeURIComponent(id)}`, { method: "POST", body: { format } }),
      /** 项目文件 */
      listProjects: () => jfetch(`${BASE}/api/project/list`),
      loadProject: (name) => jfetch(`${BASE}/api/project/load?name=${encodeURIComponent(name)}`),
      saveProject: (name, project) => jfetch(`${BASE}/api/project/save`, { method: "POST", body: { name, project } }),
      deleteProject: (name) => jfetch(`${BASE}/api/project/delete`, { method: "POST", body: { name } }),
      /** 版本化 */
      versioningStatus: (ids) => jfetch(`${BASE}/api/versioning/status`, { method: "POST", body: { ids } }),
      setVersioned: (id, versioned) => jfetch(`${BASE}/api/versioning/toggle`, { method: "POST", body: { id, versioned } }),
      versionLog: (id) => jfetch(`${BASE}/api/versioning/log?id=${encodeURIComponent(id)}`),
      restoreVersion: (id, hash) => jfetch(`${BASE}/api/versioning/restore`, { method: "POST", body: { id, hash } }),
      commitNow: (ids, message) => jfetch(`${BASE}/api/versioning/commit`, { method: "POST", body: { ids, message } }),
      /** 交给 Agent */
      handoff: (payload) => jfetch(`${BASE}/api/handoff`, { method: "POST", body: payload })
    };

    // plugin/src-ui/BrowserPanel.jsx
    init_browserTree();
    function iconForEntry(entry) {
      if (entry.kind === "folder" || entry.kind === "drive" || entry.kind === "special") return "folder";
      const ext = String(entry.ext || "").toLowerCase();
      if (ext === ".gpkg") return "db";
      if (ext === ".shp") return "poly";
      if (ext === ".geojson" || ext === ".json" || ext === ".topojson") return "line";
      if (ext === ".csv" || ext === ".tsv") return "table";
      return "table";
    }
    function toNode(entry) {
      const kindIcon = iconForEntry(entry);
      if (entry.kind === "folder" || entry.kind === "drive" || entry.kind === "special") {
        return createItem({
          type: ItemType.Directory,
          path: entry.path,
          name: entry.label || entry.name,
          providerKey: entry.kind === "special" ? "special:Home" : "special:Drives",
          capabilities: Capability.Fertile | Capability.Fast | Capability.ItemRepresentsFile,
          meta: { kind: entry.kind, icon: kindIcon },
          sortKey: entry.kind === "folder" ? `0${entry.name}` : `1${entry.label || entry.name}`
        });
      }
      return createItem({
        type: entry.layerable ? ItemType.Layer : ItemType.Custom,
        path: entry.path,
        name: entry.name,
        providerKey: "ogr",
        capabilities: entry.layerable ? Capability.ItemRepresentsFile | Capability.Fast : Capability.Fast,
        layerType: entry.multiLayer ? "Vector" : "Vector",
        meta: { ...entry, icon: kindIcon },
        sortKey: `1${entry.name}`
      });
    }
    function BrowserPanel({ onAddLayers, onMessage, width }) {
      const [roots, setRoots] = (0, import_react2.useState)([]);
      const [tree, setTree] = (0, import_react2.useState)([]);
      const [loading, setLoading] = (0, import_react2.useState)(true);
      const [error, setError] = (0, import_react2.useState)(null);
      const [filterText, setFilterText] = (0, import_react2.useState)("");
      const [filterMode, setFilterMode] = (0, import_react2.useState)(FilterMode.Normal);
      const [caseSensitive, setCaseSensitive] = (0, import_react2.useState)(false);
      const [showFilter, setShowFilter] = (0, import_react2.useState)(false);
      const [ctxMenu, setCtxMenu] = (0, import_react2.useState)(null);
      const [renaming, setRenaming] = (0, import_react2.useState)(null);
      const [version, setVersion] = (0, import_react2.useState)(0);
      const rerender = () => setVersion((v) => v + 1);
      const toggleExpand = (0, import_react2.useCallback)(
        async (node) => {
          node.expanded = !node.expanded;
          rerender();
          if (node.expanded && canFetchMore(node)) {
            await populate(node, async (item) => {
              const res = await api.browse(item.path);
              return (res.entries || []).map(toNode);
            });
            rerender();
          }
        },
        []
      );
      (0, import_react2.useEffect)(() => {
        (async () => {
          try {
            const res = await api.browse("");
            const nodes = (res.entries || []).map(toNode);
            setRoots(nodes);
            setTree(nodes);
            setLoading(false);
          } catch (e) {
            setError(e.message);
            setLoading(false);
          }
        })();
      }, []);
      const refreshNode = async (node) => {
        if (node.state === ItemState.NotPopulated) {
          await populate(node, async (item) => {
            const res = await api.browse(item.path);
            return (res.entries || []).map(toNode);
          });
        } else {
          const res = await api.browse(node.path);
          const { refreshChildren: refreshChildren2 } = await Promise.resolve().then(() => (init_browserTree(), browserTree_exports));
          refreshChildren2(node, (res.entries || []).map(toNode));
        }
        rerender();
      };
      const addFile = async (node, mode = "reference") => {
        try {
          if (mode === "copy") {
            const res = await api.importFile(node.path, "copy");
            const layers = await api.fileLayers(res.path);
            onAddLayers(layers.layers || []);
            onMessage(`\u5DF2\u590D\u5236 ${(res.copied || []).length} \u4E2A\u6587\u4EF6`);
          } else {
            const res = await api.fileLayers(node.path);
            const layers = res.layers || [];
            if (!layers.length) return onMessage("\u8BE5\u6587\u4EF6\u6CA1\u6709\u53EF\u7528\u56FE\u5C42");
            onAddLayers(layers);
            onMessage(`\u5DF2\u6DFB\u52A0 ${layers.length} \u4E2A\u56FE\u5C42`);
          }
        } catch (e) {
          onMessage(`\u6DFB\u52A0\u5931\u8D25\uFF1A${e.message}`);
        }
      };
      const regex = (0, import_react2.useMemo)(() => compileFilter(filterText, filterMode, caseSensitive), [filterText, filterMode, caseSensitive]);
      const keepPaths = (0, import_react2.useMemo)(() => regex ? filterPaths(tree, regex) : null, [tree, regex, version]);
      const visible = (node) => !keepPaths || keepPaths.has(node.path);
      const renderNode = (node, depth) => {
        if (!visible(node)) return null;
        const expandable = hasChildren(node);
        const isDir = node.type === ItemType.Directory || node.type === ItemType.Favorites || node.type === ItemType.Collection;
        const iconName = node.meta && node.meta.icon ? node.meta.icon : isDir ? "folder" : "table";
        const iconColor = isDir ? "#b4762a" : node.type === ItemType.Layer ? "#2f6fa8" : T.t3;
        return /* @__PURE__ */ h("div", { key: node.path }, /* @__PURE__ */ h(
          "div",
          {
            onClick: (e) => {
              e.stopPropagation();
              if (expandable) toggleExpand(node);
            },
            onContextMenu: (e) => {
              e.preventDefault();
              e.stopPropagation();
              setCtxMenu({ x: e.clientX, y: e.clientY, node });
            },
            onDoubleClick: (e) => {
              e.stopPropagation();
              if (node.type === ItemType.Layer) addFile(node);
            },
            title: node.path,
            style: {
              display: "flex",
              alignItems: "center",
              gap: 4,
              height: 22,
              paddingLeft: 6 + depth * 12,
              paddingRight: 6,
              cursor: expandable || node.type === ItemType.Layer ? "pointer" : "default",
              fontSize: 12,
              color: node.type === ItemType.Layer ? T.t1 : T.t2,
              background: "transparent"
            },
            onMouseEnter: (e) => {
              e.currentTarget.style.background = T.bg2;
            },
            onMouseLeave: (e) => {
              e.currentTarget.style.background = "transparent";
            }
          },
          /* @__PURE__ */ h("span", { style: { width: 12, display: "inline-flex", justifyContent: "center", color: T.t3, fontSize: 9 } }, node.state === ItemState.Populating ? "\u25CC" : expandable ? node.expanded ? "\u25BE" : "\u25B8" : ""),
          /* @__PURE__ */ h(Icon, { name: iconName, size: 13, color: iconColor }),
          renaming === node.path ? /* @__PURE__ */ h(InlineEdit, { value: node.name, onCommit: () => setRenaming(null), onCancel: () => setRenaming(null) }) : /* @__PURE__ */ h("span", { style: { flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, node.name),
          node.type === ItemType.Layer && /* @__PURE__ */ h(
            "button",
            {
              type: "button",
              onClick: (e) => {
                e.stopPropagation();
                addFile(node);
              },
              title: "\u6DFB\u52A0\u4E3A\u56FE\u5C42",
              style: { border: 0, background: "transparent", color: T.accent, cursor: "pointer", fontSize: 12, padding: "0 2px" }
            },
            "\uFF0B"
          )
        ), (node.children || []).map((child) => node.expanded ? renderNode(child, depth + 1) : null));
      };
      return /* @__PURE__ */ h("div", { style: { display: "flex", flexDirection: "column", minHeight: 0, flex: 1 } }, /* @__PURE__ */ h(
        PanelHeader,
        {
          title: "Browser",
          right: /* @__PURE__ */ h("div", { style: { display: "flex", gap: 2 } }, /* @__PURE__ */ h(
            "button",
            {
              type: "button",
              onClick: () => setShowFilter((v) => !v),
              title: "\u8FC7\u6EE4",
              style: { border: 0, background: showFilter ? `color-mix(in srgb, ${T.accent} 16%, transparent)` : "transparent", color: T.t2, cursor: "pointer", fontSize: 11, padding: "0 4px" }
            },
            /* @__PURE__ */ h(Icon, { name: "filter", size: 12 })
          ), /* @__PURE__ */ h(
            "button",
            {
              type: "button",
              onClick: async () => {
                setTree([]);
                setLoading(true);
                try {
                  const res = await api.browse("");
                  const nodes = (res.entries || []).map(toNode);
                  setRoots(nodes);
                  setTree(nodes);
                } catch (e) {
                  setError(e.message);
                }
                setLoading(false);
              },
              title: "\u5237\u65B0",
              style: { border: 0, background: "transparent", color: T.t2, cursor: "pointer", fontSize: 11, padding: "0 4px" }
            },
            /* @__PURE__ */ h(Icon, { name: "refresh", size: 12 })
          ))
        }
      ), showFilter && /* @__PURE__ */ h("div", { style: { display: "flex", gap: 3, padding: "3px 6px", borderBottom: `1px solid ${T.bar}`, alignItems: "center" } }, /* @__PURE__ */ h(
        "input",
        {
          autoFocus: true,
          value: filterText,
          onChange: (e) => setFilterText(e.target.value),
          placeholder: "\u8FC7\u6EE4\u2026",
          style: {
            flex: 1,
            height: 20,
            fontSize: 11,
            padding: "0 5px",
            border: `1px solid ${T.bar}`,
            borderRadius: 3,
            background: T.bg0,
            color: T.t1,
            outline: "none"
          }
        }
      ), /* @__PURE__ */ h(
        "select",
        {
          value: filterMode,
          onChange: (e) => setFilterMode(e.target.value),
          title: "\u8FC7\u6EE4\u8BED\u6CD5",
          style: { height: 20, fontSize: 10.5, border: `1px solid ${T.bar}`, borderRadius: 3, background: T.bg0, color: T.t1 }
        },
        /* @__PURE__ */ h("option", { value: FilterMode.Normal }, "\u5305\u542B"),
        /* @__PURE__ */ h("option", { value: FilterMode.Wildcards }, "\u901A\u914D"),
        /* @__PURE__ */ h("option", { value: FilterMode.Regex }, "\u6B63\u5219")
      ), /* @__PURE__ */ h(
        "button",
        {
          type: "button",
          onClick: () => setCaseSensitive((v) => !v),
          title: "\u5927\u5C0F\u5199\u654F\u611F",
          style: {
            height: 20,
            fontSize: 10,
            border: `1px solid ${caseSensitive ? T.accent : T.bar}`,
            borderRadius: 3,
            background: caseSensitive ? `color-mix(in srgb, ${T.accent} 14%, transparent)` : "transparent",
            color: T.t1,
            cursor: "pointer",
            padding: "0 4px"
          }
        },
        "Aa"
      )), /* @__PURE__ */ h("div", { style: { flex: 1, overflow: "auto", minHeight: 0 } }, loading && /* @__PURE__ */ h(EmptyHint, null, "\u8BFB\u53D6\u4E2D\u2026"), error && /* @__PURE__ */ h(EmptyHint, null, "\u8BFB\u53D6\u5931\u8D25\uFF1A", error), !loading && !error && tree.length === 0 && /* @__PURE__ */ h(EmptyHint, null, "\u6CA1\u6709\u53EF\u6D4F\u89C8\u7684\u4F4D\u7F6E"), tree.map((node) => renderNode(node, 0))), ctxMenu && /* @__PURE__ */ h(
        ContextMenu,
        {
          x: ctxMenu.x,
          y: ctxMenu.y,
          onClose: () => setCtxMenu(null),
          items: [
            ctxMenu.node.type === ItemType.Directory ? { label: "\u5237\u65B0", icon: "refresh", onClick: () => refreshNode(ctxMenu.node) } : null,
            ctxMenu.node.type === ItemType.Layer ? { label: "\u6DFB\u52A0\u4E3A\u56FE\u5C42", icon: "addLayer", onClick: () => addFile(ctxMenu.node, "reference") } : null,
            ctxMenu.node.type === ItemType.Layer ? { label: "\u590D\u5236\u5230\u6570\u636E\u76EE\u5F55\u5E76\u6DFB\u52A0", icon: "importFile", onClick: () => addFile(ctxMenu.node, "copy") } : null,
            ctxMenu.node.type === ItemType.Layer ? "---" : null,
            ctxMenu.node.type === ItemType.Layer ? { label: "\u91CD\u547D\u540D", hint: "F2", onClick: () => setRenaming(ctxMenu.node.path) } : null,
            ctxMenu.node.type === ItemType.Directory && ctxMenu.node.expanded ? { label: "\u6298\u53E0\u5168\u90E8\u5B50\u9879", onClick: () => {
              walkItems([ctxMenu.node], (n) => n.expanded = false);
              rerender();
            } } : null
          ].filter(Boolean)
        }
      ));
    }

    // plugin/src-ui/LayersPanel.jsx
    var import_react3 = require("react");
    init_layerTree();
    var GRADE_COLOR = { A: "#2e7d32", B: "#689f38", C: "#c17900", D: "#d84315", E: "#c62828" };
    function LayersPanel({ project, onChange, onSelect, activeId, onZoom, onOpenProperties, onHandoff, onMessage }) {
      const [ctxMenu, setCtxMenu] = (0, import_react3.useState)(null);
      const [renaming, setRenaming] = (0, import_react3.useState)(null);
      const [dragState, setDragState] = (0, import_react3.useState)(null);
      const [dropTarget, setDropTarget] = (0, import_react3.useState)(null);
      const listRef = (0, import_react3.useRef)(null);
      const layers = project.layers || [];
      const selected = project.selectedIds || [];
      const multi = selected.length > 1;
      const update = (next) => onChange({ ...project, layers: next });
      const toggle = (node, ctrlKey) => {
        const hit = findNode(layers, node.id);
        if (!hit) return;
        let next;
        if (ctrlKey && node.kind === "layer") {
          next = hit.node.checked ? uncheckWithAncestors(layers, node.id) : checkWithAncestors(layers, node.id);
        } else {
          next = applyCheck(layers, node.id, !node.checked, ctrlKey);
          next = enforceExclusiveOnOpen(next, node.id);
        }
        update(next);
      };
      const select = (node, e) => {
        const ids = project.selectedIds || [];
        let next;
        if (e && e.shiftKey && ids.length) {
          const hit = findNode(layers, node.id);
          const lastId = ids[ids.length - 1];
          const lastHit = findNode(layers, lastId);
          if (hit && lastHit && hit.siblings === lastHit.siblings) {
            const [a, b] = [hit.index, lastHit.index].sort((x, y) => x - y);
            next = hit.siblings.slice(a, b + 1).map((n) => n.id);
          }
        } else if (e && (e.ctrlKey || e.metaKey)) {
          next = ids.includes(node.id) ? ids.filter((x) => x !== node.id) : [...ids, node.id];
        }
        onChange({ ...project, selectedIds: next || [node.id] });
        onSelect && onSelect(node);
      };
      const onDragStart = (e, node) => {
        e.stopPropagation();
        setDragState({ id: node.id, index: findNode(layers, node.id) });
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", node.id);
      };
      const onDrop = (e, targetNode, position) => {
        e.preventDefault();
        e.stopPropagation();
        const draggedId = dragState && dragState.id;
        setDragState(null);
        setDropTarget(null);
        if (!draggedId) return;
        if (targetNode && targetNode.kind === "group" && position === "on") {
          update(moveNode(layers, draggedId, targetNode.id, 0));
          return;
        }
        if (targetNode) {
          const hit = findNode(layers, targetNode.id);
          if (!hit) return;
          const parentId = hit.parent ? hit.parent.id : null;
          const dropRow = position === "before" ? hit.index : hit.index + 1;
          const srcIndex = findNode(layers, draggedId).index;
          update(moveNode(layers, draggedId, parentId, dropRowToIndex(dropRow, srcIndex)));
        }
      };
      const renderNode = (node, depth) => {
        const isGroup = node.kind === "group";
        const isActive = activeId === node.id || (project.selectedIds || []).includes(node.id);
        const visible = isNodeVisible(node);
        const checked = node.checked === true;
        const runtime = node.runtime || {};
        const grade = runtime.grade;
        const score = runtime.score;
        const hasFilter = isGroup ? false : Boolean(node.filter);
        const categories = !isGroup && node.renderer && node.renderer.categories || [];
        const row = /* @__PURE__ */ h(
          "div",
          {
            key: node.id,
            draggable: true,
            onDragStart: (e) => onDragStart(e, node),
            onDragOver: (e) => {
              e.preventDefault();
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = (e.clientY - rect.top) / rect.height;
              const position = isGroup && ratio > 0.25 && ratio < 0.75 ? "on" : ratio < 0.5 ? "before" : "after";
              setDropTarget({ id: node.id, position });
            },
            onDragLeave: () => setDropTarget(null),
            onDrop: (e) => onDrop(e, node, dropTarget && dropTarget.id === node.id ? dropTarget.position : "after"),
            onClick: (e) => select(node, e),
            onDoubleClick: () => isGroup && update(setExpanded(layers, node.id, !node.expanded)),
            onContextMenu: (e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!(project.selectedIds || []).includes(node.id)) select(node, e);
              setCtxMenu({ x: e.clientX, y: e.clientY, node });
            },
            title: `${node.name}${isGroup ? "\uFF08\u7EC4\uFF09" : `
    ${node.sourceId || ""}`}`,
            style: {
              display: "flex",
              alignItems: "center",
              gap: 5,
              height: 24,
              paddingLeft: 6 + depth * 14,
              paddingRight: 6,
              cursor: "pointer",
              fontSize: 12,
              background: isActive ? `color-mix(in srgb, ${T.accent} 14%, transparent)` : "transparent",
              borderTop: dropTarget && dropTarget.id === node.id && dropTarget.position === "before" ? `2px solid ${T.accent}` : "2px solid transparent",
              borderBottom: dropTarget && dropTarget.id === node.id && dropTarget.position === "after" ? `2px solid ${T.accent}` : "2px solid transparent",
              boxShadow: dropTarget && dropTarget.id === node.id && dropTarget.position === "on" ? `inset 0 0 0 1px ${T.accent}` : "none",
              opacity: visible ? 1 : 0.55
            }
          },
          /* @__PURE__ */ h(
            "span",
            {
              style: { width: 12, display: "inline-flex", justifyContent: "center", color: T.t3, fontSize: 9 },
              onClick: (e) => {
                e.stopPropagation();
                if (isGroup && node.children.length) update(setExpanded(layers, node.id, !node.expanded));
              }
            },
            isGroup && node.children.length ? node.expanded ? "\u25BE" : "\u25B8" : ""
          ),
          /* @__PURE__ */ h(
            Checkbox,
            {
              state: checked,
              onChange: (v) => {
                const next = applyCheck(layers, node.id, v, false);
                update(enforceExclusiveOnOpen(next, node.id));
              },
              title: isGroup ? "\u663E\u793A/\u9690\u85CF\u7EC4\uFF08Ctrl \u8FDE\u5E26\u5B50\u9879\uFF09" : "\u663E\u793A/\u9690\u85CF\u56FE\u5C42"
            }
          ),
          /* @__PURE__ */ h(
            "span",
            {
              style: {
                width: 7,
                height: 7,
                borderRadius: isGroup ? 1 : "50%",
                background: grade ? GRADE_COLOR[grade] || T.t3 : isGroup ? "#b4762a" : "#2f6fa8",
                flex: "0 0 7px"
              }
            }
          ),
          /* @__PURE__ */ h(Icon, { name: isGroup ? node.expanded ? "folderOpen" : "folder" : "layers", size: 12, color: isGroup ? "#b4762a" : "#2f6fa8" }),
          renaming === node.id ? /* @__PURE__ */ h(
            InlineEdit,
            {
              value: node.name,
              onCommit: (v) => {
                update(renameNode(layers, node.id, v));
                setRenaming(null);
              },
              onCancel: () => setRenaming(null)
            }
          ) : /* @__PURE__ */ h(
            "span",
            {
              style: {
                flex: 1,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                fontStyle: visible ? "normal" : "italic"
              }
            },
            node.name,
            runtime.showFeatureCount && runtime.featureCount != null && ` [${runtime.featureCount}]`
          ),
          hasFilter && /* @__PURE__ */ h("span", { title: `\u5B50\u96C6\u8868\u8FBE\u5F0F\uFF1A${node.filter}`, style: { color: "#c17900", fontSize: 10, flex: "0 0 auto" } }, "\u0192"),
          runtime.broken && /* @__PURE__ */ h(Icon, { name: "error", size: 11, color: T.err }),
          !runtime.crs && /* @__PURE__ */ h(Icon, { name: "warn", size: 11, color: T.warn }),
          score != null && /* @__PURE__ */ h("span", { style: { fontSize: 10, color: T.t3, flex: "0 0 auto" } }, score)
        );
        const childRows = [];
        if (isGroup && node.expanded) {
          for (const child of node.children || []) childRows.push(renderNode(child, depth + 1));
        }
        if (!isGroup && node.expanded && categories.length) {
          categories.forEach((cat, idx) => {
            childRows.push(
              /* @__PURE__ */ h(
                "div",
                {
                  key: `${node.id}-cat-${idx}`,
                  style: {
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    height: 20,
                    paddingLeft: 6 + (depth + 1) * 14 + 18,
                    paddingRight: 6,
                    fontSize: 11.5,
                    color: cat.checked === false ? T.t3 : T.t1
                  }
                },
                /* @__PURE__ */ h(
                  "input",
                  {
                    type: "checkbox",
                    checked: cat.checked !== false,
                    onChange: (e) => update(setCategoryChecked(layers, node.id, idx, e.target.checked)),
                    style: { margin: 0, cursor: "pointer" }
                  }
                ),
                /* @__PURE__ */ h("span", { style: { width: 9, height: 9, borderRadius: 2, background: cat.color || T.t3, flex: "0 0 9px" } }),
                /* @__PURE__ */ h("span", { style: { flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, cat.label || cat.value)
              )
            );
          });
        }
        return /* @__PURE__ */ h("div", { key: node.id }, row, childRows);
      };
      const sel = (project.selectedIds || []).map((id) => findNode(layers, id)).filter(Boolean).map((x) => x.node);
      const selLayers = sel.filter((n) => n.kind === "layer");
      const selSingle = sel.length === 1;
      return /* @__PURE__ */ h("div", { style: { display: "flex", flexDirection: "column", minHeight: 0, flex: "1 1 45%" } }, /* @__PURE__ */ h(PanelHeader, { title: "Layers", right: /* @__PURE__ */ h("span", { style: { fontSize: 10, fontWeight: 400 } }, allLayers(layers).length) }), /* @__PURE__ */ h(
        "div",
        {
          ref: listRef,
          style: { flex: 1, overflow: "auto", minHeight: 0 },
          onClick: (e) => {
            if (e.target === listRef.current) onChange({ ...project, selectedIds: [] });
          },
          onContextMenu: (e) => {
            if (e.target === listRef.current) {
              e.preventDefault();
              setCtxMenu({ x: e.clientX, y: e.clientY, node: null });
            }
          }
        },
        layers.length === 0 ? /* @__PURE__ */ h(EmptyHint, null, "\u9879\u76EE\u91CC\u8FD8\u6CA1\u6709\u56FE\u5C42\u3002", /* @__PURE__ */ h("br", null), "\u5728 Browser \u91CC\u53CC\u51FB\u5730\u7406\u6587\u4EF6\uFF0C\u6216\u62D6\u8FDB\u6765\u3002") : layers.map((node) => renderNode(node, 0))
      ), ctxMenu && /* @__PURE__ */ h(
        ContextMenu,
        {
          x: ctxMenu.x,
          y: ctxMenu.y,
          onClose: () => setCtxMenu(null),
          items: ctxMenu.node ? [
            ctxMenu.node.kind === "layer" && { label: "\u7F29\u653E\u81F3\u56FE\u5C42", icon: "zoomLayer", onClick: () => onZoom(ctxMenu.node) },
            ctxMenu.node.kind === "layer" && { label: "\u6253\u5F00\u5C5E\u6027\u8868", icon: "table", onClick: () => onOpenProperties(ctxMenu.node, "table") },
            ctxMenu.node.kind === "layer" && { label: "\u56FE\u5C42\u5C5E\u6027\u2026", icon: "props", onClick: () => onOpenProperties(ctxMenu.node, "info") },
            ctxMenu.node.kind === "layer" && { label: "\u4EA4\u7ED9 DeepSeek \u6CBB\u7406", icon: "shield", onClick: () => onHandoff([ctxMenu.node]) },
            "---",
            ctxMenu.node.kind === "group" && {
              label: "\u4E92\u65A5\u7EC4",
              checked: ctxMenu.node.mutuallyExclusive === true,
              onClick: () => update(
                layers.map(function toggle2(n) {
                  if (n.id === ctxMenu.node.id) return { ...n, mutuallyExclusive: !n.mutuallyExclusive };
                  return n.kind === "group" ? { ...n, children: n.children.map(toggle2) } : n;
                })
              )
            },
            ctxMenu.node.kind === "group" && { label: "\u91CD\u547D\u540D\u7EC4", hint: "F2", onClick: () => setRenaming(ctxMenu.node.id) },
            ctxMenu.node.kind === "layer" && { label: "\u91CD\u547D\u540D\u56FE\u5C42", hint: "F2", onClick: () => setRenaming(ctxMenu.node.id) },
            sel.length >= 2 && { label: "\u628A\u9009\u4E2D\u9879\u6536\u8FDB\u65B0\u7EC4", onClick: () => update(groupSelected(layers, project.selectedIds, "\u65B0\u5EFA\u7EC4")) },
            ctxMenu.node.kind === "group" && {
              label: "\u89E3\u6563\u7EC4",
              onClick: () => {
                const children = ctxMenu.node.children || [];
                const [without, removed] = removeNode(layers, ctxMenu.node.id);
                if (!removed) return;
                const hit = findNode(without, ctxMenu.node.id);
                const parentId = null;
                let next = without;
                for (const child of children) next = [...[], next].flat();
                onChange({ ...project, layers: without, selectedIds: [] });
                onChange({ ...project, layers: [...without, ...children], selectedIds: [] });
              }
            },
            "---",
            { label: "\u79FB\u5230\u9876\u90E8", icon: "up", onClick: () => update(moveToEdge(layers, ctxMenu.node.id, "top")) },
            { label: "\u79FB\u5230\u5E95\u90E8", icon: "down", onClick: () => update(moveToEdge(layers, ctxMenu.node.id, "bottom")) },
            ctxMenu.node.kind === "layer" && {
              label: "\u8FC7\u6EE4\u2026",
              hint: "Ctrl+F",
              onClick: () => {
                const expr = window.prompt("\u5B50\u96C6\u8868\u8FBE\u5F0F", ctxMenu.node.filter || "");
                if (expr !== null) update(setFilter(layers, ctxMenu.node.id, expr));
              }
            },
            "---",
            { label: "\u79FB\u9664", icon: "remove", onClick: () => {
              const [next] = removeNode(layers, ctxMenu.node.id);
              onChange({ ...project, layers: next, selectedIds: (project.selectedIds || []).filter((x) => x !== ctxMenu.node.id) });
            } }
          ].filter(Boolean) : [
            {
              label: "\u65B0\u5EFA\u7EC4",
              onClick: () => {
                const { createGroup: createGroup2 } = (init_layerTree(), __toCommonJS(layerTree_exports));
                onChange({ ...project, layers: [...layers, createGroup2({ name: "\u65B0\u5EFA\u7EC4" })] });
              }
            },
            sel.length >= 2 && { label: "\u628A\u9009\u4E2D\u9879\u6536\u8FDB\u65B0\u7EC4", onClick: () => update(groupSelected(layers, project.selectedIds, "\u65B0\u5EFA\u7EC4")) }
          ].filter(Boolean)
        }
      ));
    }

    // plugin/src-ui/MapCanvas.jsx
    var import_react4 = require("react");
    init_layerTree();
    var BASE2 = "/geocatalog";
    var leafletPromise = null;
    function loadLeaflet() {
      if (window.L) return Promise.resolve(window.L);
      if (leafletPromise) return leafletPromise;
      leafletPromise = new Promise((resolve, reject) => {
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = `${BASE2}/vendor/leaflet/leaflet.css`;
        css.dataset.geocat = "1";
        document.head.appendChild(css);
        const script = document.createElement("script");
        script.src = `${BASE2}/vendor/leaflet/leaflet.js`;
        script.dataset.geocat = "1";
        script.onload = () => window.L ? resolve(window.L) : reject(new Error("Leaflet \u672A\u6302\u5230 window"));
        script.onerror = () => reject(new Error("Leaflet \u52A0\u8F7D\u5931\u8D25"));
        document.head.appendChild(script);
      });
      return leafletPromise;
    }
    var GEOM_COLOR = {
      Point: "#2f6fa8",
      MultiPoint: "#2f6fa8",
      LineString: "#2e7d5b",
      MultiLineString: "#2e7d5b",
      Polygon: "#b4762a",
      MultiPolygon: "#b4762a",
      None: "#8a97a3"
    };
    function scaleDenominator(zoom, lat) {
      const metersPerPixel = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoom);
      return Math.round(metersPerPixel * 96 / 0.0254);
    }
    function fmtScale(den) {
      if (!Number.isFinite(den) || den <= 0) return "\u2014";
      if (den >= 1e6) return `1:${Math.round(den / 1e5) / 10}M`;
      if (den >= 1e3) return `1:${Math.round(den / 100) * 100}`;
      return `1:${Math.round(den)}`;
    }
    function MapCanvas({ project, activeId, onCoord, onScale, onError }) {
      const hostRef = (0, import_react4.useRef)(null);
      const mapRef = (0, import_react4.useRef)(null);
      const layersRef = (0, import_react4.useRef)(/* @__PURE__ */ new Map());
      const [ready, setReady] = (0, import_react4.useState)(false);
      const [err, setErr] = (0, import_react4.useState)(null);
      const activeRef = (0, import_react4.useRef)(activeId);
      activeRef.current = activeId;
      (0, import_react4.useEffect)(() => {
        let disposed = false;
        loadLeaflet().then((L) => {
          if (disposed || !hostRef.current) return;
          const view = project && project.mapView || { center: [104, 34.5], zoom: 4 };
          const map = L.map(hostRef.current, {
            zoomControl: true,
            attributionControl: true,
            preferCanvas: true,
            worldCopyJump: true
          }).setView(view.center || [104, 34.5], view.zoom || 4);
          L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            attribution: "\xA9 OpenStreetMap"
          }).addTo(map);
          L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);
          map.on("mousemove", (e) => onCoord && onCoord(e.latlng.lng, e.latlng.lat));
          map.on("mouseout", () => onCoord && onCoord(null, null));
          const pushScale = () => {
            const c = map.getCenter();
            onScale && onScale(scaleDenominator(map.getZoom(), c.lat));
          };
          map.on("zoomend moveend", pushScale);
          pushScale();
          mapRef.current = map;
          window.__geocatMap = map;
          setReady(true);
          setTimeout(() => map.invalidateSize(), 60);
        }).catch((e) => {
          setErr(e.message);
          onError && onError(e.message);
        });
        return () => {
          disposed = true;
          if (mapRef.current) {
            mapRef.current.remove();
            mapRef.current = null;
            window.__geocatMap = null;
          }
          setReady(false);
        };
      }, []);
      (0, import_react4.useEffect)(() => {
        const map = mapRef.current;
        const L = window.L;
        if (!map || !L || !ready) return;
        const ordered = visibleLayers(project.layers || []);
        const alive = /* @__PURE__ */ new Set();
        for (const layer of [...ordered].reverse()) {
          alive.add(layer.id);
          const existing = layersRef.current.get(layer.id);
          if (existing) map.removeLayer(existing);
          const geo = layer.runtime && layer.runtime.geojson;
          if (!geo) continue;
          const isActive = activeRef.current === layer.id;
          const style = (f) => {
            const t = f.geometry && f.geometry.type || "None";
            const color = GEOM_COLOR[t] || GEOM_COLOR.None;
            return {
              color,
              weight: isActive ? 2.4 : 1.6,
              opacity: isActive ? 1 : 0.8,
              fillColor: color,
              fillOpacity: t.includes("Polygon") ? 0.22 : 0.85,
              radius: 4.5
            };
          };
          const gl = L.geoJSON(geo, {
            style,
            pointToLayer: (f, latlng) => L.circleMarker(latlng, style(f)),
            onEachFeature: (f, lyr) => {
              const props = f.properties || {};
              const keys = Object.keys(props).slice(0, 12);
              const html = `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(layer.name)}</div>` + keys.map(
                (k) => `<div style="display:flex;gap:8px;font-size:11px"><span style="color:#888;min-width:64px">${escapeHtml(k)}</span><span style="word-break:break-all">${escapeHtml(
                  props[k] === null || props[k] === void 0 ? "\u2014" : String(props[k])
                )}</span></div>`
              ).join("");
              lyr.bindPopup(html, { maxWidth: 320 });
            }
          }).addTo(map);
          layersRef.current.set(layer.id, gl);
        }
        for (const [id, gl] of layersRef.current) {
          if (!alive.has(id)) {
            map.removeLayer(gl);
            layersRef.current.delete(id);
          }
        }
      }, [project.layers, ready]);
      return /* @__PURE__ */ h("div", { style: { position: "relative", flex: 1, minHeight: 0, background: "#dfe7ee" } }, /* @__PURE__ */ h("div", { ref: hostRef, style: { position: "absolute", inset: 0 } }), err && /* @__PURE__ */ h(
        "div",
        {
          style: {
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: T.t2,
            fontSize: 12,
            background: T.bg2
          }
        },
        "\u5730\u56FE\u4E0D\u53EF\u7528\uFF1A",
        err
      ));
    }
    function escapeHtml(s) {
      return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    }
    function zoomToLayer(layer) {
      const map = window.__geocatMap;
      const L = window.L;
      const geo = layer && layer.runtime && layer.runtime.geojson;
      if (!map || !L || !geo) return false;
      try {
        const bounds = L.geoJSON(geo).getBounds();
        if (!bounds.isValid()) return false;
        map.fitBounds(bounds.pad(0.1), { maxZoom: 14 });
        return true;
      } catch {
        return false;
      }
    }

    // plugin/src-ui/Panel.jsx
    init_layerTree();

    // src/client/core/project.js
    init_layerTree();
    var PROJECT_FORMAT = "geocatalog-project";
    var PROJECT_VERSION = 1;
    var PROJECT_EXT = ".geocat.json";
    function createProject(opts = {}) {
      const now = (/* @__PURE__ */ new Date()).toISOString();
      return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        name: opts.name || "\u672A\u547D\u540D\u9879\u76EE",
        description: opts.description || "",
        createdAt: opts.createdAt || now,
        updatedAt: now,
        /** 项目坐标系。目前恒为 EPSG:4326，保留字段以便将来支持 */
        crs: opts.crs || "EPSG:4326",
        /** 地图视图（地图画布打开时恢复） */
        mapView: opts.mapView || { center: [104, 34.5], zoom: 4 },
        /** 图层树（数组顺序 = Z 序，索引 0 最上层） */
        layers: opts.layers || []
      };
    }
    function projectStats(project) {
      let layerCount = 0;
      let groupCount = 0;
      let filteredCount = 0;
      const walk2 = (nodes) => {
        for (const n of nodes || []) {
          if (n.kind === "layer") {
            layerCount++;
            if (n.filter) filteredCount++;
          } else {
            groupCount++;
            walk2(n.children);
          }
        }
      };
      walk2(project.layers);
      return { layerCount, groupCount, filteredCount };
    }
    function projectFileName(name) {
      const safe = String(name || "\u672A\u547D\u540D\u9879\u76EE").replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, "_").slice(0, 80);
      return `${safe}${PROJECT_EXT}`;
    }

    // plugin/src-ui/Panel.jsx
    var PANEL_ID = "geocatalog";
    function GeoCatalogPanel() {
      const [project, setProject] = (0, import_react5.useState)(() => ({ ...createProject({ name: "\u672A\u547D\u540D\u9879\u76EE" }), selectedIds: [] }));
      const [activeId, setActiveId] = (0, import_react5.useState)(null);
      const [detail, setDetail] = (0, import_react5.useState)(null);
      const [coord, setCoord] = (0, import_react5.useState)(null);
      const [scale, setScale] = (0, import_react5.useState)(null);
      const [message, setMessage] = (0, import_react5.useState)("");
      const [menu, setMenu] = (0, import_react5.useState)(null);
      const [leftW, setLeftW] = (0, import_react5.useState)(280);
      const [dockH, setDockH] = (0, import_react5.useState)(170);
      const [browserOpen, setBrowserOpen] = (0, import_react5.useState)(true);
      const [layersOpen, setLayersOpen] = (0, import_react5.useState)(true);
      const [dockOpen, setDockOpen] = (0, import_react5.useState)(true);
      const [dockTab, setDockTab] = (0, import_react5.useState)("table");
      const [busy, setBusy] = (0, import_react5.useState)(false);
      const [projects, setProjects] = (0, import_react5.useState)([]);
      const notify = (0, import_react5.useCallback)((text) => {
        setMessage(text);
      }, []);
      const loadLayerData = (0, import_react5.useCallback)(
        async (layer) => {
          if (!layer || !layer.sourceId) return;
          try {
            const data = await api.dataset(layer.sourceId, { geom: true, where: layer.filter });
            setProject((prev) => {
              const next = prev.layers.map(function apply2(n) {
                if (n.id === layer.id) {
                  return {
                    ...n,
                    runtime: {
                      ...n.runtime || {},
                      geojson: data.geojson,
                      score: data.score ? data.score.score : null,
                      grade: data.score ? data.score.grade : null,
                      featureCount: data.dataset ? data.dataset.featureCount : null,
                      crs: data.meta ? data.meta.crs || data.sourceCrs && data.sourceCrs.id : null,
                      warnings: data.warnings || [],
                      detail: data
                    }
                  };
                }
                return n.kind === "group" ? { ...n, children: n.children.map(apply2) } : n;
              });
              return { ...prev, layers: next };
            });
            setDetail({ layerId: layer.id, data });
            notify(`${layer.name}\uFF1A${data.dataset ? data.dataset.featureCount : 0} \u8981\u7D20`);
          } catch (e) {
            notify(`\u52A0\u8F7D\u5931\u8D25\uFF1A${e.message}`);
            setProject((prev) => ({
              ...prev,
              layers: prev.layers.map(function mark(n) {
                if (n.id === layer.id) return { ...n, runtime: { ...n.runtime || {}, broken: true } };
                return n.kind === "group" ? { ...n, children: n.children.map(mark) } : n;
              })
            }));
          }
        },
        [notify]
      );
      const addLayers = (0, import_react5.useCallback)(
        async (entries) => {
          const existing = new Set(allLayers(project.layers).map((l) => `${l.sourceId}::${l.layerName || ""}`));
          const added = [];
          for (const entry of entries) {
            const key = `${entry.id}::${entry.layer || ""}`;
            if (existing.has(key)) continue;
            added.push(
              createLayer({
                name: entry.name,
                sourceId: entry.id,
                layerName: entry.layer || null,
                runtime: { featureCount: entry.featureCount || null }
              })
            );
          }
          if (!added.length) {
            notify("\u8FD9\u4E9B\u56FE\u5C42\u5DF2\u5728\u9879\u76EE\u4E2D");
            return;
          }
          setProject((prev) => ({ ...prev, layers: [...added, ...prev.layers], selectedIds: [added[0].id] }));
          setActiveId(added[0].id);
          notify(`\u5DF2\u6DFB\u52A0 ${added.length} \u4E2A\u56FE\u5C42`);
          for (const l of added) await loadLayerData(l);
        },
        [project.layers, loadLayerData, notify]
      );
      const selectLayer = (0, import_react5.useCallback)(
        (node) => {
          if (!node) return;
          setActiveId(node.id);
          const existing = node.runtime && node.runtime.geojson;
          if (!existing) loadLayerData(node);
          else {
            const found = findNode(project.layers, node.id);
            if (found) setDetail({ layerId: node.id, data: found.node.runtime.detail });
          }
        },
        [project.layers, loadLayerData]
      );
      const activeLayer = (0, import_react5.useMemo)(() => {
        const hit = findNode(project.layers, activeId);
        return hit ? hit.node : null;
      }, [project.layers, activeId]);
      const handoff = (0, import_react5.useCallback)(
        async (nodes) => {
          const targets = (nodes && nodes.length ? nodes : activeLayer ? [activeLayer] : []).filter((n) => n.kind === "layer");
          if (!targets.length) return notify("\u5148\u9009\u4E2D\u4E00\u4E2A\u56FE\u5C42");
          setBusy(true);
          try {
            const payload = {
              layers: targets.map((n) => ({
                name: n.name,
                sourceId: n.sourceId,
                layerName: n.layerName,
                filter: n.filter || "",
                score: n.runtime ? n.runtime.score : null,
                featureCount: n.runtime ? n.runtime.featureCount : null
              })),
              intent: "govern"
            };
            const res = await api.handoff(payload);
            notify(res.message || "\u5DF2\u4EA4\u7ED9 DeepSeek");
          } catch (e) {
            notify(`\u4EA4\u7ED9 DeepSeek \u5931\u8D25\uFF1A${e.message}`);
          } finally {
            setBusy(false);
          }
        },
        [activeLayer, notify]
      );
      const saveProject = (0, import_react5.useCallback)(async () => {
        try {
          const name = project.name || "\u672A\u547D\u540D\u9879\u76EE";
          const res = await api.saveProject(name, { ...project, layers: serializeTree(project.layers) });
          notify(`\u5DF2\u4FDD\u5B58\uFF1A${res.file || projectFileName(name)}`);
          const list = await api.listProjects();
          setProjects(list.projects || []);
        } catch (e) {
          notify(`\u4FDD\u5B58\u5931\u8D25\uFF1A${e.message}`);
        }
      }, [project, notify]);
      const openProject = (0, import_react5.useCallback)(
        async (name) => {
          try {
            const res = await api.loadProject(name);
            const raw = res.project || res;
            const layers = deserializeTree(raw.layers || []);
            setProject({
              ...createProject({ name: raw.name, layers, mapView: raw.mapView }),
              selectedIds: []
            });
            setDetail(null);
            setActiveId(null);
            notify(`\u5DF2\u6253\u5F00\uFF1A${name}`);
            if (res.warnings && res.warnings.length) notify(`\u5DF2\u6253\u5F00\uFF08${res.warnings.length} \u6761\u8B66\u544A\uFF09`);
          } catch (e) {
            notify(`\u6253\u5F00\u5931\u8D25\uFF1A${e.message}`);
          }
        },
        [notify]
      );
      (0, import_react5.useEffect)(() => {
        api.listProjects().then((r) => setProjects(r.projects || [])).catch(() => {
        });
      }, []);
      const MENUS = [
        {
          key: "project",
          label: "\u9879\u76EE",
          items: [
            { label: "\u4FDD\u5B58\u9879\u76EE", icon: "save", onClick: saveProject },
            { label: "\u53E6\u5B58\u4E3A\u2026", icon: "save", onClick: saveProject },
            "---",
            ...projects.length ? projects.slice(0, 8).map((p) => ({ label: `\u6253\u5F00\uFF1A${p.name}`, icon: "open", onClick: () => openProject(p.name) })) : [{ label: "\uFF08\u8FD8\u6CA1\u6709\u5DF2\u4FDD\u5B58\u7684\u9879\u76EE\uFF09", disabled: true }],
            "---",
            { label: "\u65B0\u5EFA\u7A7A\u9879\u76EE", icon: "addLayer", onClick: () => {
              setProject({ ...createProject({ name: "\u672A\u547D\u540D\u9879\u76EE" }), selectedIds: [] });
              setDetail(null);
              setActiveId(null);
            } }
          ]
        },
        {
          key: "view",
          label: "\u89C6\u56FE",
          items: [
            { label: `${browserOpen ? "\u9690\u85CF" : "\u663E\u793A"} Browser`, icon: "browser", checked: browserOpen, onClick: () => setBrowserOpen((v) => !v) },
            { label: `${layersOpen ? "\u9690\u85CF" : "\u663E\u793A"} Layers`, icon: "layers", checked: layersOpen, onClick: () => setLayersOpen((v) => !v) },
            { label: `${dockOpen ? "\u9690\u85CF" : "\u663E\u793A"} \u5E95\u90E8\u9762\u677F`, icon: "table", checked: dockOpen, onClick: () => setDockOpen((v) => !v) }
          ]
        },
        {
          key: "layer",
          label: "\u56FE\u5C42",
          items: [
            { label: "\u7F29\u653E\u81F3\u56FE\u5C42", icon: "zoomLayer", disabled: !activeLayer, onClick: () => activeLayer && zoomToLayer(activeLayer) },
            { label: "\u5168\u56FE", icon: "zoomFull", onClick: () => window.__geocatMap && window.__geocatMap.setView([34.5, 108], 4) },
            "---",
            { label: "\u8FC7\u6EE4\u2026", icon: "filter", disabled: !activeLayer, onClick: () => {
              const expr = window.prompt("\u5B50\u96C6\u8868\u8FBE\u5F0F", activeLayer && activeLayer.filter || "");
              if (expr !== null) {
                setProject((prev) => ({ ...prev, layers: setFilter(prev.layers, activeLayer.id, expr) }));
                loadLayerData({ ...activeLayer, filter: expr });
              }
            } },
            { label: "\u65B0\u5EFA\u7EC4", icon: "folder", onClick: () => setProject((prev) => ({ ...prev, layers: [...prev.layers, createGroup({ name: "\u65B0\u5EFA\u7EC4" })] })) }
          ]
        },
        {
          key: "help",
          label: "\u5E2E\u52A9",
          items: [{ label: "\u5173\u4E8E GeoCatalog", icon: "info", onClick: () => notify("GeoCatalog \xB7 QGIS \u98CE\u683C\u9762\u677F \xB7 \u6D4F\u89C8\u4F18\u5148\uFF0C\u6CBB\u7406\u4EA4\u7ED9 DeepSeek") }]
        }
      ];
      (0, import_react5.useEffect)(() => {
        const close = () => setMenu(null);
        window.addEventListener("click", close);
        return () => window.removeEventListener("click", close);
      }, []);
      const stats = projectStats(project);
      const activeRuntime = activeLayer && activeLayer.runtime;
      const menuBar = /* @__PURE__ */ h(
        "div",
        {
          style: {
            display: "flex",
            alignItems: "center",
            gap: 1,
            height: 26,
            padding: "0 4px",
            background: T.bg2,
            borderBottom: `1px solid ${T.bar}`,
            flex: "0 0 auto",
            position: "relative",
            zIndex: 20
          }
        },
        MENUS.map((m) => /* @__PURE__ */ h("div", { key: m.key, style: { position: "relative" } }, /* @__PURE__ */ h(
          "button",
          {
            type: "button",
            onClick: (e) => {
              e.stopPropagation();
              setMenu(menu === m.key ? null : m.key);
            },
            style: {
              border: 0,
              background: menu === m.key ? `color-mix(in srgb, ${T.accent} 16%, transparent)` : "transparent",
              color: T.t1,
              fontSize: 12,
              padding: "0 9px",
              height: 24,
              borderRadius: 3,
              cursor: "pointer"
            }
          },
          m.label
        ), menu === m.key && /* @__PURE__ */ h(
          "div",
          {
            onClick: (e) => e.stopPropagation(),
            style: {
              position: "absolute",
              top: 26,
              left: 0,
              minWidth: 200,
              background: T.overlay,
              border: `1px solid ${T.bar}`,
              borderRadius: 4,
              boxShadow: "0 6px 20px rgba(0,0,0,0.18)",
              padding: 3,
              zIndex: 30
            }
          },
          m.items.map(
            (item, i) => item === "---" ? /* @__PURE__ */ h("div", { key: i, style: { height: 1, background: T.bar, margin: "3px 4px" } }) : /* @__PURE__ */ h(
              "button",
              {
                key: item.label,
                type: "button",
                disabled: item.disabled,
                onClick: () => {
                  setMenu(null);
                  item.onClick && item.onClick();
                },
                style: {
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  width: "100%",
                  border: 0,
                  background: "transparent",
                  color: item.disabled ? T.t3 : T.t1,
                  fontSize: 12,
                  padding: "5px 8px",
                  borderRadius: 3,
                  cursor: item.disabled ? "default" : "pointer",
                  textAlign: "left"
                }
              },
              /* @__PURE__ */ h("span", { style: { width: 14 } }, item.checked ? "\u2713" : item.icon ? /* @__PURE__ */ h(Icon, { name: item.icon, size: 13 }) : null),
              item.label
            )
          )
        ))),
        /* @__PURE__ */ h("span", { style: { flex: 1 } }),
        /* @__PURE__ */ h("span", { style: { fontSize: 10.5, color: T.t3, paddingRight: 6 } }, project.name)
      );
      const toolbar = /* @__PURE__ */ h(
        "div",
        {
          style: {
            display: "flex",
            alignItems: "center",
            gap: 2,
            height: 30,
            padding: "0 6px",
            background: T.bg1,
            borderBottom: `1px solid ${T.bar}`,
            flex: "0 0 auto",
            overflow: "hidden"
          }
        },
        /* @__PURE__ */ h(ToolButton, { icon: "addLayer", label: "\u6DFB\u52A0\u56FE\u5C42", onClick: () => setBrowserOpen(true), title: "\u5728 Browser \u91CC\u53CC\u51FB\u6587\u4EF6" }),
        /* @__PURE__ */ h("span", { style: { width: 1, height: 18, background: T.bar, margin: "0 4px" } }),
        /* @__PURE__ */ h(ToolButton, { icon: "zoomLayer", label: "\u7F29\u653E\u81F3\u56FE\u5C42", onClick: () => activeLayer && zoomToLayer(activeLayer), disabled: !activeLayer }),
        /* @__PURE__ */ h(ToolButton, { icon: "zoomFull", label: "\u5168\u56FE", onClick: () => window.__geocatMap && window.__geocatMap.setView([34.5, 108], 4) }),
        /* @__PURE__ */ h("span", { style: { width: 1, height: 18, background: T.bar, margin: "0 4px" } }),
        /* @__PURE__ */ h(ToolButton, { icon: "save", label: "\u4FDD\u5B58\u9879\u76EE", onClick: saveProject }),
        /* @__PURE__ */ h("span", { style: { flex: 1 } }),
        /* @__PURE__ */ h(ToolButton, { icon: "shield", label: busy ? "\u5904\u7406\u4E2D\u2026" : "\u4EA4\u7ED9 DeepSeek", onClick: () => handoff(), disabled: !activeLayer || busy, title: "\u628A\u9009\u4E2D\u56FE\u5C42\u4EA4\u7ED9 Agent \u6CBB\u7406" }),
        /* @__PURE__ */ h("span", { style: { fontSize: 10.5, color: T.t3, marginLeft: 8, maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, message)
      );
      const statusBar = /* @__PURE__ */ h(
        "div",
        {
          style: {
            display: "flex",
            alignItems: "center",
            gap: 10,
            height: 22,
            padding: "0 8px",
            background: T.bg2,
            borderTop: `1px solid ${T.bar}`,
            fontSize: 11,
            color: T.t2,
            flex: "0 0 auto"
          }
        },
        /* @__PURE__ */ h("span", { style: { minWidth: 150, fontFamily: "ui-monospace, monospace" } }, coord ? `${coord[0].toFixed(5)}, ${coord[1].toFixed(5)}` : "\u2014"),
        /* @__PURE__ */ h("span", { style: { width: 1, height: 12, background: T.bar } }),
        /* @__PURE__ */ h("span", { style: { minWidth: 76 } }, "\u6BD4\u4F8B\u5C3A ", fmtScale(scale)),
        /* @__PURE__ */ h("span", { style: { width: 1, height: 12, background: T.bar } }),
        /* @__PURE__ */ h("span", null, "EPSG:4326"),
        /* @__PURE__ */ h("span", { style: { width: 1, height: 12, background: T.bar } }),
        /* @__PURE__ */ h("span", null, stats.layerCount, " \u56FE\u5C42", stats.groupCount ? ` / ${stats.groupCount} \u7EC4` : ""),
        /* @__PURE__ */ h("span", { style: { flex: 1 } }),
        /* @__PURE__ */ h("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 320 } }, message || "\u5C31\u7EEA")
      );
      const dock = dockOpen ? /* @__PURE__ */ h(
        "div",
        {
          style: {
            height: dockH,
            flex: `0 0 ${dockH}px`,
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            borderTop: `1px solid ${T.bar}`,
            background: T.bg1
          }
        },
        /* @__PURE__ */ h("div", { style: { display: "flex", alignItems: "center", height: 24, background: T.bg2, borderBottom: `1px solid ${T.bar}`, flex: "0 0 auto" } }, [
          ["table", "\u5C5E\u6027\u8868", "table"],
          ["info", "\u56FE\u5C42\u4FE1\u606F", "meta"],
          ["gov", "\u6CBB\u7406", "shield"]
        ].map(([key, label, icon]) => /* @__PURE__ */ h(
          "button",
          {
            key,
            type: "button",
            onClick: () => setDockTab(key),
            style: {
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              height: 24,
              padding: "0 10px",
              border: 0,
              borderBottom: `2px solid ${dockTab === key ? T.accent : "transparent"}`,
              background: dockTab === key ? T.bg1 : "transparent",
              color: dockTab === key ? T.accent : T.t2,
              fontSize: 11.5,
              fontWeight: dockTab === key ? 600 : 400,
              cursor: "pointer"
            }
          },
          /* @__PURE__ */ h(Icon, { name: icon, size: 12 }),
          label
        )), /* @__PURE__ */ h("span", { style: { flex: 1 } }), /* @__PURE__ */ h(
          "button",
          {
            type: "button",
            onClick: () => setDockOpen(false),
            title: "\u6536\u8D77",
            style: { border: 0, background: "transparent", color: T.t3, cursor: "pointer", fontSize: 11, padding: "0 8px" }
          },
          "\u25BE"
        )),
        /* @__PURE__ */ h("div", { style: { position: "relative", flex: 1, minHeight: 0, overflow: "auto" } }, dockTab === "table" && /* @__PURE__ */ h(AttributeTable, { detail: activeRuntime && activeRuntime.detail }), dockTab === "info" && /* @__PURE__ */ h(LayerInfo, { detail: activeRuntime && activeRuntime.detail, layer: activeLayer }), dockTab === "gov" && /* @__PURE__ */ h(GovernanceView, { detail: activeRuntime && activeRuntime.detail, onHandoff: () => handoff() }))
      ) : /* @__PURE__ */ h(
        "div",
        {
          onClick: () => setDockOpen(true),
          style: {
            height: 22,
            flex: "0 0 22px",
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "0 8px",
            borderTop: `1px solid ${T.bar}`,
            background: T.bg2,
            fontSize: 11,
            color: T.t3,
            cursor: "pointer"
          }
        },
        "\u25B4 \u5C55\u5F00\u5C5E\u6027\u8868 / \u56FE\u5C42\u4FE1\u606F / \u6CBB\u7406"
      );
      return /* @__PURE__ */ h(
        "div",
        {
          style: {
            display: "flex",
            flexDirection: "column",
            height: "100%",
            minHeight: 0,
            background: T.bg0,
            color: T.t1,
            fontSize: 12.5,
            overflow: "hidden"
          }
        },
        menuBar,
        toolbar,
        /* @__PURE__ */ h("div", { style: { flex: 1, display: "flex", minHeight: 0 } }, /* @__PURE__ */ h(
          "div",
          {
            style: {
              width: leftW,
              flex: `0 0 ${leftW}px`,
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              background: T.bg1,
              borderRight: `1px solid ${T.bar}`
            }
          },
          browserOpen && /* @__PURE__ */ h("div", { style: { display: "flex", flexDirection: "column", flex: layersOpen ? "1 1 55%" : "1 1 100%", minHeight: 0 } }, /* @__PURE__ */ h(BrowserPanel, { onAddLayers: addLayers, onMessage: notify })),
          layersOpen && /* @__PURE__ */ h(
            LayersPanel,
            {
              project,
              onChange: (next) => setProject(next),
              onSelect: selectLayer,
              activeId,
              onZoom: (node) => zoomToLayer(node),
              onOpenProperties: (node, tab) => {
                setDockOpen(true);
                setDockTab(tab === "table" ? "table" : "info");
                selectLayer(node);
              },
              onHandoff: handoff,
              onMessage: notify
            }
          )
        ), /* @__PURE__ */ h(
          Splitter,
          {
            onDrag: ({ x }) => {
              setLeftW(Math.min(460, Math.max(200, x)));
              setTimeout(() => window.__geocatMap && window.__geocatMap.invalidateSize(), 10);
            }
          }
        ), /* @__PURE__ */ h("div", { style: { flex: 1, display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0 } }, /* @__PURE__ */ h("div", { style: { flex: 1, display: "flex", flexDirection: "column", minHeight: 0 } }, /* @__PURE__ */ h(
          MapCanvas,
          {
            project,
            activeId,
            onCoord: (x, y) => setCoord(x === null ? null : [x, y]),
            onScale: setScale,
            onError: notify
          }
        )), dockOpen && /* @__PURE__ */ h(
          Splitter,
          {
            onDrag: ({ dy }) => {
              setDockH((h0) => Math.min(460, Math.max(110, h0 - dy)));
              setTimeout(() => window.__geocatMap && window.__geocatMap.invalidateSize(), 10);
            }
          }
        ), dock)),
        statusBar
      );
    }
    function AttributeTable({ detail }) {
      const [page, setPage] = (0, import_react5.useState)(0);
      const [q, setQ] = (0, import_react5.useState)("");
      if (!detail) return /* @__PURE__ */ h("div", { style: { padding: 14, fontSize: 12, color: T.t3 } }, "\u672A\u9009\u62E9\u56FE\u5C42");
      const fields = detail.dataset && detail.dataset.fields || [];
      const feats = detail.geojson && detail.geojson.features || [];
      if (!fields.length) return /* @__PURE__ */ h("div", { style: { padding: 14, fontSize: 12, color: T.t3 } }, "\u8BE5\u56FE\u5C42\u6CA1\u6709\u5C5E\u6027\u5B57\u6BB5");
      const needle = q.trim().toLowerCase();
      const filtered = needle ? feats.filter((f) => Object.values(f.properties || {}).some((v) => String(v ?? "").toLowerCase().includes(needle))) : feats;
      const pageSize = 100;
      const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
      const cur = Math.min(page, pages - 1);
      const slice = filtered.slice(cur * pageSize, cur * pageSize + pageSize);
      const th = {
        position: "sticky",
        top: 0,
        zIndex: 2,
        textAlign: "left",
        padding: "2px 7px",
        fontSize: 11,
        fontWeight: 600,
        color: T.t2,
        background: T.bg2,
        borderBottom: `1px solid ${T.bar}`,
        borderRight: `1px solid ${T.bar}`,
        whiteSpace: "nowrap"
      };
      const td = {
        padding: "1px 7px",
        height: 20,
        fontSize: 11.5,
        borderBottom: `1px solid ${T.bar}`,
        borderRight: `1px solid ${T.bar}`,
        whiteSpace: "nowrap",
        maxWidth: 240,
        overflow: "hidden",
        textOverflow: "ellipsis"
      };
      return /* @__PURE__ */ h("div", null, /* @__PURE__ */ h("div", { style: { display: "flex", alignItems: "center", gap: 8, padding: "3px 8px", borderBottom: `1px solid ${T.bar}` } }, /* @__PURE__ */ h(
        "input",
        {
          value: q,
          onChange: (e) => {
            setQ(e.target.value);
            setPage(0);
          },
          placeholder: "\u7B5B\u9009\u5C5E\u6027\u503C\u2026",
          style: { height: 22, width: 180, padding: "0 6px", fontSize: 11.5, borderRadius: 3, border: `1px solid ${T.bar}`, background: T.bg0, color: T.t1, outline: "none" }
        }
      ), /* @__PURE__ */ h("span", { style: { fontSize: 11, color: T.t3 } }, filtered.length, " \u6761"), /* @__PURE__ */ h("span", { style: { flex: 1 } }), /* @__PURE__ */ h("button", { type: "button", onClick: () => setPage(Math.max(0, cur - 1)), disabled: cur === 0, style: { border: `1px solid ${T.bar}`, background: T.bg1, borderRadius: 3, cursor: cur === 0 ? "default" : "pointer", fontSize: 11, opacity: cur === 0 ? 0.5 : 1 } }, "\u2039"), /* @__PURE__ */ h("span", { style: { fontSize: 11, minWidth: 52, textAlign: "center", color: T.t2 } }, cur + 1, " / ", pages), /* @__PURE__ */ h("button", { type: "button", onClick: () => setPage(Math.min(pages - 1, cur + 1)), disabled: cur >= pages - 1, style: { border: `1px solid ${T.bar}`, background: T.bg1, borderRadius: 3, cursor: cur >= pages - 1 ? "default" : "pointer", fontSize: 11, opacity: cur >= pages - 1 ? 0.5 : 1 } }, "\u203A")), /* @__PURE__ */ h("table", { style: { borderCollapse: "collapse", width: "max-content", minWidth: "100%" } }, /* @__PURE__ */ h("thead", null, /* @__PURE__ */ h("tr", null, /* @__PURE__ */ h("th", { style: { ...th, textAlign: "right" } }, "#"), fields.map((f) => /* @__PURE__ */ h("th", { key: f, style: th }, f)))), /* @__PURE__ */ h("tbody", null, slice.map((f, i) => /* @__PURE__ */ h("tr", { key: i }, /* @__PURE__ */ h("td", { style: { ...td, textAlign: "right", color: T.t3 } }, cur * pageSize + i + 1), fields.map((name) => {
        const v = f.properties ? f.properties[name] : void 0;
        const empty = v === null || v === void 0 || v === "";
        return /* @__PURE__ */ h("td", { key: name, style: { ...td, color: empty ? T.t3 : T.t1, fontStyle: empty ? "italic" : "normal" } }, empty ? "\u2205" : String(v));
      }))))));
    }
    function LayerInfo({ detail, layer }) {
      if (!layer) return /* @__PURE__ */ h("div", { style: { padding: 14, fontSize: 12, color: T.t3 } }, "\u672A\u9009\u62E9\u56FE\u5C42");
      const rows = [
        ["\u540D\u79F0", layer.name],
        ["\u6570\u636E\u6E90", layer.sourceId],
        ["\u56FE\u5C42", layer.layerName || "\u2014"],
        ["\u5B50\u96C6\u8868\u8FBE\u5F0F", layer.filter || "\u2014"],
        ["\u8981\u7D20\u6570", layer.runtime && layer.runtime.featureCount != null ? layer.runtime.featureCount : "\u2014"],
        ["\u5750\u6807\u7CFB", detail && detail.meta && detail.meta.crs || detail && detail.sourceCrs && detail.sourceCrs.id || "WGS84"],
        ["\u5B57\u6BB5\u6570", detail && detail.dataset ? detail.dataset.fieldCount : "\u2014"],
        ["\u8D28\u91CF\u8BC4\u5206", layer.runtime && layer.runtime.score != null ? `${layer.runtime.score} (${layer.runtime.grade})` : "\u2014"]
      ];
      return /* @__PURE__ */ h("div", { style: { padding: "8px 12px" } }, /* @__PURE__ */ h("table", { style: { borderCollapse: "collapse", fontSize: 11.5 } }, /* @__PURE__ */ h("tbody", null, rows.map(([k, v]) => /* @__PURE__ */ h("tr", { key: k }, /* @__PURE__ */ h("td", { style: { padding: "2px 12px 2px 0", color: T.t3, verticalAlign: "top", whiteSpace: "nowrap" } }, k), /* @__PURE__ */ h("td", { style: { padding: "2px 0", color: T.t1, wordBreak: "break-all" } }, String(v)))))), layer.runtime && layer.runtime.warnings && layer.runtime.warnings.length > 0 && /* @__PURE__ */ h("div", { style: { marginTop: 8, fontSize: 11, color: T.warn } }, layer.runtime.warnings.map((w, i) => /* @__PURE__ */ h("div", { key: i }, "\xB7 ", w))));
    }
    function GovernanceView({ detail, onHandoff }) {
      if (!detail) return /* @__PURE__ */ h("div", { style: { padding: 14, fontSize: 12, color: T.t3 } }, "\u672A\u9009\u62E9\u56FE\u5C42");
      const score = detail.score || {};
      const issues = detail.issues || [];
      return /* @__PURE__ */ h("div", { style: { padding: "8px 12px" } }, /* @__PURE__ */ h("div", { style: { display: "flex", alignItems: "center", gap: 14, marginBottom: 8 } }, /* @__PURE__ */ h("div", { style: { fontSize: 24, fontWeight: 700, color: T.t1 } }, score.score), /* @__PURE__ */ h("div", { style: { fontSize: 11, color: T.t3 } }, score.grade, " \u7EA7 \xB7 \u60E9\u7F5A ", score.penalty), /* @__PURE__ */ h("span", { style: { flex: 1 } }), /* @__PURE__ */ h(ToolButton, { icon: "shield", label: "\u4EA4\u7ED9 DeepSeek \u6CBB\u7406", onClick: onHandoff })), /* @__PURE__ */ h("div", { style: { fontSize: 11.5, fontWeight: 600, color: T.t2, margin: "4px 0" } }, "\u95EE\u9898\uFF08", issues.length, "\uFF09"), issues.length === 0 ? /* @__PURE__ */ h("div", { style: { fontSize: 11.5, color: T.t3 } }, "\u672A\u53D1\u73B0\u95EE\u9898") : issues.slice(0, 40).map((it) => /* @__PURE__ */ h("div", { key: it.id + it.name, style: { display: "flex", gap: 8, fontSize: 11.5, padding: "1px 0" } }, /* @__PURE__ */ h("code", { style: { color: T.t3, fontSize: 10.5, width: 44 } }, it.id), /* @__PURE__ */ h("span", { style: { flex: 1 } }, it.name), /* @__PURE__ */ h("span", { style: { color: T.t2 } }, "\xD7 ", it.count), /* @__PURE__ */ h("span", { style: { color: T.t3, width: 28 } }, it.severity))));
    }

    // plugin/src-ui/index.jsx
    var inject = ["slots"];
    function apply(ctx) {
      const offs = [];
      offs.push(
        ctx.slots.register(
          { name: "sidebar.panellist", id: PANEL_ID, order: 20, label: () => "\u5730\u7406\u76EE\u5F55" },
          () => h(CatalogIcon, { size: 18 })
        )
      );
      offs.push(
        ctx.slots.register({ name: "main", key: PANEL_ID }, () => h(GeoCatalogPanel))
      );
      ctx.effect(() => () => {
        for (const off of offs) {
          try {
            if (typeof off === "function") off();
          } catch {
          }
        }
        document.querySelectorAll("[data-geocat]").forEach((el) => el.remove());
        if (window.__geocatMap) {
          try {
            window.__geocatMap.remove();
          } catch {
          }
          window.__geocatMap = null;
        }
      });
    }

    return module.exports;
  },
});
