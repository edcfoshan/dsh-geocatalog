/**
 * client.js — GeoCatalog 的 DSH Client 半侧（QGIS 风格）
 *
 * 结构参照 QGIS 桌面版五部件：
 *   菜单栏 · 工具栏 · 面板（Browser / Layers）· 地图画布 · 状态栏
 *
 * 注册位置：
 *   · main             key = 'geocatalog'
 *   · sidebar.panellist id = 'geocatalog'
 *
 * 约束：无 JSX、无 ESM import、无打包器，只能 require('react') + createElement。
 */
window.__ModuleLoader__.load({
  id: 'dsh-geocatalog',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useMemo, useCallback } = React;

    /* ============================ 常量 ============================ */

    const PANEL_ID = 'geocatalog';
    const BASE = '/geocatalog';

    const GEOM_COLOR = {
      Point: '#2f6fa8',
      MultiPoint: '#2f6fa8',
      LineString: '#2e7d5b',
      MultiLineString: '#2e7d5b',
      Polygon: '#b4762a',
      MultiPolygon: '#b4762a',
      None: '#8a97a3',
    };

    const SEV_LABEL = { blocker: '阻断', high: '高', medium: '中', low: '低', info: '提示' };
    const CAT_LABEL = { geometry: '几何', attribute: '属性', metadata: '元数据' };
    const KIND_LABEL = { file: '文件', shp: 'Shapefile', gpkg: 'GeoPackage', postgis: 'PostGIS' };

    /* ============================ 工具 ============================ */

    const fmtBytes = (n) => {
      if (n === null || n === undefined) return '-';
      if (n < 1024) return n + ' B';
      if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
      if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
      return (n / 1073741824).toFixed(2) + ' GB';
    };

    const gradeColor = (g) => ({ A: '#2e7d32', B: '#689f38', C: '#c17900', D: '#d84315', E: '#c62828' })[g] || '#8a97a3';

    async function jfetch(url, opts) {
      const res = await fetch(url, {
        headers: { 'content-type': 'application/json' },
        ...opts,
        body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
      });
      const text = await res.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        throw new Error('响应不是 JSON：' + text.slice(0, 120));
      }
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    }

    /** 1:N 比例尺分母（QGIS 状态栏用比例尺，不用 zoom level） */
    function scaleDenominator(zoom, lat) {
      const metersPerPixel = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
      return Math.round((metersPerPixel * 96) / 0.0254);
    }

    function fmtScale(den) {
      if (!Number.isFinite(den) || den <= 0) return '—';
      if (den >= 1000000) return `1:${Math.round(den / 100000) / 10}M`;
      if (den >= 1000) return `1:${Math.round(den / 100) * 100}`;
      return `1:${Math.round(den)}`;
    }

    /* ============================ 图标（自绘 16 个） ============================ */

    const ICONS = {
      addLayer: 'M12 5v14M5 12h14',
      browser: 'M3 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
      layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
      zoomLayer: 'M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4',
      zoomFull: 'M3 3h6v2H5v4H3zM15 3h6v6h-2V5h-4zM3 15h2v4h4v2H3zM19 15h2v6h-6v-2h4z',
      filter: 'M3 5h18l-7 8v6l-4-2v-4z',
      props: 'M4 6h16M4 12h16M4 18h10',
      refresh: 'M20 12a8 8 0 11-2.3-5.6M20 4v4h-4',
      remove: 'M6 6l12 12M18 6L6 18',
      up: 'M12 19V5M6 11l6-6 6 6',
      down: 'M12 5v14M6 13l6 6 6-6',
      importFile: 'M12 3v12M8 11l4 4 4-4M4 19h16',
      table: 'M4 5h16v14H4zM4 10h16M10 10v9',
      meta: 'M6 3h9l3 3v15H6zM9 9h6M9 13h6M9 17h4',
      shield: 'M12 3l7 3v5c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z',
      info: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8v.5M12 11v5',
    };

    function Icon({ name, size = 16, color }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: color || 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          style: { display: 'block', flex: '0 0 auto' },
        },
        h('path', { d: ICONS[name] || ICONS.info }),
      );
    }

    function CatalogIcon({ size = 16 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, style: { display: 'block' } },
        h('circle', { cx: 12, cy: 12, r: 10, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7 }),
        h('path', { d: 'M2 12h20M12 2c3.2 2.8 3.2 17.2 0 20M12 2c-3.2 2.8-3.2 17.2 0 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, opacity: 0.75 }),
        h('circle', { cx: 16.4, cy: 8.2, r: 1.9, fill: '#b4762a' }),
      );
    }

    /* ============================ Leaflet 装载 ============================ */

    let leafletPromise = null;
    function loadLeaflet() {
      if (window.L) return Promise.resolve(window.L);
      if (leafletPromise) return leafletPromise;
      leafletPromise = new Promise((resolve, reject) => {
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = `${BASE}/vendor/leaflet/leaflet.css`;
        css.dataset.geocat = '1';
        document.head.appendChild(css);
        const script = document.createElement('script');
        script.src = `${BASE}/vendor/leaflet/leaflet.js`;
        script.dataset.geocat = '1';
        script.onload = () => (window.L ? resolve(window.L) : reject(new Error('Leaflet 未挂到 window')));
        script.onerror = () => reject(new Error('Leaflet 加载失败'));
        document.head.appendChild(script);
      });
      return leafletPromise;
    }

    /* ============================ 通用控件 ============================ */

    const T = {
      bar: 'var(--dsw-alias-border-l1)',
      bg1: 'var(--dsw-alias-bg-layer-1)',
      bg2: 'var(--dsw-alias-bg-layer-2)',
      bg0: 'var(--dsw-alias-bg-base)',
      t1: 'var(--dsw-alias-label-primary)',
      t2: 'var(--dsw-alias-label-secondary)',
      t3: 'var(--dsw-alias-label-tertiary)',
      accent: 'var(--dsw-alias-brand-primary)',
    };

    function ToolButton({ icon, label, onClick, active, disabled, title }) {
      return h(
        'button',
        {
          type: 'button',
          onClick,
          disabled,
          title: title || label,
          'aria-label': label,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            height: 26,
            padding: '0 8px',
            fontSize: 12,
            borderRadius: 3,
            border: `1px solid ${active ? T.accent : 'transparent'}`,
            background: active ? 'color-mix(in srgb, ' + T.accent + ' 14%, transparent)' : 'transparent',
            color: disabled ? T.t3 : T.t1,
            cursor: disabled ? 'default' : 'pointer',
            opacity: disabled ? 0.5 : 1,
            whiteSpace: 'nowrap',
          },
        },
        icon ? h(Icon, { name: icon, size: 15 }) : null,
        label ? h('span', null, label) : null,
      );
    }

    function PanelHeader({ title, extra }) {
      return h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            height: 24,
            padding: '0 8px',
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: 0.3,
            textTransform: 'uppercase',
            color: T.t2,
            background: T.bg2,
            borderBottom: `1px solid ${T.bar}`,
            flex: '0 0 auto',
          },
        },
        h('span', { style: { flex: 1 } }, title),
        extra,
      );
    }

    /* ============================ Browser 面板 ============================ */

    function BrowserPanel({ onAddLayer, onMessage }) {
      const [path, setPath] = useState('');
      const [data, setData] = useState(null);
      const [err, setErr] = useState(null);
      const [busy, setBusy] = useState(false);
      const [expanded, setExpanded] = useState(() => new Set());
      const [children, setChildren] = useState(() => ({}));
      const [ctxMenu, setCtxMenu] = useState(null);

      const load = useCallback(
        async (target) => {
          setBusy(true);
          setErr(null);
          try {
            const res = await jfetch(`${BASE}/api/browse?path=${encodeURIComponent(target || '')}`);
            setData(res);
            setPath(res.path || '');
          } catch (e) {
            setErr(e.message);
          } finally {
            setBusy(false);
          }
        },
        [],
      );

      useEffect(() => {
        load('');
      }, [load]);

      const toggleDir = async (entry) => {
        const next = new Set(expanded);
        if (next.has(entry.path)) {
          next.delete(entry.path);
          setExpanded(next);
          return;
        }
        next.add(entry.path);
        setExpanded(next);
        if (!children[entry.path]) {
          try {
            const res = await jfetch(`${BASE}/api/browse?path=${encodeURIComponent(entry.path)}`);
            setChildren((prev) => ({ ...prev, [entry.path]: res.entries }));
          } catch (e) {
            setChildren((prev) => ({ ...prev, [entry.path]: [{ name: `（无法读取：${e.message}）`, kind: 'error' }] }));
          }
        }
      };

      const addFile = async (entry) => {
        try {
          const res = await jfetch(`${BASE}/api/file/layers?path=${encodeURIComponent(entry.path)}`);
          const layers = res.layers || [];
          if (!layers.length) return onMessage('该文件没有可用图层', 'warn');
          onAddLayer(layers);
        } catch (e) {
          onMessage(`添加失败：${e.message}`, 'err');
        }
      };

      /** 复制进数据目录（QGIS 的「导入到…」语义） */
      const copyInto = async (entry) => {
        try {
          const res = await jfetch(`${BASE}/api/import`, { method: 'POST', body: { path: entry.path, mode: 'copy' } });
          onMessage(`已复制 ${(res.copied || []).length} 个文件 → ${res.id}`);
          const layers = (await jfetch(`${BASE}/api/file/layers?path=${encodeURIComponent(res.path)}`)).layers || [];
          if (layers.length) onAddLayer(layers);
        } catch (e) {
          onMessage(`复制失败：${e.message}`, 'err');
        }
      };

      const rows = [];
      const renderEntries = (entries, depth) => {
        for (const entry of entries || []) {
          if (entry.kind === 'folder' || entry.kind === 'special' || entry.kind === 'drive') {
            const isOpen = expanded.has(entry.path);
            rows.push(
              h(
                'div',
                {
                  key: `d:${entry.path}`,
                  onClick: () => toggleDir(entry),
                  title: entry.path,
                  style: {
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    height: 22,
                    paddingLeft: 6 + depth * 12,
                    paddingRight: 6,
                    cursor: 'pointer',
                    fontSize: 12,
                    color: T.t1,
                  },
                },
                h('span', { style: { width: 10, fontSize: 9, color: T.t3 } }, isOpen ? '▾' : '▸'),
                h(Icon, { name: 'browser', size: 13, color: '#b4762a' }),
                h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, entry.label || entry.name),
              ),
            );
            if (isOpen) renderEntries(children[entry.path], depth + 1);
            continue;
          }
          if (entry.kind === 'error') {
            rows.push(h('div', { key: `e:${Math.random()}`, style: { paddingLeft: 20 + depth * 12, fontSize: 11, color: T.t3 } }, entry.name));
            continue;
          }
          const layerable = entry.layerable;
          rows.push(
            h(
              'div',
              {
                key: `f:${entry.path}`,
                onDoubleClick: layerable ? () => addFile(entry) : undefined,
                onContextMenu: layerable
                  ? (ev) => {
                      ev.preventDefault();
                      setCtxMenu({ x: ev.clientX, y: ev.clientY, entry });
                    }
                  : undefined,
                title: layerable ? `${entry.path}\n双击添加为图层，右键更多` : entry.path,
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  height: 22,
                  paddingLeft: 20 + depth * 12,
                  paddingRight: 6,
                  fontSize: 12,
                  color: layerable ? T.t1 : T.t3,
                  cursor: layerable ? 'pointer' : 'default',
                },
              },
              h(Icon, { name: entry.multiLayer ? 'layers' : 'table', size: 12, color: layerable ? '#2f6fa8' : T.t3 }),
              h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, entry.name),
              layerable
                ? h(
                    'button',
                    {
                      type: 'button',
                      onClick: (ev) => {
                        ev.stopPropagation();
                        addFile(entry);
                      },
                      title: '添加为图层',
                      style: {
                        border: 0,
                        background: 'transparent',
                        color: T.accent,
                        cursor: 'pointer',
                        fontSize: 11,
                        padding: '0 2px',
                      },
                    },
                    '＋',
                  )
                : null,
            ),
          );
        }
      };

      if (data) renderEntries(data.entries, 0);

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 } },
        h(PanelHeader, {
          title: 'Browser',
          extra: h(
            'div',
            { style: { display: 'flex', gap: 2 } },
            h('button', {
              type: 'button',
              onClick: () => load(''),
              title: '回到根目录',
              style: { border: 0, background: 'transparent', color: T.t2, cursor: 'pointer', fontSize: 11 },
            }, '根'),
            data && data.parent
              ? h('button', {
                  type: 'button',
                  onClick: () => load(data.parent),
                  title: '上一级',
                  style: { border: 0, background: 'transparent', color: T.t2, cursor: 'pointer', fontSize: 11 },
                }, '↑')
              : null,
          ),
        }),
        h(
          'div',
          {
            style: {
              padding: '3px 8px',
              fontSize: 10.5,
              color: T.t3,
              borderBottom: `1px solid ${T.bar}`,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            },
            title: path || '根',
          },
          path || '根',
        ),
        h(
          'div',
          { style: { flex: 1, overflow: 'auto', minHeight: 0 } },
          busy && !data ? h('div', { style: { padding: 12, fontSize: 11.5, color: T.t3 } }, '读取中…') : null,
          err ? h('div', { style: { padding: 10, fontSize: 11.5, color: '#c62828' } }, err) : null,
          rows,
        ),
        ctxMenu
          ? h(
              'div',
              {
                onClick: () => setCtxMenu(null),
                style: { position: 'fixed', inset: 0, zIndex: 60 },
              },
              h(
                'div',
                {
                  onClick: (e) => e.stopPropagation(),
                  style: {
                    position: 'fixed',
                    left: Math.min(ctxMenu.x, window.innerWidth - 200),
                    top: Math.min(ctxMenu.y, window.innerHeight - 110),
                    minWidth: 186,
                    background: T.bg1,
                    border: `1px solid ${T.bar}`,
                    borderRadius: 4,
                    boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
                    padding: 3,
                    zIndex: 61,
                  },
                },
                [
                  ['添加为图层', 'addLayer', () => addFile(ctxMenu.entry)],
                  ['复制到数据目录并添加', 'importFile', () => copyInto(ctxMenu.entry)],
                ].map(([label, icon, action]) =>
                  h(
                    'button',
                    {
                      key: label,
                      type: 'button',
                      onClick: () => {
                        setCtxMenu(null);
                        action();
                      },
                      style: {
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        width: '100%',
                        border: 0,
                        background: 'transparent',
                        color: T.t1,
                        fontSize: 12,
                        padding: '5px 8px',
                        borderRadius: 3,
                        cursor: 'pointer',
                        textAlign: 'left',
                      },
                    },
                    h(Icon, { name: icon, size: 13 }),
                    label,
                  ),
                ),
              ),
            )
          : null,
      );
    }

    /* ============================ Layers 面板 ============================ */

    function LayersPanel({ layers, activeId, onSelect, onToggle, onMove, onRemove, onZoom, onFilter, onMessage }) {
      const [editingFilter, setEditingFilter] = useState(null);
      const [draft, setDraft] = useState('');

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 45%' } },
        h(PanelHeader, { title: 'Layers', extra: h('span', { style: { fontSize: 10, fontWeight: 400 } }, `${layers.length}`) }),
        h(
          'div',
          { style: { flex: 1, overflow: 'auto', minHeight: 0 } },
          layers.length === 0
            ? h('div', { style: { padding: 12, fontSize: 11.5, color: T.t3, lineHeight: 1.6 } },
                '项目里还没有图层。',
                h('br'),
                '在 Browser 里双击地理文件添加。')
            : layers.map((layer, idx) =>
                h(
                  'div',
                  { key: layer.id, style: { borderBottom: `1px solid ${T.bar}` } },
                  h(
                    'div',
                    {
                      onClick: () => onSelect(layer.id),
                      title: layer.id,
                      style: {
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        height: 24,
                        padding: '0 6px',
                        cursor: 'pointer',
                        background: activeId === layer.id ? 'color-mix(in srgb, ' + T.accent + ' 14%, transparent)' : 'transparent',
                        fontSize: 12,
                      },
                    },
                    h('input', {
                      type: 'checkbox',
                      checked: layer.visible,
                      onClick: (e) => e.stopPropagation(),
                      onChange: () => onToggle(layer.id),
                      title: '显示 / 隐藏',
                      style: { margin: 0, cursor: 'pointer' },
                    }),
                    h('span', {
                      style: {
                        width: 7,
                        height: 7,
                        borderRadius: layer.kind === 'file' ? '50%' : 2,
                        background: gradeColor(layer.grade),
                        flex: '0 0 7px',
                      },
                      title: `质量 ${layer.score ?? '-'}`,
                    }),
                    h(
                      'span',
                      {
                        style: {
                          flex: 1,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          color: layer.visible ? T.t1 : T.t3,
                        },
                      },
                      layer.name,
                    ),
                    layer.filter
                      ? h('span', { title: `子集表达式：${layer.filter}`, style: { color: '#c17900', fontSize: 10 } }, 'ƒ')
                      : null,
                  ),
                  editingFilter === layer.id
                    ? h(
                        'div',
                        { style: { padding: '4px 6px 6px', display: 'flex', gap: 4 } },
                        h('input', {
                          value: draft,
                          autoFocus: true,
                          onChange: (e) => setDraft(e.target.value),
                          onKeyDown: (e) => {
                            if (e.key === 'Enter') {
                              onFilter(layer.id, draft);
                              setEditingFilter(null);
                            } else if (e.key === 'Escape') {
                              setEditingFilter(null);
                            }
                          },
                          placeholder: '"字段" > 100 AND "类型" = \'区\'',
                          style: {
                            flex: 1,
                            height: 22,
                            fontSize: 11,
                            fontFamily: 'ui-monospace, monospace',
                            padding: '0 5px',
                            borderRadius: 3,
                            border: `1px solid ${T.bar}`,
                            background: T.bg0,
                            color: T.t1,
                            outline: 'none',
                          },
                        }),
                        h('button', {
                          type: 'button',
                          onClick: () => {
                            onFilter(layer.id, draft);
                            setEditingFilter(null);
                          },
                          style: { border: `1px solid ${T.bar}`, background: T.bg1, borderRadius: 3, cursor: 'pointer', fontSize: 11, color: T.t1 },
                        }, '应用'),
                      )
                    : null,
                  activeId === layer.id
                    ? h(
                        'div',
                        { style: { display: 'flex', gap: 2, padding: '0 6px 4px 20px', flexWrap: 'wrap' } },
                        h(ToolButton, { icon: 'zoomLayer', label: '缩放至图层', onClick: () => onZoom(layer.id) }),
                        h(ToolButton, {
                          icon: 'filter',
                          label: '过滤',
                          active: !!layer.filter,
                          onClick: () => {
                            setDraft(layer.filter || '');
                            setEditingFilter(layer.id);
                          },
                        }),
                        h(ToolButton, { icon: 'up', onClick: () => onMove(layer.id, -1), disabled: idx === 0, title: '上移' }),
                        h(ToolButton, { icon: 'down', onClick: () => onMove(layer.id, 1), disabled: idx === layers.length - 1, title: '下移' }),
                        h(ToolButton, { icon: 'remove', onClick: () => onRemove(layer.id), title: '移除图层' }),
                      )
                    : null,
                ),
              ),
        ),
      );
    }

    /* ============================ 地图画布 ============================ */

    function MapCanvas({ layers, activeId, onCoord, onScale, onMessage }) {
      const hostRef = useRef(null);
      const mapRef = useRef(null);
      const layerRefs = useRef(new Map());
      const [ready, setReady] = useState(false);
      const [err, setErr] = useState(null);
      const activeRef = useRef(activeId);
      activeRef.current = activeId;

      useEffect(() => {
        let disposed = false;
        loadLeaflet()
          .then((L) => {
            if (disposed || !hostRef.current) return;
            const map = L.map(hostRef.current, {
              zoomControl: true,
              attributionControl: true,
              preferCanvas: true,
              worldCopyJump: true,
            }).setView([34.5, 108], 4);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
              maxZoom: 19,
              attribution: '© OpenStreetMap',
            }).addTo(map);
            L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
            map.on('mousemove', (e) => onCoord && onCoord(e.latlng.lng, e.latlng.lat));
            map.on('mouseout', () => onCoord && onCoord(null, null));
            const pushScale = () => {
              const c = map.getCenter();
              onScale && onScale(scaleDenominator(map.getZoom(), c.lat));
            };
            map.on('zoomend moveend', pushScale);
            pushScale();
            mapRef.current = map;
            window.__geocatMap = map;
            setReady(true);
            setTimeout(() => map.invalidateSize(), 60);
          })
          .catch((e) => setErr(e.message));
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

      // 图层同步：Z 序 —— 列表越靠上画得越靠上，所以逆序 addLayer
      useEffect(() => {
        const map = mapRef.current;
        const L = window.L;
        if (!map || !L || !ready) return;
        const alive = new Set();
        const ordered = [...layers].reverse();
        for (const layer of ordered) {
          alive.add(layer.id);
          const existing = layerRefs.current.get(layer.id);
          if (!layer.visible) {
            if (existing) {
              map.removeLayer(existing);
              layerRefs.current.delete(layer.id);
            }
            continue;
          }
          if (existing) map.removeLayer(existing);
          if (!layer.geojson) continue;
          const style = (f) => {
            const t = (f.geometry && f.geometry.type) || 'None';
            const color = GEOM_COLOR[t] || GEOM_COLOR.None;
            const isActive = activeRef.current === layer.id;
            return {
              color,
              weight: isActive ? 2.4 : 1.6,
              opacity: isActive ? 1 : 0.8,
              fillColor: color,
              fillOpacity: t.includes('Polygon') ? 0.22 : 0.85,
              radius: 4.5,
            };
          };
          const gl = L.geoJSON(layer.geojson, {
            style,
            pointToLayer: (f, latlng) => L.circleMarker(latlng, style(f)),
            onEachFeature: (f, lyr) => {
              const props = f.properties || {};
              const keys = Object.keys(props).slice(0, 12);
              const html =
                `<div style="font-weight:600;margin-bottom:4px">${layer.name}</div>` +
                keys
                  .map(
                    (k) =>
                      `<div style="display:flex;gap:8px;font-size:11px"><span style="color:#888;min-width:64px">${k}</span><span style="word-break:break-all">${
                        props[k] === null || props[k] === undefined ? '—' : String(props[k])
                      }</span></div>`,
                  )
                  .join('');
              lyr.bindPopup(html, { maxWidth: 320 });
            },
          }).addTo(map);
          layerRefs.current.set(layer.id, gl);
        }
        for (const [id, gl] of layerRefs.current) {
          if (!alive.has(id)) {
            map.removeLayer(gl);
            layerRefs.current.delete(id);
          }
        }
      }, [layers, ready]);

      return h(
        'div',
        { style: { position: 'relative', flex: 1, minHeight: 0, background: '#dfe7ee' } },
        h('div', { ref: hostRef, style: { position: 'absolute', inset: 0 } }),
        err
          ? h('div', {
              style: {
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: T.t2,
                fontSize: 12,
                background: T.bg2,
              },
            }, `地图不可用：${err}`)
          : null,
      );
    }

    /* ============================ 底部 dock ============================ */

    function AttributeDock({ detail, geojson }) {
      const [page, setPage] = useState(0);
      const [q, setQ] = useState('');
      const fields = (detail && detail.dataset && detail.dataset.fields) || [];
      const profiles = (detail && detail.dataset && detail.dataset.profiles) || [];
      const profMap = useMemo(() => new Map(profiles.map((p) => [p.name, p])), [profiles]);
      const feats = (geojson && geojson.features) || [];

      const filtered = useMemo(() => {
        if (!q.trim()) return feats;
        const needle = q.trim().toLowerCase();
        return feats.filter((f) => Object.values(f.properties || {}).some((v) => String(v === null || v === undefined ? '' : v).toLowerCase().includes(needle)));
      }, [feats, q]);

      const pageSize = 100;
      const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
      const cur = Math.min(page, pages - 1);
      const slice = filtered.slice(cur * pageSize, cur * pageSize + pageSize);

      if (!detail) return h('div', { style: { padding: 14, fontSize: 12, color: T.t3 } }, '未选择图层');
      if (!fields.length) return h('div', { style: { padding: 14, fontSize: 12, color: T.t3 } }, '该图层没有属性字段');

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

      return h(
        'div',
        { style: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '3px 8px', borderBottom: `1px solid ${T.bar}`, flex: '0 0 auto' } },
          h('input', {
            value: q,
            onChange: (e) => {
              setQ(e.target.value);
              setPage(0);
            },
            placeholder: '筛选属性值…',
            style: {
              height: 22,
              width: 190,
              padding: '0 6px',
              fontSize: 11.5,
              borderRadius: 3,
              border: `1px solid ${T.bar}`,
              background: T.bg0,
              color: T.t1,
              outline: 'none',
            },
          }),
          h('span', { style: { fontSize: 11, color: T.t3 } }, `${filtered.length} 条`),
          h('span', { style: { flex: 1 } }),
          h('button', {
            type: 'button',
            onClick: () => setPage(Math.max(0, cur - 1)),
            disabled: cur === 0,
            style: { border: `1px solid ${T.bar}`, background: T.bg1, borderRadius: 3, cursor: cur === 0 ? 'default' : 'pointer', fontSize: 11, opacity: cur === 0 ? 0.5 : 1 },
          }, '‹'),
          h('span', { style: { fontSize: 11, minWidth: 52, textAlign: 'center', color: T.t2 } }, `${cur + 1} / ${pages}`),
          h('button', {
            type: 'button',
            onClick: () => setPage(Math.min(pages - 1, cur + 1)),
            disabled: cur >= pages - 1,
            style: { border: `1px solid ${T.bar}`, background: T.bg1, borderRadius: 3, cursor: cur >= pages - 1 ? 'default' : 'pointer', fontSize: 11, opacity: cur >= pages - 1 ? 0.5 : 1 },
          }, '›'),
        ),
        h(
          'div',
          { style: { flex: 1, overflow: 'auto', minHeight: 0 } },
          h(
            'table',
            { style: { borderCollapse: 'collapse', width: 'max-content', minWidth: '100%' } },
            h('thead', null, h('tr', null,
              h('th', { style: { ...th, textAlign: 'right' } }, '#'),
              fields.map((f) => h('th', { key: f, style: th }, f)),
            )),
            h('tbody', null,
              slice.map((f, i) =>
                h('tr', { key: i },
                  h('td', { style: { ...td, textAlign: 'right', color: T.t3 } }, cur * pageSize + i + 1),
                  fields.map((name) => {
                    const v = f.properties ? f.properties[name] : undefined;
                    const empty = v === null || v === undefined || v === '';
                    return h(
                      'td',
                      {
                        key: name,
                        style: {
                          ...td,
                          color: empty ? T.t3 : T.t1,
                          fontStyle: empty ? 'italic' : 'normal',
                          textAlign: (profMap.get(name) || {}).kind === 'number' ? 'right' : 'left',
                        },
                      },
                      empty ? '∅' : String(v),
                    );
                  }),
                ),
              ),
            ),
          ),
        ),
      );
    }

    function MetadataDock({ detail, onSave }) {
      const [draft, setDraft] = useState(null);
      if (!detail) return h('div', { style: { padding: 14, fontSize: 12, color: T.t3 } }, '未选择图层');
      const meta = detail.meta || {};
      const schema = (detail.metaInfo && detail.metaInfo.schema) || [];
      const comp = (detail.metaInfo && detail.metaInfo.completeness) || { ratio: 0, missing: [] };
      const value = draft || meta;

      const field = (s) => {
        const v = Array.isArray(value[s.key]) ? value[s.key].join(', ') : value[s.key] === undefined ? '' : value[s.key];
        const onChange = (next) => setDraft({ ...value, [s.key]: next });
        const wide = s.type === 'textarea';
        const inputStyle = {
          height: 24,
          padding: '0 6px',
          fontSize: 11.5,
          borderRadius: 3,
          border: `1px solid ${T.bar}`,
          background: T.bg0,
          color: T.t1,
          outline: 'none',
          width: '100%',
        };
        return h(
          'div',
          { key: s.key, style: { display: 'flex', flexDirection: 'column', gap: 2, gridColumn: wide ? '1 / -1' : 'auto', minWidth: 0 } },
          h('label', { style: { fontSize: 10.5, color: T.t2 } }, s.label, s.required ? h('span', { style: { color: '#c62828' } }, ' *') : null),
          wide
            ? h('textarea', {
                value: v,
                onChange: (e) => onChange(e.target.value),
                placeholder: s.placeholder,
                style: { ...inputStyle, height: 46, padding: '4px 6px', resize: 'vertical', fontFamily: 'inherit' },
              })
            : s.type === 'select'
              ? h('select', { value: v, onChange: (e) => onChange(e.target.value), style: inputStyle },
                  ['', ...(s.options || [])].map((o) => h('option', { key: o, value: o }, o || '—')))
              : h('input', {
                  value: v,
                  onChange: (e) => onChange(e.target.value),
                  placeholder: s.placeholder,
                  type: s.type === 'date' ? 'date' : 'text',
                  style: inputStyle,
                }),
        );
      };

      return h(
        'div',
        { style: { position: 'absolute', inset: 0, overflow: 'auto', padding: '8px 10px 30px' } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('span', {
            style: {
              fontSize: 10.5,
              padding: '1px 7px',
              borderRadius: 8,
              background: comp.ratio === 1 ? 'color-mix(in srgb, #2e7d32 16%, transparent)' : 'color-mix(in srgb, #c17900 16%, transparent)',
              color: comp.ratio === 1 ? '#2e7d32' : '#c17900',
            },
          }, `必填 ${(comp.ratio * 100).toFixed(0)}%`),
          comp.missing && comp.missing.length
            ? h('span', { style: { fontSize: 10.5, color: T.t3 } }, `缺：${comp.missing.join('、')}`)
            : null,
          h('span', { style: { flex: 1 } }),
          h(ToolButton, {
            icon: 'meta',
            label: '保存',
            onClick: () => onSave(value),
            disabled: !draft,
          }),
        ),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '7px 12px' } }, schema.map(field)),
      );
    }

    function GovernanceDock({ detail, onFix, onReport, onExport, onFocus }) {
      if (!detail) return h('div', { style: { padding: 14, fontSize: 12, color: T.t3 } }, '未选择图层');
      const score = detail.score || {};
      const issues = detail.issues || [];
      const cat = score.byCategory || { geometry: 0, attribute: 0, metadata: 0 };
      const maxCat = Math.max(1, cat.geometry, cat.attribute, cat.metadata);
      const fixable = [...new Set(issues.filter((i) => i.fixable).map((i) => i.id))];

      return h(
        'div',
        { style: { position: 'absolute', inset: 0, overflow: 'auto', padding: '8px 10px 30px' } },
        h(
          'div',
          { style: { display: 'flex', gap: 14, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' } },
          h(
            'div',
            { style: { textAlign: 'center', minWidth: 74 } },
            h('div', { style: { fontSize: 28, fontWeight: 700, lineHeight: 1, color: gradeColor(score.grade) } }, score.score),
            h('div', { style: { fontSize: 10.5, color: T.t3, marginTop: 2 } }, `${score.grade} 级 · 惩罚 ${score.penalty}`),
          ),
          h(
            'div',
            { style: { flex: 1, minWidth: 180, display: 'flex', flexDirection: 'column', gap: 4 } },
            ['geometry', 'attribute', 'metadata'].map((k) =>
              h(
                'div',
                { key: k, style: { display: 'grid', gridTemplateColumns: '46px 1fr 34px', gap: 6, alignItems: 'center', fontSize: 11 } },
                h('span', { style: { color: T.t2 } }, CAT_LABEL[k]),
                h('div', { style: { height: 5, background: T.bg2, borderRadius: 3, overflow: 'hidden' } },
                  h('div', { style: { width: `${(cat[k] / maxCat) * 100}%`, height: '100%', background: k === 'geometry' ? '#2f6fa8' : k === 'attribute' ? '#2e7d5b' : '#7b5ea7' } })),
                h('span', { style: { textAlign: 'right', color: T.t1 } }, cat[k]),
              ),
            ),
          ),
          h(
            'div',
            { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
            h(ToolButton, { icon: 'shield', label: `自动修复 (${fixable.length})`, onClick: () => onFix(fixable), disabled: !fixable.length }),
            h(ToolButton, { icon: 'meta', label: '报告', onClick: onReport }),
            h(ToolButton, { icon: 'table', label: 'CSV', onClick: () => onExport('csv') }),
          ),
        ),
        h('div', { style: { fontSize: 11.5, fontWeight: 600, margin: '6px 0 5px', color: T.t2 } }, `问题（${issues.length}）`),
        issues.length === 0
          ? h('div', { style: { fontSize: 11.5, color: T.t3 } }, '未发现问题')
          : issues.map((it) =>
              h(
                'div',
                {
                  key: it.id + it.name,
                  style: {
                    border: `1px solid ${T.bar}`,
                    borderLeft: `3px solid ${it.severity === 'blocker' || it.severity === 'high' ? '#c62828' : it.severity === 'medium' ? '#c17900' : '#8a97a3'}`,
                    borderRadius: 3,
                    marginBottom: 4,
                    background: T.bg1,
                  },
                },
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'center', gap: 7, padding: '3px 7px', fontSize: 11.5 } },
                  h('code', { style: { fontSize: 10, color: T.t3 } }, it.id),
                  h('b', { style: { fontWeight: 600 } }, it.name),
                  h('span', { style: { color: T.t2 } }, `× ${it.count}`),
                  h('span', { style: { flex: 1 } }),
                  h('span', { style: { fontSize: 10, color: T.t3 } }, SEV_LABEL[it.severity] || it.severity),
                ),
                (it.samples || []).length
                  ? h(
                      'div',
                      { style: { padding: '0 7px 5px 7px' } },
                      it.samples.slice(0, 4).map((s, i) =>
                        h(
                          'div',
                          {
                            key: i,
                            onClick: () => typeof s.index === 'number' && onFocus(s.index),
                            style: {
                              fontSize: 10.5,
                              color: T.t3,
                              cursor: typeof s.index === 'number' ? 'pointer' : 'default',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            },
                          },
                          `${s.fid || ''} ${s.message || ''}`,
                        ),
                      ),
                    )
                  : null,
              ),
            ),
      );
    }

    /* ============================ 主面板 ============================ */

    function GeoCatalogPanel() {
      const [layers, setLayers] = useState([]);
      const [activeId, setActiveId] = useState(null);
      const [detail, setDetail] = useState(null);
      const [loading, setLoading] = useState(false);
      const [tab, setTab] = useState('table');
      const [coord, setCoord] = useState(null);
      const [scale, setScale] = useState(null);
      const [message, setMessage] = useState('');
      const [browserOpen, setBrowserOpen] = useState(true);
      const [layersOpen, setLayersOpen] = useState(true);
      const [dockOpen, setDockOpen] = useState(true);
      const [dockH, setDockH] = useState(190);
      const [leftW, setLeftW] = useState(280);

      const notify = useCallback((text, kind) => {
        setMessage(text);
        if (kind === 'err') console.error('[geocatalog]', text);
      }, []);

      const activeLayer = layers.find((l) => l.id === activeId) || null;

      const loadDetail = useCallback(
        async (id, filter) => {
          if (!id) return;
          setLoading(true);
          try {
            const qs = new URLSearchParams({ geom: '1', limit: '50000' });
            if (filter && filter.trim()) qs.set('where', filter.trim());
            const data = await jfetch(`${BASE}/api/dataset/${encodeURIComponent(id)}?${qs}`);
            setDetail(data);
            setLayers((prev) =>
              prev.map((l) =>
                l.id === id
                  ? {
                      ...l,
                      geojson: data.geojson,
                      score: data.score ? data.score.score : l.score,
                      grade: data.score ? data.score.grade : l.grade,
                      featureCount: data.dataset ? data.dataset.featureCount : l.featureCount,
                      kind: data.kind || l.kind,
                    }
                  : l,
              ),
            );
            notify(`${data.dataset ? data.dataset.featureCount : 0} 要素已载入`);
          } catch (e) {
            notify(`加载失败：${e.message}`, 'err');
          } finally {
            setLoading(false);
          }
        },
        [notify],
      );

      const addLayers = useCallback(
        async (entries) => {
          const added = [];
          for (const entry of entries) {
            if (layers.some((l) => l.id === entry.id)) continue;
            added.push({
              id: entry.id,
              name: entry.name,
              kind: entry.layer ? 'gpkg' : 'file',
              visible: true,
              filter: '',
              geojson: null,
              score: null,
              grade: 'A',
              featureCount: entry.featureCount || null,
            });
          }
          if (!added.length) {
            notify('这些图层已在项目中');
            return;
          }
          setLayers((prev) => [...added, ...prev]);
          notify(`已添加 ${added.length} 个图层`);
          if (!activeId) setActiveId(added[0].id);
          for (const l of added) await loadDetail(l.id, '');
        },
        [layers, activeId, loadDetail, notify],
      );

      useEffect(() => {
        if (activeId && (!detail || detail.id !== activeId)) {
          const layer = layers.find((l) => l.id === activeId);
          loadDetail(activeId, layer ? layer.filter : '');
        }
      }, [activeId]);

      const toggleVisible = (id) =>
        setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l)));

      const moveLayer = (id, delta) =>
        setLayers((prev) => {
          const idx = prev.findIndex((l) => l.id === id);
          const next = idx + delta;
          if (idx < 0 || next < 0 || next >= prev.length) return prev;
          const copy = [...prev];
          const [item] = copy.splice(idx, 1);
          copy.splice(next, 0, item);
          return copy;
        });

      const removeLayer = (id) => {
        setLayers((prev) => prev.filter((l) => l.id !== id));
        if (activeId === id) {
          const rest = layers.filter((l) => l.id !== id);
          setActiveId(rest.length ? rest[0].id : null);
          if (!rest.length) setDetail(null);
        }
      };

      const zoomToLayer = (id) => {
        const L = window.L;
        const layer = layers.find((l) => l.id === id);
        if (!L || !layer || !layer.geojson) return notify('该图层尚未载入几何');
        try {
          const bounds = L.geoJSON(layer.geojson).getBounds();
          if (bounds.isValid()) {
            const map = document.querySelector('.leaflet-container');
            if (map && map._leaflet_id) {
              // 通过全局实例缩放
              const inst = window.__geocatMap;
              if (inst) inst.fitBounds(bounds.pad(0.1), { maxZoom: 14 });
            }
          }
        } catch (e) {
          notify(`缩放失败：${e.message}`, 'err');
        }
      };

      const applyFilter = async (id, expr) => {
        setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, filter: expr } : l)));
        await loadDetail(id, expr);
      };

      const runFix = async (fixes) => {
        if (!activeId || !fixes.length) return;
        try {
          const res = await jfetch(`${BASE}/api/fix/${encodeURIComponent(activeId)}`, {
            method: 'POST',
            body: { fixes },
          });
          notify(res.outputFile ? `已修复 ${res.changed} 处 → ${res.outputFile}` : '没有变更');
          await loadDetail(activeId, activeLayer ? activeLayer.filter : '');
        } catch (e) {
          notify(`修复失败：${e.message}`, 'err');
        }
      };

      const exportAs = async (format) => {
        if (!activeId) return;
        try {
          const res = await jfetch(`${BASE}/api/export/${encodeURIComponent(activeId)}`, {
            method: 'POST',
            body: { format },
          });
          notify(`已生成 ${res.outFile}`);
        } catch (e) {
          notify(`导出失败：${e.message}`, 'err');
        }
      };

      const saveMeta = async (meta) => {
        if (!activeId) return;
        try {
          await jfetch(`${BASE}/api/meta/${encodeURIComponent(activeId)}`, { method: 'PUT', body: { meta } });
          notify('元数据已保存');
          await loadDetail(activeId, activeLayer ? activeLayer.filter : '');
        } catch (e) {
          notify(`保存失败：${e.message}`, 'err');
        }
      };

      /* ---- 分栏拖拽 ---- */
      const startDrag = (kind) => (e) => {
        e.preventDefault();
        const startX = e.clientX;
        const startY = e.clientY;
        const startLeft = leftW;
        const startDock = dockH;
        const onMove = (ev) => {
          if (kind === 'left') setLeftW(Math.min(460, Math.max(200, startLeft + ev.clientX - startX)));
          else setDockH(Math.min(460, Math.max(110, startDock - (ev.clientY - startY))));
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      };

      /* ---- 菜单 ---- */
      const [menu, setMenu] = useState(null);
      const MENUS = [
        { key: 'project', label: '项目', items: [
          { label: '刷新数据源', icon: 'refresh', onClick: () => { setLayers((prev) => prev.map((l) => ({ ...l, geojson: null }))); if (activeId) loadDetail(activeId, activeLayer ? activeLayer.filter : ''); } },
          { label: '移除全部图层', icon: 'remove', onClick: () => { setLayers([]); setActiveId(null); setDetail(null); } },
        ] },
        { key: 'view', label: '视图', items: [
          { label: `${browserOpen ? '隐藏' : '显示'} Browser 面板`, icon: 'browser', onClick: () => setBrowserOpen(!browserOpen) },
          { label: `${layersOpen ? '隐藏' : '显示'} Layers 面板`, icon: 'layers', onClick: () => setLayersOpen(!layersOpen) },
          { label: `${dockOpen ? '隐藏' : '显示'} 底部面板`, icon: 'table', onClick: () => setDockOpen(!dockOpen) },
        ] },
        { key: 'layer', label: '图层', items: [
          { label: '缩放至图层', icon: 'zoomLayer', onClick: () => activeId && zoomToLayer(activeId) },
          { label: '过滤…', icon: 'filter', onClick: () => notify('在 Layers 面板选中图层后点「过滤」') },
          { label: '自动修复', icon: 'shield', onClick: () => detail && runFix([...new Set((detail.issues || []).filter((i) => i.fixable).map((i) => i.id))]) },
        ] },
        { key: 'help', label: '帮助', items: [
          { label: '关于 GeoCatalog', icon: 'info', onClick: () => notify('GeoCatalog · 地理数据目录（QGIS 风格面板）') },
        ] },
      ];

      useEffect(() => {
        const close = () => setMenu(null);
        window.addEventListener('click', close);
        return () => window.removeEventListener('click', close);
      }, []);

      const menuBar = h(
        'div',
        {
          style: {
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
          },
        },
        MENUS.map((m) =>
          h(
            'div',
            { key: m.key, style: { position: 'relative' } },
            h(
              'button',
              {
                type: 'button',
                onClick: (e) => {
                  e.stopPropagation();
                  setMenu(menu === m.key ? null : m.key);
                },
                style: {
                  border: 0,
                  background: menu === m.key ? 'color-mix(in srgb, ' + T.accent + ' 16%, transparent)' : 'transparent',
                  color: T.t1,
                  fontSize: 12,
                  padding: '0 9px',
                  height: 24,
                  borderRadius: 3,
                  cursor: 'pointer',
                },
              },
              m.label,
            ),
            menu === m.key
              ? h(
                  'div',
                  {
                    onClick: (e) => e.stopPropagation(),
                    style: {
                      position: 'absolute',
                      top: 26,
                      left: 0,
                      minWidth: 190,
                      background: T.bg1,
                      border: `1px solid ${T.bar}`,
                      borderRadius: 4,
                      boxShadow: '0 6px 20px rgba(0,0,0,0.18)',
                      padding: 3,
                      zIndex: 30,
                    },
                  },
                  m.items.map((item) =>
                    h(
                      'button',
                      {
                        key: item.label,
                        type: 'button',
                        onClick: () => {
                          setMenu(null);
                          item.onClick();
                        },
                        style: {
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          width: '100%',
                          border: 0,
                          background: 'transparent',
                          color: T.t1,
                          fontSize: 12,
                          padding: '5px 8px',
                          borderRadius: 3,
                          cursor: 'pointer',
                          textAlign: 'left',
                        },
                      },
                      h(Icon, { name: item.icon, size: 13 }),
                      item.label,
                    ),
                  ),
                )
              : null,
          ),
        ),
        h('span', { style: { flex: 1 } }),
        h('span', { style: { fontSize: 10.5, color: T.t3, paddingRight: 6 } }, loading ? '载入中…' : ''),
      );

      const toolbar = h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            height: 30,
            padding: '0 6px',
            background: T.bg1,
            borderBottom: `1px solid ${T.bar}`,
            flex: '0 0 auto',
            overflow: 'hidden',
          },
        },
        h(ToolButton, {
          icon: 'addLayer',
          label: '添加图层',
          onClick: () => setBrowserOpen(true),
          title: '在 Browser 面板双击文件添加',
        }),
        h('span', { style: { width: 1, height: 18, background: T.bar, margin: '0 4px' } }),
        h(ToolButton, { icon: 'zoomLayer', label: '缩放至图层', onClick: () => activeId && zoomToLayer(activeId), disabled: !activeId }),
        h(ToolButton, { icon: 'zoomFull', label: '全图', onClick: () => {
          const map = window.__geocatMap;
          if (map) map.setView([34.5, 108], 4);
        } }),
        h('span', { style: { width: 1, height: 18, background: T.bar, margin: '0 4px' } }),
        h(ToolButton, { icon: 'filter', label: '过滤', onClick: () => notify('在 Layers 面板选中图层后点「过滤」'), disabled: !activeId }),
        h(ToolButton, { icon: 'shield', label: '治理', onClick: () => { setDockOpen(true); setTab('gov'); }, disabled: !activeId }),
        h('span', { style: { flex: 1 } }),
        h('span', { style: { fontSize: 10.5, color: T.t3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 260 } }, message),
      );

      const statusBar = h(
        'div',
        {
          style: {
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
          },
        },
        h('span', { style: { minWidth: 150, fontFamily: 'ui-monospace, monospace' } },
          coord ? `${coord[0].toFixed(5)}, ${coord[1].toFixed(5)}` : '—'),
        h('span', { style: { width: 1, height: 12, background: T.bar } }),
        h('span', { style: { minWidth: 72 } }, `比例尺 ${fmtScale(scale)}`),
        h('span', { style: { width: 1, height: 12, background: T.bar } }),
        h('span', null, `EPSG:4326`),
        h('span', { style: { width: 1, height: 12, background: T.bar } }),
        h('span', null, `${layers.length} 图层`),
        h('span', { style: { flex: 1 } }),
        h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 320 } }, message || '就绪'),
      );

      const leftDock = h(
        'div',
        {
          style: {
            width: leftW,
            flex: `0 0 ${leftW}px`,
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            background: T.bg1,
            borderRight: `1px solid ${T.bar}`,
          },
        },
        browserOpen
          ? h('div', { style: { display: 'flex', flexDirection: 'column', flex: layersOpen ? '1 1 55%' : '1 1 100%', minHeight: 0 } },
              h(BrowserPanel, { onAddLayer: addLayers, onMessage: notify }))
          : null,
        browserOpen && layersOpen
          ? h('div', { style: { height: 4, cursor: 'row-resize', background: 'transparent', flex: '0 0 4px' } })
          : null,
        layersOpen
          ? h(LayersPanel, {
              layers,
              activeId,
              onSelect: setActiveId,
              onToggle: toggleVisible,
              onMove: moveLayer,
              onRemove: removeLayer,
              onZoom: zoomToLayer,
              onFilter: applyFilter,
              onMessage: notify,
            })
          : null,
      );

      const dock = dockOpen
        ? h(
            'div',
            {
              style: {
                height: dockH,
                flex: `0 0 ${dockH}px`,
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
                borderTop: `1px solid ${T.bar}`,
                background: T.bg1,
              },
            },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', height: 24, background: T.bg2, borderBottom: `1px solid ${T.bar}`, flex: '0 0 auto' } },
              [['table', '属性表', 'table'], ['meta', '元数据', 'meta'], ['gov', '治理', 'shield']].map(([key, label, icon]) =>
                h(
                  'button',
                  {
                    key,
                    type: 'button',
                    onClick: () => setTab(key),
                    style: {
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      height: 24,
                      padding: '0 10px',
                      border: 0,
                      borderBottom: `2px solid ${tab === key ? T.accent : 'transparent'}`,
                      background: tab === key ? T.bg1 : 'transparent',
                      color: tab === key ? T.accent : T.t2,
                      fontSize: 11.5,
                      fontWeight: tab === key ? 600 : 400,
                      cursor: 'pointer',
                    },
                  },
                  h(Icon, { name: icon, size: 12 }),
                  label,
                ),
              ),
              h('span', { style: { flex: 1 } }),
              h('button', {
                type: 'button',
                onClick: () => setDockOpen(false),
                title: '收起',
                style: { border: 0, background: 'transparent', color: T.t3, cursor: 'pointer', fontSize: 11, padding: '0 8px' },
              }, '▾'),
            ),
            h(
              'div',
              { style: { position: 'relative', flex: 1, minHeight: 0 } },
              tab === 'table' ? h(AttributeDock, { detail, geojson: detail && detail.geojson }) : null,
              tab === 'meta' ? h(MetadataDock, { detail, onSave: saveMeta }) : null,
              tab === 'gov'
                ? h(GovernanceDock, {
                    detail,
                    onFix: runFix,
                    onReport: () => exportAs('report'),
                    onExport: exportAs,
                    onFocus: () => {},
                  })
                : null,
            ),
          )
        : h(
            'div',
            {
              style: {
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
              },
              onClick: () => setDockOpen(true),
            },
            '▴ 展开属性表 / 元数据 / 治理',
          );

      return h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            height: '100%',
            minHeight: 0,
            background: T.bg0,
            color: T.t1,
            fontSize: 12.5,
            overflow: 'hidden',
          },
        },
        menuBar,
        toolbar,
        h(
          'div',
          { style: { flex: 1, display: 'flex', minHeight: 0 } },
          leftDock,
          h('div', { onPointerDown: startDrag('left'), style: { width: 4, flex: '0 0 4px', cursor: 'col-resize', background: 'transparent' } }),
          h(
            'div',
            { style: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 } },
            h(
              'div',
              { style: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 } },
              h(MapCanvas, {
                layers,
                activeId,
                onCoord: (x, y) => setCoord(x === null ? null : [x, y]),
                onScale: setScale,
                onMessage: notify,
              }),
            ),
            dockOpen ? h('div', { onPointerDown: startDrag('dock'), style: { height: 4, flex: '0 0 4px', cursor: 'row-resize', background: 'transparent' } }) : null,
            dock,
          ),
        ),
        statusBar,
      );
    }

    /* ============================ 注册 ============================ */

    return {
      inject: ['slots'],
      apply(ctx) {
        const offs = [];
        offs.push(
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: () => '地理目录' },
            () => h(CatalogIcon, { size: 18 }),
          ),
        );
        offs.push(ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(GeoCatalogPanel)));
        ctx.effect(() => () => {
          for (const off of offs) {
            try {
              if (typeof off === 'function') off();
            } catch {
              /* ignore */
            }
          }
        });
      },
    };
  },
});