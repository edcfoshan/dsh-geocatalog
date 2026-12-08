/** Layers 面板：QGIS 式图层树，可见性、Z 序、分组、渲染器分类子节点 */
import { useState, useRef } from 'react';
import { h } from './jsx.js';
import { T, Icon, PanelHeader, Checkbox, ContextMenu, EmptyHint, InlineEdit } from './ui.jsx';
import {
  checkboxState,
  nodeChecked,
  isNodeVisible,
  allLayers,
  findNode,
  visibleLayers,
  applyCheck,
  setRecursive,
  uncheckWithAncestors,
  checkWithAncestors,
  enforceExclusiveOnOpen,
  renameNode,
  setExpanded,
  setFilter,
  setCategoryChecked,
  moveNode,
  moveByOffset,
  moveToEdge,
  groupSelected,
  dropRowToIndex,
  removeNode,
} from '../../src/client/core/layerTree.js';

const GRADE_COLOR = { A: '#2e7d32', B: '#689f38', C: '#c17900', D: '#d84315', E: '#c62828' };

export function LayersPanel({ project, onChange, onSelect, activeId, onZoom, onOpenProperties, onHandoff, onMessage }) {
  const [ctxMenu, setCtxMenu] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [dragState, setDragState] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const listRef = useRef(null);

  const layers = project.layers || [];
  const selected = project.selectedIds || [];
  const multi = selected.length > 1;

  const update = (next) => onChange({ ...project, layers: next });

  const toggle = (node, ctrlKey) => {
    const hit = findNode(layers, node.id);
    if (!hit) return;
    let next;
    if (ctrlKey && node.kind === 'layer') {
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
      // 范围选择：在同层里从最后选中到当前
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

  /** 拖拽：拖到组项身上 = 插入该组顶部；拖到行间 = 插入该位置 */
  const onDragStart = (e, node) => {
    e.stopPropagation();
    setDragState({ id: node.id, index: findNode(layers, node.id) });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', node.id);
  };

  const onDrop = (e, targetNode, position) => {
    e.preventDefault();
    e.stopPropagation();
    const draggedId = dragState && dragState.id;
    setDragState(null);
    setDropTarget(null);
    if (!draggedId) return;

    if (targetNode && targetNode.kind === 'group' && position === 'on') {
      // 落到组身上 = 插入该组首位
      update(moveNode(layers, draggedId, targetNode.id, 0));
      return;
    }
    if (targetNode) {
      const hit = findNode(layers, targetNode.id);
      if (!hit) return;
      const parentId = hit.parent ? hit.parent.id : null;
      const dropRow = position === 'before' ? hit.index : hit.index + 1;
      const srcIndex = findNode(layers, draggedId).index;
      update(moveNode(layers, draggedId, parentId, dropRowToIndex(dropRow, srcIndex)));
    }
  };

  const renderNode = (node, depth) => {
    const isGroup = node.kind === 'group';
    const isActive = activeId === node.id || (project.selectedIds || []).includes(node.id);
    const visible = isNodeVisible(node);
    const checked = node.checked === true;
    const runtime = node.runtime || {};
    const grade = runtime.grade;
    const score = runtime.score;
    const hasFilter = isGroup ? false : Boolean(node.filter);
    const categories = (!isGroup && node.renderer && node.renderer.categories) || [];

    const row = (
      <div
        key={node.id}
        draggable
        onDragStart={(e) => onDragStart(e, node)}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = (e.clientY - rect.top) / rect.height;
          const position = isGroup && ratio > 0.25 && ratio < 0.75 ? 'on' : ratio < 0.5 ? 'before' : 'after';
          setDropTarget({ id: node.id, position });
        }}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(e) => onDrop(e, node, dropTarget && dropTarget.id === node.id ? dropTarget.position : 'after')}
        onClick={(e) => select(node, e)}
        onDoubleClick={() => isGroup && update(setExpanded(layers, node.id, !node.expanded))}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!(project.selectedIds || []).includes(node.id)) select(node, e);
          setCtxMenu({ x: e.clientX, y: e.clientY, node });
        }}
        title={`${node.name}${isGroup ? '（组）' : `\n${node.sourceId || ''}`}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          height: 24,
          paddingLeft: 6 + depth * 14,
          paddingRight: 6,
          cursor: 'pointer',
          fontSize: 12,
          background: isActive ? `color-mix(in srgb, ${T.accent} 14%, transparent)` : 'transparent',
          borderTop: dropTarget && dropTarget.id === node.id && dropTarget.position === 'before' ? `2px solid ${T.accent}` : '2px solid transparent',
          borderBottom: dropTarget && dropTarget.id === node.id && dropTarget.position === 'after' ? `2px solid ${T.accent}` : '2px solid transparent',
          boxShadow: dropTarget && dropTarget.id === node.id && dropTarget.position === 'on' ? `inset 0 0 0 1px ${T.accent}` : 'none',
          opacity: visible ? 1 : 0.55,
        }}
      >
        <span
          style={{ width: 12, display: 'inline-flex', justifyContent: 'center', color: T.t3, fontSize: 9 }}
          onClick={(e) => {
            e.stopPropagation();
            if (isGroup && node.children.length) update(setExpanded(layers, node.id, !node.expanded));
          }}
        >
          {isGroup && node.children.length ? (node.expanded ? '▾' : '▸') : ''}
        </span>

        <Checkbox
          state={checked}
          onChange={(v) => {
            const next = applyCheck(layers, node.id, v, false);
            update(enforceExclusiveOnOpen(next, node.id));
          }}
          title={isGroup ? '显示/隐藏组（Ctrl 连带子项）' : '显示/隐藏图层'}
        />

        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: isGroup ? 1 : '50%',
            background: grade ? GRADE_COLOR[grade] || T.t3 : isGroup ? '#b4762a' : '#2f6fa8',
            flex: '0 0 7px',
          }}
        />

        <Icon name={isGroup ? (node.expanded ? 'folderOpen' : 'folder') : 'layers'} size={12} color={isGroup ? '#b4762a' : '#2f6fa8'} />

        {renaming === node.id ? (
          <InlineEdit
            value={node.name}
            onCommit={(v) => {
              update(renameNode(layers, node.id, v));
              setRenaming(null);
            }}
            onCancel={() => setRenaming(null)}
          />
        ) : (
          <span
            style={{
              flex: 1,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontStyle: visible ? 'normal' : 'italic',
            }}
          >
            {node.name}
            {runtime.showFeatureCount && runtime.featureCount != null && ` [${runtime.featureCount}]`}
          </span>
        )}

        {hasFilter && <span title={`子集表达式：${node.filter}`} style={{ color: '#c17900', fontSize: 10, flex: '0 0 auto' }}>ƒ</span>}
        {runtime.broken && <Icon name="error" size={11} color={T.err} />}
        {!runtime.crs && <Icon name="warn" size={11} color={T.warn} />}
        {score != null && <span style={{ fontSize: 10, color: T.t3, flex: '0 0 auto' }}>{score}</span>}
      </div>
    );

    const childRows = [];
    if (isGroup && node.expanded) {
      for (const child of node.children || []) childRows.push(renderNode(child, depth + 1));
    }
    // 渲染器分类子节点
    if (!isGroup && node.expanded && categories.length) {
      categories.forEach((cat, idx) => {
        childRows.push(
          <div
            key={`${node.id}-cat-${idx}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              height: 20,
              paddingLeft: 6 + (depth + 1) * 14 + 18,
              paddingRight: 6,
              fontSize: 11.5,
              color: cat.checked === false ? T.t3 : T.t1,
            }}
          >
            <input
              type="checkbox"
              checked={cat.checked !== false}
              onChange={(e) => update(setCategoryChecked(layers, node.id, idx, e.target.checked))}
              style={{ margin: 0, cursor: 'pointer' }}
            />
            <span style={{ width: 9, height: 9, borderRadius: 2, background: cat.color || T.t3, flex: '0 0 9px' }} />
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cat.label || cat.value}</span>
          </div>,
        );
      });
    }

    return (
      <div key={node.id}>
        {row}
        {childRows}
      </div>
    );
  };

  const sel = (project.selectedIds || [])
    .map((id) => findNode(layers, id))
    .filter(Boolean)
    .map((x) => x.node);
  const selLayers = sel.filter((n) => n.kind === 'layer');
  const selSingle = sel.length === 1;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 45%' }}>
      <PanelHeader title="Layers" right={<span style={{ fontSize: 10, fontWeight: 400 }}>{allLayers(layers).length}</span>} />
      <div
        ref={listRef}
        style={{ flex: 1, overflow: 'auto', minHeight: 0 }}
        onClick={(e) => {
          if (e.target === listRef.current) onChange({ ...project, selectedIds: [] });
        }}
        onContextMenu={(e) => {
          if (e.target === listRef.current) {
            e.preventDefault();
            setCtxMenu({ x: e.clientX, y: e.clientY, node: null });
          }
        }}
      >
        {layers.length === 0 ? (
          <EmptyHint>
            项目里还没有图层。
            <br />
            在 Browser 里双击地理文件，或拖进来。
          </EmptyHint>
        ) : (
          layers.map((node) => renderNode(node, 0))
        )}
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={
            ctxMenu.node
              ? [
                  ctxMenu.node.kind === 'layer' && { label: '缩放至图层', icon: 'zoomLayer', onClick: () => onZoom(ctxMenu.node) },
                  ctxMenu.node.kind === 'layer' && { label: '打开属性表', icon: 'table', onClick: () => onOpenProperties(ctxMenu.node, 'table') },
                  ctxMenu.node.kind === 'layer' && { label: '图层属性…', icon: 'props', onClick: () => onOpenProperties(ctxMenu.node, 'info') },
                  ctxMenu.node.kind === 'layer' && { label: '交给 DeepSeek 治理', icon: 'shield', onClick: () => onHandoff([ctxMenu.node]) },
                  '---',
                  ctxMenu.node.kind === 'group' && {
                    label: '互斥组',
                    checked: ctxMenu.node.mutuallyExclusive === true,
                    onClick: () =>
                      update(
                        layers.map(function toggle(n) {
                          if (n.id === ctxMenu.node.id) return { ...n, mutuallyExclusive: !n.mutuallyExclusive };
                          return n.kind === 'group' ? { ...n, children: n.children.map(toggle) } : n;
                        }),
                      ),
                  },
                  ctxMenu.node.kind === 'group' && { label: '重命名组', hint: 'F2', onClick: () => setRenaming(ctxMenu.node.id) },
                  ctxMenu.node.kind === 'layer' && { label: '重命名图层', hint: 'F2', onClick: () => setRenaming(ctxMenu.node.id) },
                  sel.length >= 2 && { label: '把选中项收进新组', onClick: () => update(groupSelected(layers, project.selectedIds, '新建组')) },
                  ctxMenu.node.kind === 'group' && {
                    label: '解散组',
                    onClick: () => {
                      const children = ctxMenu.node.children || [];
                      const [without, removed] = removeNode(layers, ctxMenu.node.id);
                      if (!removed) return;
                      const hit = findNode(without, ctxMenu.node.id);
                      const parentId = null;
                      let next = without;
                      for (const child of children) next = [...[], next].flat();
                      onChange({ ...project, layers: without, selectedIds: [] });
                      // 简化处理：并入根层末尾
                      onChange({ ...project, layers: [...without, ...children], selectedIds: [] });
                    },
                  },
                  '---',
                  { label: '移到顶部', icon: 'up', onClick: () => update(moveToEdge(layers, ctxMenu.node.id, 'top')) },
                  { label: '移到底部', icon: 'down', onClick: () => update(moveToEdge(layers, ctxMenu.node.id, 'bottom')) },
                  ctxMenu.node.kind === 'layer' && {
                    label: '过滤…',
                    hint: 'Ctrl+F',
                    onClick: () => {
                      const expr = window.prompt('子集表达式', ctxMenu.node.filter || '');
                      if (expr !== null) update(setFilter(layers, ctxMenu.node.id, expr));
                    },
                  },
                  '---',
                  { label: '移除', icon: 'remove', onClick: () => {
                    const [next] = removeNode(layers, ctxMenu.node.id);
                    onChange({ ...project, layers: next, selectedIds: (project.selectedIds || []).filter((x) => x !== ctxMenu.node.id) });
                  } },
                ].filter(Boolean)
              : [
                  {
                    label: '新建组',
                    onClick: () => {
                      const { createGroup } = require('../../src/client/core/layerTree.js');
                      onChange({ ...project, layers: [...layers, createGroup({ name: '新建组' })] });
                    },
                  },
                  sel.length >= 2 && { label: '把选中项收进新组', onClick: () => update(groupSelected(layers, project.selectedIds, '新建组')) },
                ].filter(Boolean)
          }
        />
      )}
    </div>
  );
}