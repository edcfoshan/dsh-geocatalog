/**
 * 主面板：QGIS 式五部件（菜单栏 / 工具栏 / 面板 / 画布 / 状态栏）
 *
 * 定位见 docs/adr/0005：浏览优先，治理交给 Agent。
 */
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { h } from './jsx.js';
import { T, Icon, CatalogIcon, ToolButton, Splitter } from './ui.jsx';
import { BrowserPanel } from './BrowserPanel.jsx';
import { LayersPanel } from './LayersPanel.jsx';
import { MapCanvas, zoomToLayer, fmtScale } from './MapCanvas.jsx';
import { api } from './api.js';
import {
  createLayer,
  createGroup,
  findNode,
  allLayers,
  setFilter,
  setExpanded,
  serializeTree,
  deserializeTree,
} from '../../src/client/core/layerTree.js';
import { createProject, projectStats, projectFileName } from '../../src/client/core/project.js';

export const PANEL_ID = 'geocatalog';

export function GeoCatalogPanel() {
  const [project, setProject] = useState(() => ({ ...createProject({ name: '未命名项目' }), selectedIds: [] }));
  const [activeId, setActiveId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [coord, setCoord] = useState(null);
  const [scale, setScale] = useState(null);
  const [message, setMessage] = useState('');
  const [menu, setMenu] = useState(null);
  const [leftW, setLeftW] = useState(280);
  const [dockH, setDockH] = useState(170);
  const [browserOpen, setBrowserOpen] = useState(true);
  const [layersOpen, setLayersOpen] = useState(true);
  const [dockOpen, setDockOpen] = useState(true);
  const [dockTab, setDockTab] = useState('table');
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState([]);

  const notify = useCallback((text) => {
    setMessage(text);
  }, []);

  /* ------------------------------ 图层装载 ------------------------------ */

  const loadLayerData = useCallback(
    async (layer) => {
      if (!layer || !layer.sourceId) return;
      try {
        const data = await api.dataset(layer.sourceId, { geom: true, where: layer.filter });
        setProject((prev) => {
          const next = prev.layers.map(function apply(n) {
            if (n.id === layer.id) {
              return {
                ...n,
                runtime: {
                  ...(n.runtime || {}),
                  geojson: data.geojson,
                  score: data.score ? data.score.score : null,
                  grade: data.score ? data.score.grade : null,
                  featureCount: data.dataset ? data.dataset.featureCount : null,
                  crs: data.meta ? data.meta.crs || (data.sourceCrs && data.sourceCrs.id) : null,
                  warnings: data.warnings || [],
                  detail: data,
                },
              };
            }
            return n.kind === 'group' ? { ...n, children: n.children.map(apply) } : n;
          });
          return { ...prev, layers: next };
        });
        setDetail({ layerId: layer.id, data });
        notify(`${layer.name}：${data.dataset ? data.dataset.featureCount : 0} 要素`);
      } catch (e) {
        notify(`加载失败：${e.message}`);
        setProject((prev) => ({
          ...prev,
          layers: prev.layers.map(function mark(n) {
            if (n.id === layer.id) return { ...n, runtime: { ...(n.runtime || {}), broken: true } };
            return n.kind === 'group' ? { ...n, children: n.children.map(mark) } : n;
          }),
        }));
      }
    },
    [notify],
  );

  /* ------------------------------ 添加图层 ------------------------------ */

  const addLayers = useCallback(
    async (entries) => {
      const existing = new Set(allLayers(project.layers).map((l) => `${l.sourceId}::${l.layerName || ''}`));
      const added = [];
      for (const entry of entries) {
        const key = `${entry.id}::${entry.layer || ''}`;
        if (existing.has(key)) continue;
        added.push(
          createLayer({
            name: entry.name,
            sourceId: entry.id,
            layerName: entry.layer || null,
            runtime: { featureCount: entry.featureCount || null },
          }),
        );
      }
      if (!added.length) {
        notify('这些图层已在项目中');
        return;
      }
      // 新图层插到顶部（Z 序最上）
      setProject((prev) => ({ ...prev, layers: [...added, ...prev.layers], selectedIds: [added[0].id] }));
      setActiveId(added[0].id);
      notify(`已添加 ${added.length} 个图层`);
      for (const l of added) await loadLayerData(l);
    },
    [project.layers, loadLayerData, notify],
  );

  /* ------------------------------ 选中与详情 ------------------------------ */

  const selectLayer = useCallback(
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
    [project.layers, loadLayerData],
  );

  const activeLayer = useMemo(() => {
    const hit = findNode(project.layers, activeId);
    return hit ? hit.node : null;
  }, [project.layers, activeId]);

  /* ------------------------------ 交给 Agent ------------------------------ */

  const handoff = useCallback(
    async (nodes) => {
      const targets = (nodes && nodes.length ? nodes : activeLayer ? [activeLayer] : []).filter((n) => n.kind === 'layer');
      if (!targets.length) return notify('先选中一个图层');
      setBusy(true);
      try {
        const payload = {
          layers: targets.map((n) => ({
            name: n.name,
            sourceId: n.sourceId,
            layerName: n.layerName,
            filter: n.filter || '',
            score: n.runtime ? n.runtime.score : null,
            featureCount: n.runtime ? n.runtime.featureCount : null,
          })),
          intent: 'govern',
        };
        const res = await api.handoff(payload);
        notify(res.message || '已交给 DeepSeek');
      } catch (e) {
        notify(`交给 DeepSeek 失败：${e.message}`);
      } finally {
        setBusy(false);
      }
    },
    [activeLayer, notify],
  );

  /* ------------------------------ 项目读写 ------------------------------ */

  const saveProject = useCallback(async () => {
    try {
      const name = project.name || '未命名项目';
      const res = await api.saveProject(name, { ...project, layers: serializeTree(project.layers) });
      notify(`已保存：${res.file || projectFileName(name)}`);
      const list = await api.listProjects();
      setProjects(list.projects || []);
    } catch (e) {
      notify(`保存失败：${e.message}`);
    }
  }, [project, notify]);

  const openProject = useCallback(
    async (name) => {
      try {
        const res = await api.loadProject(name);
        const raw = res.project || res;
        const layers = deserializeTree(raw.layers || []);
        setProject({
          ...createProject({ name: raw.name, layers, mapView: raw.mapView }),
          selectedIds: [],
        });
        setDetail(null);
        setActiveId(null);
        notify(`已打开：${name}`);
        if (res.warnings && res.warnings.length) notify(`已打开（${res.warnings.length} 条警告）`);
      } catch (e) {
        notify(`打开失败：${e.message}`);
      }
    },
    [notify],
  );

  useEffect(() => {
    api
      .listProjects()
      .then((r) => setProjects(r.projects || []))
      .catch(() => {});
  }, []);

  /* ------------------------------ 菜单 ------------------------------ */

  const MENUS = [
    {
      key: 'project',
      label: '项目',
      items: [
        { label: '保存项目', icon: 'save', onClick: saveProject },
        { label: '另存为…', icon: 'save', onClick: saveProject },
        '---',
        ...(projects.length
          ? projects.slice(0, 8).map((p) => ({ label: `打开：${p.name}`, icon: 'open', onClick: () => openProject(p.name) }))
          : [{ label: '（还没有已保存的项目）', disabled: true }]),
        '---',
        { label: '新建空项目', icon: 'addLayer', onClick: () => { setProject({ ...createProject({ name: '未命名项目' }), selectedIds: [] }); setDetail(null); setActiveId(null); } },
      ],
    },
    {
      key: 'view',
      label: '视图',
      items: [
        { label: `${browserOpen ? '隐藏' : '显示'} Browser`, icon: 'browser', checked: browserOpen, onClick: () => setBrowserOpen((v) => !v) },
        { label: `${layersOpen ? '隐藏' : '显示'} Layers`, icon: 'layers', checked: layersOpen, onClick: () => setLayersOpen((v) => !v) },
        { label: `${dockOpen ? '隐藏' : '显示'} 底部面板`, icon: 'table', checked: dockOpen, onClick: () => setDockOpen((v) => !v) },
      ],
    },
    {
      key: 'layer',
      label: '图层',
      items: [
        { label: '缩放至图层', icon: 'zoomLayer', disabled: !activeLayer, onClick: () => activeLayer && zoomToLayer(activeLayer) },
        { label: '全图', icon: 'zoomFull', onClick: () => window.__geocatMap && window.__geocatMap.setView([34.5, 108], 4) },
        '---',
        { label: '过滤…', icon: 'filter', disabled: !activeLayer, onClick: () => {
          const expr = window.prompt('子集表达式', (activeLayer && activeLayer.filter) || '');
          if (expr !== null) {
            setProject((prev) => ({ ...prev, layers: setFilter(prev.layers, activeLayer.id, expr) }));
            loadLayerData({ ...activeLayer, filter: expr });
          }
        } },
        { label: '新建组', icon: 'folder', onClick: () => setProject((prev) => ({ ...prev, layers: [...prev.layers, createGroup({ name: '新建组' })] })) },
      ],
    },
    {
      key: 'help',
      label: '帮助',
      items: [{ label: '关于 GeoCatalog', icon: 'info', onClick: () => notify('GeoCatalog · QGIS 风格面板 · 浏览优先，治理交给 DeepSeek') }],
    },
  ];

  useEffect(() => {
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  /* ------------------------------ 渲染 ------------------------------ */

  const stats = projectStats(project);
  const activeRuntime = activeLayer && activeLayer.runtime;

  const menuBar = (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        height: 26,
        padding: '0 4px',
        background: T.bg2,
        borderBottom: `1px solid ${T.bar}`,
        flex: '0 0 auto',
        position: 'relative',
        zIndex: 20,
      }}
    >
      {MENUS.map((m) => (
        <div key={m.key} style={{ position: 'relative' }}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMenu(menu === m.key ? null : m.key);
            }}
            style={{
              border: 0,
              background: menu === m.key ? `color-mix(in srgb, ${T.accent} 16%, transparent)` : 'transparent',
              color: T.t1,
              fontSize: 12,
              padding: '0 9px',
              height: 24,
              borderRadius: 3,
              cursor: 'pointer',
            }}
          >
            {m.label}
          </button>
          {menu === m.key && (
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                top: 26,
                left: 0,
                minWidth: 200,
                background: T.overlay,
                border: `1px solid ${T.bar}`,
                borderRadius: 4,
                boxShadow: '0 6px 20px rgba(0,0,0,0.18)',
                padding: 3,
                zIndex: 30,
              }}
            >
              {m.items.map((item, i) =>
                item === '---' ? (
                  <div key={i} style={{ height: 1, background: T.bar, margin: '3px 4px' }} />
                ) : (
                  <button
                    key={item.label}
                    type="button"
                    disabled={item.disabled}
                    onClick={() => {
                      setMenu(null);
                      item.onClick && item.onClick();
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      width: '100%',
                      border: 0,
                      background: 'transparent',
                      color: item.disabled ? T.t3 : T.t1,
                      fontSize: 12,
                      padding: '5px 8px',
                      borderRadius: 3,
                      cursor: item.disabled ? 'default' : 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <span style={{ width: 14 }}>{item.checked ? '✓' : item.icon ? <Icon name={item.icon} size={13} /> : null}</span>
                    {item.label}
                  </button>
                ),
              )}
            </div>
          )}
        </div>
      ))}
      <span style={{ flex: 1 }} />
      <span style={{ fontSize: 10.5, color: T.t3, paddingRight: 6 }}>{project.name}</span>
    </div>
  );

  const toolbar = (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        height: 30,
        padding: '0 6px',
        background: T.bg1,
        borderBottom: `1px solid ${T.bar}`,
        flex: '0 0 auto',
        overflow: 'hidden',
      }}
    >
      <ToolButton icon="addLayer" label="添加图层" onClick={() => setBrowserOpen(true)} title="在 Browser 里双击文件" />
      <span style={{ width: 1, height: 18, background: T.bar, margin: '0 4px' }} />
      <ToolButton icon="zoomLayer" label="缩放至图层" onClick={() => activeLayer && zoomToLayer(activeLayer)} disabled={!activeLayer} />
      <ToolButton icon="zoomFull" label="全图" onClick={() => window.__geocatMap && window.__geocatMap.setView([34.5, 108], 4)} />
      <span style={{ width: 1, height: 18, background: T.bar, margin: '0 4px' }} />
      <ToolButton icon="save" label="保存项目" onClick={saveProject} />
      <span style={{ flex: 1 }} />
      <ToolButton icon="shield" label={busy ? '处理中…' : '交给 DeepSeek'} onClick={() => handoff()} disabled={!activeLayer || busy} title="把选中图层交给 Agent 治理" />
      <span style={{ fontSize: 10.5, color: T.t3, marginLeft: 8, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{message}</span>
    </div>
  );

  const statusBar = (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        height: 22,
        padding: '0 8px',
        background: T.bg2,
        borderTop: `1px solid ${T.bar}`,
        fontSize: 11,
        color: T.t2,
        flex: '0 0 auto',
      }}
    >
      <span style={{ minWidth: 150, fontFamily: 'ui-monospace, monospace' }}>{coord ? `${coord[0].toFixed(5)}, ${coord[1].toFixed(5)}` : '—'}</span>
      <span style={{ width: 1, height: 12, background: T.bar }} />
      <span style={{ minWidth: 76 }}>比例尺 {fmtScale(scale)}</span>
      <span style={{ width: 1, height: 12, background: T.bar }} />
      <span>EPSG:4326</span>
      <span style={{ width: 1, height: 12, background: T.bar }} />
      <span>{stats.layerCount} 图层{stats.groupCount ? ` / ${stats.groupCount} 组` : ''}</span>
      <span style={{ flex: 1 }} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 320 }}>{message || '就绪'}</span>
    </div>
  );

  const dock = dockOpen ? (
    <div
      style={{
        height: dockH,
        flex: `0 0 ${dockH}px`,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        borderTop: `1px solid ${T.bar}`,
        background: T.bg1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', height: 24, background: T.bg2, borderBottom: `1px solid ${T.bar}`, flex: '0 0 auto' }}>
        {[
          ['table', '属性表', 'table'],
          ['info', '图层信息', 'meta'],
          ['gov', '治理', 'shield'],
        ].map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setDockTab(key)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              height: 24,
              padding: '0 10px',
              border: 0,
              borderBottom: `2px solid ${dockTab === key ? T.accent : 'transparent'}`,
              background: dockTab === key ? T.bg1 : 'transparent',
              color: dockTab === key ? T.accent : T.t2,
              fontSize: 11.5,
              fontWeight: dockTab === key ? 600 : 400,
              cursor: 'pointer',
            }}
          >
            <Icon name={icon} size={12} />
            {label}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          onClick={() => setDockOpen(false)}
          title="收起"
          style={{ border: 0, background: 'transparent', color: T.t3, cursor: 'pointer', fontSize: 11, padding: '0 8px' }}
        >
          ▾
        </button>
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'auto' }}>
        {dockTab === 'table' && <AttributeTable detail={activeRuntime && activeRuntime.detail} />}
        {dockTab === 'info' && <LayerInfo detail={activeRuntime && activeRuntime.detail} layer={activeLayer} />}
        {dockTab === 'gov' && <GovernanceView detail={activeRuntime && activeRuntime.detail} onHandoff={() => handoff()} />}
      </div>
    </div>
  ) : (
    <div
      onClick={() => setDockOpen(true)}
      style={{
        height: 22,
        flex: '0 0 22px',
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '0 8px',
        borderTop: `1px solid ${T.bar}`,
        background: T.bg2,
        fontSize: 11,
        color: T.t3,
        cursor: 'pointer',
      }}
    >
      ▴ 展开属性表 / 图层信息 / 治理
    </div>
  );

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        background: T.bg0,
        color: T.t1,
        fontSize: 12.5,
        overflow: 'hidden',
      }}
    >
      {menuBar}
      {toolbar}
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <div
          style={{
            width: leftW,
            flex: `0 0 ${leftW}px`,
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            background: T.bg1,
            borderRight: `1px solid ${T.bar}`,
          }}
        >
          {browserOpen && (
            <div style={{ display: 'flex', flexDirection: 'column', flex: layersOpen ? '1 1 55%' : '1 1 100%', minHeight: 0 }}>
              <BrowserPanel onAddLayers={addLayers} onMessage={notify} />
            </div>
          )}
          {layersOpen && (
            <LayersPanel
              project={project}
              onChange={(next) => setProject(next)}
              onSelect={selectLayer}
              activeId={activeId}
              onZoom={(node) => zoomToLayer(node)}
              onOpenProperties={(node, tab) => {
                setDockOpen(true);
                setDockTab(tab === 'table' ? 'table' : 'info');
                selectLayer(node);
              }}
              onHandoff={handoff}
              onMessage={notify}
            />
          )}
        </div>
        <Splitter
          onDrag={({ x }) => {
            setLeftW(Math.min(460, Math.max(200, x)));
            setTimeout(() => window.__geocatMap && window.__geocatMap.invalidateSize(), 10);
          }}
        />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <MapCanvas
              project={project}
              activeId={activeId}
              onCoord={(x, y) => setCoord(x === null ? null : [x, y])}
              onScale={setScale}
              onError={notify}
            />
          </div>
          {dockOpen && (
            <Splitter
              onDrag={({ dy }) => {
                setDockH((h0) => Math.min(460, Math.max(110, h0 - dy)));
                setTimeout(() => window.__geocatMap && window.__geocatMap.invalidateSize(), 10);
              }}
            />
          )}
          {dock}
        </div>
      </div>
      {statusBar}
    </div>
  );
}

/* ------------------------------ 底部面板内容 ------------------------------ */

function AttributeTable({ detail }) {
  const [page, setPage] = useState(0);
  const [q, setQ] = useState('');
  if (!detail) return <div style={{ padding: 14, fontSize: 12, color: T.t3 }}>未选择图层</div>;
  const fields = (detail.dataset && detail.dataset.fields) || [];
  const feats = (detail.geojson && detail.geojson.features) || [];
  if (!fields.length) return <div style={{ padding: 14, fontSize: 12, color: T.t3 }}>该图层没有属性字段</div>;

  const needle = q.trim().toLowerCase();
  const filtered = needle ? feats.filter((f) => Object.values(f.properties || {}).some((v) => String(v ?? '').toLowerCase().includes(needle))) : feats;
  const pageSize = 100;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const cur = Math.min(page, pages - 1);
  const slice = filtered.slice(cur * pageSize, cur * pageSize + pageSize);

  const th = {
    position: 'sticky',
    top: 0,
    zIndex: 2,
    textAlign: 'left',
    padding: '2px 7px',
    fontSize: 11,
    fontWeight: 600,
    color: T.t2,
    background: T.bg2,
    borderBottom: `1px solid ${T.bar}`,
    borderRight: `1px solid ${T.bar}`,
    whiteSpace: 'nowrap',
  };
  const td = {
    padding: '1px 7px',
    height: 20,
    fontSize: 11.5,
    borderBottom: `1px solid ${T.bar}`,
    borderRight: `1px solid ${T.bar}`,
    whiteSpace: 'nowrap',
    maxWidth: 240,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 8px', borderBottom: `1px solid ${T.bar}` }}>
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(0);
          }}
          placeholder="筛选属性值…"
          style={{ height: 22, width: 180, padding: '0 6px', fontSize: 11.5, borderRadius: 3, border: `1px solid ${T.bar}`, background: T.bg0, color: T.t1, outline: 'none' }}
        />
        <span style={{ fontSize: 11, color: T.t3 }}>{filtered.length} 条</span>
        <span style={{ flex: 1 }} />
        <button type="button" onClick={() => setPage(Math.max(0, cur - 1))} disabled={cur === 0} style={{ border: `1px solid ${T.bar}`, background: T.bg1, borderRadius: 3, cursor: cur === 0 ? 'default' : 'pointer', fontSize: 11, opacity: cur === 0 ? 0.5 : 1 }}>‹</button>
        <span style={{ fontSize: 11, minWidth: 52, textAlign: 'center', color: T.t2 }}>{cur + 1} / {pages}</span>
        <button type="button" onClick={() => setPage(Math.min(pages - 1, cur + 1))} disabled={cur >= pages - 1} style={{ border: `1px solid ${T.bar}`, background: T.bg1, borderRadius: 3, cursor: cur >= pages - 1 ? 'default' : 'pointer', fontSize: 11, opacity: cur >= pages - 1 ? 0.5 : 1 }}>›</button>
      </div>
      <table style={{ borderCollapse: 'collapse', width: 'max-content', minWidth: '100%' }}>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: 'right' }}>#</th>
            {fields.map((f) => <th key={f} style={th}>{f}</th>)}
          </tr>
        </thead>
        <tbody>
          {slice.map((f, i) => (
            <tr key={i}>
              <td style={{ ...td, textAlign: 'right', color: T.t3 }}>{cur * pageSize + i + 1}</td>
              {fields.map((name) => {
                const v = f.properties ? f.properties[name] : undefined;
                const empty = v === null || v === undefined || v === '';
                return (
                  <td key={name} style={{ ...td, color: empty ? T.t3 : T.t1, fontStyle: empty ? 'italic' : 'normal' }}>
                    {empty ? '∅' : String(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LayerInfo({ detail, layer }) {
  if (!layer) return <div style={{ padding: 14, fontSize: 12, color: T.t3 }}>未选择图层</div>;
  const rows = [
    ['名称', layer.name],
    ['数据源', layer.sourceId],
    ['图层', layer.layerName || '—'],
    ['子集表达式', layer.filter || '—'],
    ['要素数', layer.runtime && layer.runtime.featureCount != null ? layer.runtime.featureCount : '—'],
    ['坐标系', (detail && detail.meta && detail.meta.crs) || (detail && detail.sourceCrs && detail.sourceCrs.id) || 'WGS84'],
    ['字段数', detail && detail.dataset ? detail.dataset.fieldCount : '—'],
    ['质量评分', layer.runtime && layer.runtime.score != null ? `${layer.runtime.score} (${layer.runtime.grade})` : '—'],
  ];
  return (
    <div style={{ padding: '8px 12px' }}>
      <table style={{ borderCollapse: 'collapse', fontSize: 11.5 }}>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td style={{ padding: '2px 12px 2px 0', color: T.t3, verticalAlign: 'top', whiteSpace: 'nowrap' }}>{k}</td>
              <td style={{ padding: '2px 0', color: T.t1, wordBreak: 'break-all' }}>{String(v)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {layer.runtime && layer.runtime.warnings && layer.runtime.warnings.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 11, color: T.warn }}>
          {layer.runtime.warnings.map((w, i) => <div key={i}>· {w}</div>)}
        </div>
      )}
    </div>
  );
}

function GovernanceView({ detail, onHandoff }) {
  if (!detail) return <div style={{ padding: 14, fontSize: 12, color: T.t3 }}>未选择图层</div>;
  const score = detail.score || {};
  const issues = detail.issues || [];
  return (
    <div style={{ padding: '8px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 8 }}>
        <div style={{ fontSize: 24, fontWeight: 700, color: T.t1 }}>{score.score}</div>
        <div style={{ fontSize: 11, color: T.t3 }}>
          {score.grade} 级 · 惩罚 {score.penalty}
        </div>
        <span style={{ flex: 1 }} />
        <ToolButton icon="shield" label="交给 DeepSeek 治理" onClick={onHandoff} />
      </div>
      <div style={{ fontSize: 11.5, fontWeight: 600, color: T.t2, margin: '4px 0' }}>问题（{issues.length}）</div>
      {issues.length === 0 ? (
        <div style={{ fontSize: 11.5, color: T.t3 }}>未发现问题</div>
      ) : (
        issues.slice(0, 40).map((it) => (
          <div key={it.id + it.name} style={{ display: 'flex', gap: 8, fontSize: 11.5, padding: '1px 0' }}>
            <code style={{ color: T.t3, fontSize: 10.5, width: 44 }}>{it.id}</code>
            <span style={{ flex: 1 }}>{it.name}</span>
            <span style={{ color: T.t2 }}>× {it.count}</span>
            <span style={{ color: T.t3, width: 28 }}>{it.severity}</span>
          </div>
        ))
      )}
    </div>
  );
}