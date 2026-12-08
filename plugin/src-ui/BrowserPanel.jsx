/** Browser 面板：QGIS 式磁盘树，三态懒加载，右键菜单 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { h } from './jsx.js';
import { T, Icon, PanelHeader, ContextMenu, EmptyHint, InlineEdit } from './ui.jsx';
import { api } from './api.js';
import {
  createItem,
  ItemType,
  ItemState,
  Capability,
  hasChildren,
  canFetchMore,
  populate,
  findItem,
  walkItems,
  compileFilter,
  filterPaths,
  FilterMode,
  sortItems,
} from '../../src/client/core/browserTree.js';

/** 文件扩展名 → 图层类型图标 */
function iconForEntry(entry) {
  if (entry.kind === 'folder' || entry.kind === 'drive' || entry.kind === 'special') return 'folder';
  const ext = String(entry.ext || '').toLowerCase();
  if (ext === '.gpkg') return 'db';
  if (ext === '.shp') return 'poly';
  if (ext === '.geojson' || ext === '.json' || ext === '.topojson') return 'line';
  if (ext === '.csv' || ext === '.tsv') return 'table';
  return 'table';
}

/** 把 /api/browse 的条目转成 Browser 节点 */
function toNode(entry) {
  const kindIcon = iconForEntry(entry);
  if (entry.kind === 'folder' || entry.kind === 'drive' || entry.kind === 'special') {
    return createItem({
      type: ItemType.Directory,
      path: entry.path,
      name: entry.label || entry.name,
      providerKey: entry.kind === 'special' ? 'special:Home' : 'special:Drives',
      capabilities: Capability.Fertile | Capability.Fast | Capability.ItemRepresentsFile,
      meta: { kind: entry.kind, icon: kindIcon },
      sortKey: entry.kind === 'folder' ? `0${entry.name}` : `1${entry.label || entry.name}`,
    });
  }
  return createItem({
    type: entry.layerable ? ItemType.Layer : ItemType.Custom,
    path: entry.path,
    name: entry.name,
    providerKey: 'ogr',
    capabilities: entry.layerable ? Capability.ItemRepresentsFile | Capability.Fast : Capability.Fast,
    layerType: entry.multiLayer ? 'Vector' : 'Vector',
    meta: { ...entry, icon: kindIcon },
    sortKey: `1${entry.name}`,
  });
}

export function BrowserPanel({ onAddLayers, onMessage, width }) {
  const [roots, setRoots] = useState([]);
  const [tree, setTree] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filterText, setFilterText] = useState('');
  const [filterMode, setFilterMode] = useState(FilterMode.Normal);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [ctxMenu, setCtxMenu] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [version, setVersion] = useState(0);

  const rerender = () => setVersion((v) => v + 1);

  /** 展开/折叠：懒加载入口 */
  const toggleExpand = useCallback(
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
    [],
  );

  /** 首次加载根节点 */
  useEffect(() => {
    (async () => {
      try {
        const res = await api.browse('');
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
      const { refreshChildren } = await import('../../src/client/core/browserTree.js');
      refreshChildren(node, (res.entries || []).map(toNode));
    }
    rerender();
  };

  const addFile = async (node, mode = 'reference') => {
    try {
      if (mode === 'copy') {
        const res = await api.importFile(node.path, 'copy');
        const layers = await api.fileLayers(res.path);
        onAddLayers(layers.layers || []);
        onMessage(`已复制 ${(res.copied || []).length} 个文件`);
      } else {
        const res = await api.fileLayers(node.path);
        const layers = res.layers || [];
        if (!layers.length) return onMessage('该文件没有可用图层');
        onAddLayers(layers);
        onMessage(`已添加 ${layers.length} 个图层`);
      }
    } catch (e) {
      onMessage(`添加失败：${e.message}`);
    }
  };

  const regex = useMemo(() => compileFilter(filterText, filterMode, caseSensitive), [filterText, filterMode, caseSensitive]);
  const keepPaths = useMemo(() => (regex ? filterPaths(tree, regex) : null), [tree, regex, version]);

  const visible = (node) => !keepPaths || keepPaths.has(node.path);

  /** 渲染一个节点及其子项 */
  const renderNode = (node, depth) => {
    if (!visible(node)) return null;
    const expandable = hasChildren(node);
    const isDir = node.type === ItemType.Directory || node.type === ItemType.Favorites || node.type === ItemType.Collection;
    const iconName = node.meta && node.meta.icon ? node.meta.icon : isDir ? 'folder' : 'table';
    const iconColor = isDir ? '#b4762a' : node.type === ItemType.Layer ? '#2f6fa8' : T.t3;

    return (
      <div key={node.path}>
        <div
          onClick={(e) => {
            e.stopPropagation();
            if (expandable) toggleExpand(node);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setCtxMenu({ x: e.clientX, y: e.clientY, node });
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (node.type === ItemType.Layer) addFile(node);
          }}
          title={node.path}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            height: 22,
            paddingLeft: 6 + depth * 12,
            paddingRight: 6,
            cursor: expandable || node.type === ItemType.Layer ? 'pointer' : 'default',
            fontSize: 12,
            color: node.type === ItemType.Layer ? T.t1 : T.t2,
            background: 'transparent',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = T.bg2;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
          }}
        >
          <span style={{ width: 12, display: 'inline-flex', justifyContent: 'center', color: T.t3, fontSize: 9 }}>
            {node.state === ItemState.Populating ? '◌' : expandable ? (node.expanded ? '▾' : '▸') : ''}
          </span>
          <Icon name={iconName} size={13} color={iconColor} />
          {renaming === node.path ? (
            <InlineEdit value={node.name} onCommit={() => setRenaming(null)} onCancel={() => setRenaming(null)} />
          ) : (
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{node.name}</span>
          )}
          {node.type === ItemType.Layer && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                addFile(node);
              }}
              title="添加为图层"
              style={{ border: 0, background: 'transparent', color: T.accent, cursor: 'pointer', fontSize: 12, padding: '0 2px' }}
            >
              ＋
            </button>
          )}
        </div>
        {(node.children || []).map((child) => (node.expanded ? renderNode(child, depth + 1) : null))}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      <PanelHeader
        title="Browser"
        right={
          <div style={{ display: 'flex', gap: 2 }}>
            <button
              type="button"
              onClick={() => setShowFilter((v) => !v)}
              title="过滤"
              style={{ border: 0, background: showFilter ? `color-mix(in srgb, ${T.accent} 16%, transparent)` : 'transparent', color: T.t2, cursor: 'pointer', fontSize: 11, padding: '0 4px' }}
            >
              <Icon name="filter" size={12} />
            </button>
            <button
              type="button"
              onClick={async () => {
                setTree([]);
                setLoading(true);
                try {
                  const res = await api.browse('');
                  const nodes = (res.entries || []).map(toNode);
                  setRoots(nodes);
                  setTree(nodes);
                } catch (e) {
                  setError(e.message);
                }
                setLoading(false);
              }}
              title="刷新"
              style={{ border: 0, background: 'transparent', color: T.t2, cursor: 'pointer', fontSize: 11, padding: '0 4px' }}
            >
              <Icon name="refresh" size={12} />
            </button>
          </div>
        }
      />

      {showFilter && (
        <div style={{ display: 'flex', gap: 3, padding: '3px 6px', borderBottom: `1px solid ${T.bar}`, alignItems: 'center' }}>
          <input
            autoFocus
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="过滤…"
            style={{
              flex: 1,
              height: 20,
              fontSize: 11,
              padding: '0 5px',
              border: `1px solid ${T.bar}`,
              borderRadius: 3,
              background: T.bg0,
              color: T.t1,
              outline: 'none',
            }}
          />
          <select
            value={filterMode}
            onChange={(e) => setFilterMode(e.target.value)}
            title="过滤语法"
            style={{ height: 20, fontSize: 10.5, border: `1px solid ${T.bar}`, borderRadius: 3, background: T.bg0, color: T.t1 }}
          >
            <option value={FilterMode.Normal}>包含</option>
            <option value={FilterMode.Wildcards}>通配</option>
            <option value={FilterMode.Regex}>正则</option>
          </select>
          <button
            type="button"
            onClick={() => setCaseSensitive((v) => !v)}
            title="大小写敏感"
            style={{
              height: 20,
              fontSize: 10,
              border: `1px solid ${caseSensitive ? T.accent : T.bar}`,
              borderRadius: 3,
              background: caseSensitive ? `color-mix(in srgb, ${T.accent} 14%, transparent)` : 'transparent',
              color: T.t1,
              cursor: 'pointer',
              padding: '0 4px',
            }}
          >
            Aa
          </button>
        </div>
      )}

      <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
        {loading && <EmptyHint>读取中…</EmptyHint>}
        {error && <EmptyHint>读取失败：{error}</EmptyHint>}
        {!loading && !error && tree.length === 0 && <EmptyHint>没有可浏览的位置</EmptyHint>}
        {tree.map((node) => renderNode(node, 0))}
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={[
            ctxMenu.node.type === ItemType.Directory
              ? { label: '刷新', icon: 'refresh', onClick: () => refreshNode(ctxMenu.node) }
              : null,
            ctxMenu.node.type === ItemType.Layer
              ? { label: '添加为图层', icon: 'addLayer', onClick: () => addFile(ctxMenu.node, 'reference') }
              : null,
            ctxMenu.node.type === ItemType.Layer
              ? { label: '复制到数据目录并添加', icon: 'importFile', onClick: () => addFile(ctxMenu.node, 'copy') }
              : null,
            ctxMenu.node.type === ItemType.Layer ? '---' : null,
            ctxMenu.node.type === ItemType.Layer
              ? { label: '重命名', hint: 'F2', onClick: () => setRenaming(ctxMenu.node.path) }
              : null,
            ctxMenu.node.type === ItemType.Directory && ctxMenu.node.expanded
              ? { label: '折叠全部子项', onClick: () => { walkItems([ctxMenu.node], (n) => (n.expanded = false)); rerender(); } }
              : null,
          ].filter(Boolean)}
        />
      )}
    </div>
  );
}