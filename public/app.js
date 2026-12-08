/* ==========================================================================
   GéoCatalog — ArcCatalog 式地理数据目录 · 前端
   ========================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  catalog: null,
  datasets: [],
  byId: new Map(),
  folderId: null,
  currentId: null,
  current: null,
  geojson: null,
  checked: new Set(),
  sort: { key: 'name', dir: 1 },
  search: '',
  tab: 'map',
  map: null,
  mapLayer: null,
  highlightLayer: null,
  fitOnLoad: true,
  attrPage: 0,
  attrFilter: '',
  basemap: 'osm',
  lastFix: null,
  where: '',
};

const GEOM_COLOR = {
  Point: '#1f6fb2',
  MultiPoint: '#1f6fb2',
  LineString: '#0e8c7f',
  MultiLineString: '#0e8c7f',
  Polygon: '#c68b2e',
  MultiPolygon: '#c68b2e',
  None: '#95a5b4',
};

const GEOM_LABEL = {
  Point: '点',
  MultiPoint: '多点',
  LineString: '线',
  MultiLineString: '多线',
  Polygon: '面',
  MultiPolygon: '多面',
  GeometryCollection: '集合',
  None: '无几何',
};

const SEV_LABEL = { blocker: '阻断', high: '高', medium: '中', low: '低', info: '提示' };
const CAT_LABEL = { geometry: '几何', attribute: '属性', metadata: '元数据' };

/* ------------------------------- 工具 ------------------------------- */

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtBytes(n) {
  if (!Number.isFinite(n)) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function fmtTime(ms) {
  if (!ms) return '-';
  const d = new Date(ms);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function scoreClass(g) {
  return `g-${g || 'E'}`;
}

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .25s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 260);
  }, type === 'err' ? 5200 : 3000);
}

function setStatus(msg) {
  $('#st-msg').textContent = msg || '';
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/* ------------------------------- 启动 ------------------------------- */

async function boot() {
  bindToolbar();
  bindTabs();
  bindSplitters();
  await loadCatalog();
}

async function loadCatalog(keepSelection = true) {
  setStatus('正在扫描目录…');
  const t0 = performance.now();
  try {
    const data = await api('/api/catalog');
    // 合并 PostGIS 图层
    const conns = data.connections || [];
    if (conns.length) {
      const pgRows = [];
      for (const c of conns) {
        try {
          const res = await api('/api/postgis/layers', { method: 'POST', body: { connectionId: c.id } });
          for (const l of res.layers || []) {
            pgRows.push({
              id: l.id,
              name: `${l.schema}.${l.name}`,
              kind: 'postgis',
              ext: '',
              size: 0,
              mtime: 0,
              meta: {},
              featureCount: l.featureCount,
              geometryTypes: { [l.geometryType || 'GEOMETRY']: l.featureCount },
              fieldCount: 0,
              score: 0,
              grade: 'A',
              blockerCount: 0,
              highCount: 0,
              issueCount: 0,
              crs: l.srid ? `EPSG:${l.srid}` : '未知',
              completeness: { ratio: 0 },
              lazy: true,
            });
          }
        } catch (err) {
          pgRows.push({ id: `pg:${c.id}::?`, name: `${c.label || c.id}（连接失败）`, kind: 'postgis', error: err.message });
        }
      }
      data.datasets = [...(data.datasets || []), ...pgRows];
    }
    state.catalog = data;
    state.datasets = data.datasets || [];
    state.byId = new Map(state.datasets.map((d) => [d.id, d]));
    renderTree();
    renderContents();
    updateStatus();
    setStatus(`扫描完成 · ${state.datasets.length} 个数据集 · ${Math.round(performance.now() - t0)} ms`);
    if (!keepSelection || !state.currentId) {
      const first = state.datasets.find((d) => !d.error && !/\/_(governed|reports)\//.test(`/${d.id}`));
      if (first && !state.currentId) selectDataset(first.id);
    } else if (state.currentId) {
      refreshCurrentHeader();
    }
  } catch (err) {
    toast(`目录加载失败：${err.message}`, 'err');
    setStatus('目录加载失败');
  }
}

/* ------------------------------- 目录树 ------------------------------- */

function renderTree() {
  const root = state.catalog?.root || buildTreeFromDatasets(state.datasets);
  const el = $('#tree');
  if (!root) return;
  el.innerHTML = '';
  const frag = document.createDocumentFragment();
  buildTreeNodes(root, frag, 0);
  el.appendChild(frag);
  $('#tree-count').textContent = `${state.datasets.length} 项`;
}

/** 由扁平数据集列表构造目录树（无 Host 侧 tree 时使用） */
function buildTreeFromDatasets(datasets) {
  const root = { id: '', name: 'data', type: 'folder', icon: 'root', children: [] };
  const folders = new Map();
  const ensure = (parts) => {
    let node = root;
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      if (!folders.has(acc)) {
        const child = { id: acc, name: part, type: 'folder', icon: part === '_governed' ? 'gov' : part === '_reports' ? 'report' : 'folder', children: [] };
        folders.set(acc, child);
        node.children.push(child);
      }
      node = folders.get(acc);
    }
    return node;
  };
  for (const d of datasets) {
    const rel = String(d.id).replace(/^data\//, '');
    const parts = rel.split('/');
    const base = parts.pop();
    const parent = ensure(parts);
    parent.children.push({
      id: d.id,
      name: base,
      type: d.kind === 'file' && d.ext === '.md' ? 'doc' : 'dataset',
      depth: parts.length + 1,
    });
  }
  return root;
}

function buildTreeNodes(node, parent, depth) {
  if (node.type === 'folder') {
    const row = document.createElement('div');
    row.className = 'tree-node folder' + (state.folderId === node.id ? ' selected' : '');
    row.dataset.id = node.id || '';
    row.style.paddingLeft = `${depth * 13 + 4}px`;
    const kids = node.children || [];
    const hasKids = kids.length > 0;
    row.innerHTML = `
      <span class="twisty ${hasKids ? '' : 'leaf'}"></span>
      <svg class="ico" style="color:${node.icon === 'gov' ? '#5aa469' : node.icon === 'report' ? '#7c8794' : '#d9a942'}"><use href="#i-${node.icon === 'root' ? 'root' : node.icon || 'folder'}"/></svg>
      <span class="label">${esc(node.name)}</span>
      <span class="cnt">${countDatasets(node) || ''}</span>`;
    parent.appendChild(row);

    const kidsEl = document.createElement('div');
    kidsEl.className = 'tree-children' + (depth < 2 || node.icon === 'root' ? ' open' : '');
    if (depth < 2 || node.icon === 'root') row.classList.add('open');
    parent.appendChild(kidsEl);
    kids.forEach((c) => buildTreeNodes(c, kidsEl, depth + 1));

    row.addEventListener('click', () => {
      row.classList.toggle('open');
      kidsEl.classList.toggle('open');
      state.folderId = node.id;
      $$('.tree-node', $('#tree')).forEach((n) => n.classList.remove('selected'));
      row.classList.add('selected');
      $('#contents-title').textContent = `内容列表 · ${node.name}`;
      renderContents();
    });
    return;
  }

  // 数据集 / 文档
  const row = document.createElement('div');
  row.className = 'tree-node leaf' + (state.currentId === node.id ? ' selected' : '');
  row.dataset.id = node.id;
  row.style.paddingLeft = `${depth * 13 + 4}px`;
  const icon = iconForDataset(node);
  const ds = state.byId.get(node.id);
  const dot = ds
    ? `<span class="badge-dot" style="background:${ds.grade === 'A' ? '#2c8a58' : ds.grade === 'B' ? '#6aa83f' : ds.grade === 'C' ? '#d5a021' : '#bf3b2f'}" title="质量 ${ds.score}"></span>`
    : '';
  row.innerHTML = `
    <span class="twisty leaf"></span>
    <svg class="ico" style="color:${icon.color}"><use href="#i-${icon.name}"/></svg>
    <span class="label" title="${esc(node.id)}">${esc(ds?.name || node.name)}</span>
    ${dot}
    <span class="cnt">${ds ? ds.featureCount : ''}</span>`;
  parent.appendChild(row);
  row.addEventListener('click', (e) => {
    e.stopPropagation();
    if (node.type === 'doc') {
      openDoc(node.id);
      return;
    }
    state.folderId = null;
    $('#contents-title').textContent = '内容列表';
    selectDataset(node.id);
  });
}

function iconForDataset(node) {
  const ds = state.byId.get(node.id);
  const types = ds ? Object.keys(ds.geometryTypes || {}) : [];
  if (node.type === 'doc') return { name: 'report', color: '#7c8794' };
  if (types.includes('Polygon') || types.includes('MultiPolygon')) return { name: 'poly', color: '#c68b2e' };
  if (types.includes('LineString') || types.includes('MultiLineString')) return { name: 'line', color: '#0e8c7f' };
  return { name: 'point', color: '#1f6fb2' };
}

function countDatasets(node) {
  if (node.type === 'dataset') return 1;
  return (node.children || []).reduce((a, c) => a + countDatasets(c), 0);
}

function syncTreeSelection() {
  $$('.tree-node').forEach((n) => {
    n.classList.toggle('selected', n.dataset.id === state.currentId);
  });
}

/* ------------------------------- 内容列表 ------------------------------- */

function visibleDatasets() {
  let list = state.datasets;
  if (state.folderId) {
    const prefix = `${state.folderId}/`;
    list = list.filter((d) => d.id.startsWith(prefix) || d.id === state.folderId);
  }
  const q = state.search.trim().toLowerCase();
  if (q) {
    list = list.filter((d) => {
      const hay = [d.id, d.meta?.title, d.meta?.owner, d.meta?.source, ...(Array.isArray(d.meta?.tags) ? d.meta.tags : String(d.meta?.tags || '').split(/[,，]/))]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }
  const { key, dir } = state.sort;
  const val = (d) => {
    if (key === 'type') return Object.keys(d.geometryTypes || {})[0] || '';
    if (key === 'crs') return d.crs || '';
    return d[key] ?? '';
  };
  return [...list].sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
    return String(va).localeCompare(String(vb), 'zh-Hans-CN') * dir;
  });
}

function renderContents() {
  const rows = visibleDatasets();
  const body = $('#contents-body');
  body.innerHTML = '';
  $('#contents-empty').classList.toggle('hidden', rows.length > 0);
  $('#contents-sub').textContent = `${rows.length} 项`;
  renderSummary(rows);

  for (const d of rows) {
    const tr = document.createElement('tr');
    tr.dataset.id = d.id;
    if (d.id === state.currentId) tr.classList.add('selected');
    if (d.error) {
      tr.innerHTML = `<td class="col-check"></td><td class="name-cell">${esc(d.name)}</td><td colspan="8" class="muted">解析失败：${esc(d.error)}</td>`;
      body.appendChild(tr);
      continue;
    }
    const icon = iconForDataset({ id: d.id, type: d.ext === '.md' ? 'doc' : 'dataset' });
    const types = Object.keys(d.geometryTypes || {});
    const typeLabel = d.ext === '.md' ? '文档' : types.map((t) => GEOM_LABEL[t] || t).join('+') || '—';
    const blocker = d.blockerCount
      ? `<span class="pill bad">${d.blockerCount}</span>`
      : d.highCount
        ? `<span class="pill warn">${d.highCount}</span>`
        : `<span class="muted">—</span>`;
    tr.innerHTML = `
      <td class="col-check"><input type="checkbox" data-check="${esc(d.id)}" ${state.checked.has(d.id) ? 'checked' : ''} /></td>
      <td class="name-cell" title="${esc(d.id)}">
        <svg style="color:${icon.color}"><use href="#i-${icon.name}"/></svg>
        <span>${esc(d.meta?.title || d.name)}</span>
        ${d.kind && d.kind !== 'file' ? `<span class="pill neutral" title="数据源类型">${d.kind.toUpperCase()}</span>` : ''}
        ${d.completeness && d.completeness.ratio < 1 ? '<span class="pill neutral" title="元数据必填项未完成">元数据</span>' : ''}
      </td>
      <td>${typeLabel}</td>
      <td class="num">${d.featureCount ?? '-'}</td>
      <td class="num">${d.fieldCount ?? '-'}</td>
      <td>${esc(d.crs || '-')}</td>
      <td class="num">
        <span class="score ${scoreClass(d.grade)}">
          <span class="bar bar-${d.grade}"><i style="width:${d.score}%"></i></span>
          <b>${d.score}</b>
        </span>
      </td>
      <td class="num">${blocker}</td>
      <td class="num">${fmtBytes(d.size)}</td>
      <td>${fmtTime(d.mtime)}</td>`;
    body.appendChild(tr);

    tr.addEventListener('click', (e) => {
      if (e.target.matches('input[type=checkbox]')) return;
      if (e.ctrlKey || e.metaKey) {
        const cbx = $('input[type=checkbox]', tr);
        if (cbx) {
          cbx.checked = !cbx.checked;
          if (cbx.checked) state.checked.add(d.id);
          else state.checked.delete(d.id);
          updateStatus();
        }
        return;
      }
      if (d.ext === '.md') {
        openDoc(d.id);
        return;
      }
      selectDataset(d.id);
    });
    const cb = $('input[type=checkbox]', tr);
    cb?.addEventListener('change', () => {
      if (cb.checked) state.checked.add(d.id);
      else state.checked.delete(d.id);
      updateStatus();
      $('#check-all').checked = rows.every((r) => state.checked.has(r.id));
    });
  }
  $('#check-all').checked = rows.length > 0 && rows.every((r) => state.checked.has(r.id));
  updateStatus();
}

/* ------------------------------- 目录总览 ------------------------------- */

function renderSummary(rows) {
  const box = $('#cat-summary');
  const list = rows.filter((d) => !d.error && d.ext !== '.md');
  if (!list.length) {
    box.innerHTML = '';
    return;
  }
  const grades = { A: 0, B: 0, C: 0, D: 0, E: 0 };
  let totalFeat = 0;
  let blocker = 0;
  let high = 0;
  let issues = 0;
  let sum = 0;
  let bytes = 0;
  const ruleHits = new Map();
  for (const d of list) {
    grades[d.grade] = (grades[d.grade] || 0) + 1;
    totalFeat += d.featureCount || 0;
    blocker += d.blockerCount || 0;
    high += d.highCount || 0;
    issues += d.issueCount || 0;
    sum += d.score || 0;
    bytes += d.size || 0;
  }
  const avg = Math.round(sum / list.length);
  const pct = (n) => Math.round((n / list.length) * 100);
  box.innerHTML = `
    <span class="sum-item">数据集 <b>${list.length}</b></span>
    <span class="sep-v"></span>
    <span class="sum-item">要素 <b>${totalFeat.toLocaleString()}</b></span>
    <span class="sum-item">体积 <b>${fmtBytes(bytes)}</b></span>
    <span class="sep-v"></span>
    <span class="sum-item">平均质量 <b class="${scoreClass(avg >= 90 ? 'A' : avg >= 78 ? 'B' : avg >= 62 ? 'C' : avg >= 45 ? 'D' : 'E')}">${avg}</b></span>
    <span class="mini"><i style="width:${avg}%"></i></span>
    <span class="sep-v"></span>
    ${['A', 'B', 'C', 'D', 'E']
      .map((g) => `<span class="grade-block" title="${pct(grades[g])}% 的数据集为 ${g} 级"><b class="g-${g}">${g}</b><span>${grades[g] || 0}</span></span>`)
      .join('')}
    <span class="sep-v"></span>
    <span class="sum-item">问题 <b>${issues}</b></span>
    <span class="sum-item">${blocker ? `<span class="pill bad">阻断 ${blocker}</span>` : ''} ${high ? `<span class="pill warn">高 ${high}</span>` : ''}</span>`;
}



/* ------------------------------- 数据集加载 ------------------------------- */

async function selectDataset(id, opts = {}) {
  if (!id) return;
  state.currentId = id;
  state.fitOnLoad = opts.fit !== false;
  state.attrPage = 0;
  state.attrFilter = '';
  syncTreeSelection();
  $$('#contents-body tr').forEach((tr) => tr.classList.toggle('selected', tr.dataset.id === id));
  $('#detail-hint').textContent = '加载中…';
  try {
    const qs = new URLSearchParams({ geom: '1', limit: '50000' });
    if (state.where && state.where.trim()) qs.set('where', state.where.trim());
    const data = await api(`/api/dataset/${encodeURIComponent(id)}?${qs}`);
    state.current = data;
    state.geojson = data.geojson;
    renderDetail();
    const f = data.filter;
    $('#detail-hint').textContent = f
      ? `${f.matched}/${f.total} 要素（已筛选）· ${data.dataset.fieldCount} 字段`
      : `${data.dataset.featureCount} 要素 · ${data.dataset.fieldCount} 字段`;
    renderFilterBar();
  } catch (err) {
    toast(`加载失败：${err.message}`, 'err');
    $('#detail-hint').textContent = '加载失败';
  }
}

/** QGIS 式子集表达式输入条 */
function renderFilterBar() {
  const host = $('#detail-hint');
  if (!host) return;
  let bar = $('#filter-bar');
  if (!bar) {
    bar = document.createElement('span');
    bar.id = 'filter-bar';
    bar.style.cssText = 'display:inline-flex;align-items:center;gap:6px;margin-left:8px';
    bar.innerHTML = `
      <input id="where-input" placeholder='"字段" > 100 AND "类型" = \'区\'' title="QGIS 风格子集表达式，回车应用"
        style="width:230px;height:22px;padding:0 6px;font-size:11px;font-family:ui-monospace,monospace;border:1px solid var(--line);border-radius:3px;background:#fff;outline:none" />
      <button class="btn sm" id="where-apply">筛选</button>
      <button class="btn sm ghost" id="where-clear">清除</button>`;
    host.parentElement.appendChild(bar);
    const input = $('#where-input');
    input.value = state.where || '';
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        state.where = input.value;
        selectDataset(state.currentId, { fit: false });
      }
    });
    $('#where-apply').onclick = () => {
      state.where = input.value;
      selectDataset(state.currentId, { fit: false });
    };
    $('#where-clear').onclick = () => {
      state.where = '';
      input.value = '';
      selectDataset(state.currentId, { fit: false });
    };
  }
}

function refreshCurrentHeader() {
  const d = state.byId.get(state.currentId);
  if (d) $('#detail-hint').textContent = `${d.featureCount} 要素 · ${d.fieldCount} 字段`;
}

function renderDetail() {
  renderInspector();
  renderMapTab();
  renderAttrTab();
  renderMetaTab();
  renderGovTab();
  const issues = state.current.issues || [];
  const badge = $('#tab-gov-badge');
  badge.textContent = issues.filter((i) => i.severity === 'blocker' || i.severity === 'high').length;
  badge.classList.toggle('hidden', !issues.length);
}

/* ------------------------------- 地图 ------------------------------- */

function ensureMap() {
  if (state.map) return state.map;
  const map = L.map('map', { zoomControl: true, attributionControl: true, preferCanvas: true, worldCopyJump: true }).setView([34.5, 108], 4);
  state.map = map;
  state.tileLayers = {
    osm: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
      className: 'basemap',
    }),
    carto: L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 20,
      attribution: '© OpenStreetMap © CARTO',
    }),
    dark: L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 20,
      attribution: '© OpenStreetMap © CARTO',
    }),
  };
  state.tileErrors = 0;
  for (const layer of Object.values(state.tileLayers)) {
    layer.on('tileerror', () => {
      state.tileErrors++;
      if (state.tileErrors === 4) {
        toast('底图瓦片加载失败（可能离线），已切换到无底图模式', '');
        setBasemap('none');
      }
    });
  }
  setBasemap(state.basemap);
  return map;
}

function setBasemap(key) {
  state.basemap = key;
  if (!state.map) return;
  for (const [k, layer] of Object.entries(state.tileLayers || {})) {
    if (state.map.hasLayer(layer)) state.map.removeLayer(layer);
    if (k === key) layer.addTo(state.map);
  }
  const sel = $('#basemap-select');
  if (sel) sel.value = key;
}

function styleFor(feature) {
  const t = feature.geometry?.type || 'None';
  const color = GEOM_COLOR[t] || GEOM_COLOR.None;
  return {
    color,
    weight: 2,
    opacity: 0.9,
    fillColor: color,
    fillOpacity: t.includes('Polygon') ? 0.22 : 0.85,
    radius: 5,
  };
}

function popupHtml(feature, index) {
  const props = feature.properties || {};
  const titleKey = ['name', 'title', '名称', 'NAME', 'Name'].find((k) => props[k] !== undefined);
  const title = titleKey ? props[titleKey] : `要素 #${index + 1}`;
  const rows = Object.entries(props)
    .slice(0, 14)
    .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : v)}</dd>`)
    .join('');
  return `<div class="popup-title">${esc(title)}</div><dl class="popup-grid">${rows}</dl>`;
}

function renderMapTab() {
  const map = ensureMap();
  const fc = state.geojson;
  if (state.mapLayer) {
    map.removeLayer(state.mapLayer);
    state.mapLayer = null;
  }
  if (!fc || !fc.features?.length) {
    $('#map-overlay').innerHTML = '<div class="map-chip">该数据集没有可绘制的几何</div>';
    return;
  }
  const layer = L.geoJSON(fc, {
    style: styleFor,
    pointToLayer: (f, latlng) => L.circleMarker(latlng, styleFor(f)),
    onEachFeature: (f, lyr) => {
      lyr.bindPopup(() => popupHtml(f, fc.features.indexOf(f)), { maxWidth: 340 });
      lyr.on('mouseover', () => {
        if (lyr.setStyle && f.geometry?.type?.includes('Polygon')) lyr.setStyle({ fillOpacity: 0.38 });
      });
      lyr.on('mouseout', () => {
        if (lyr.setStyle && f.geometry?.type?.includes('Polygon')) lyr.setStyle({ fillOpacity: 0.22 });
      });
    },
  }).addTo(map);
  state.mapLayer = layer;
  if (state.fitOnLoad) {
    try {
      map.fitBounds(layer.getBounds(), { padding: [24, 24], maxZoom: 13 });
    } catch {
      /* ignore */
    }
  }
  const types = state.current?.dataset?.geometryTypes || {};
  $('#map-overlay').innerHTML = `
    <div class="map-chip">
      ${Object.entries(types)
        .map(([t, n]) => `<span style="display:inline-flex;align-items:center;gap:4px"><i style="width:8px;height:8px;border-radius:2px;background:${GEOM_COLOR[t] || '#999'};display:inline-block"></i>${GEOM_LABEL[t] || t} ${n}</span>`)
        .join('')}
    </div>
    <div class="map-chip">
      底图
      <select id="basemap-select">
        <option value="osm">OSM 标准</option>
        <option value="carto">CARTO 浅色</option>
        <option value="dark">CARTO 深色</option>
        <option value="none">无底图</option>
      </select>
    </div>`;
  $('#basemap-select').value = state.basemap;
  $('#basemap-select').addEventListener('change', (e) => setBasemap(e.target.value));
  setTimeout(() => map.invalidateSize(), 30);
}

function focusFeature(index) {
  const fc = state.geojson;
  const f = fc?.features?.[index];
  if (!f) return;
  switchTab('map');
  const map = ensureMap();
  if (state.highlightLayer) {
    map.removeLayer(state.highlightLayer);
    state.highlightLayer = null;
  }
  const hl = L.geoJSON(f, {
    style: { color: '#e33d2d', weight: 3, fillColor: '#e33d2d', fillOpacity: 0.32 },
    pointToLayer: (feat, latlng) => L.circleMarker(latlng, { radius: 9, color: '#e33d2d', weight: 3, fillColor: '#e33d2d', fillOpacity: 0.4 }),
  }).addTo(map);
  state.highlightLayer = hl;
  try {
    const b = hl.getBounds();
    if (b.isValid()) map.fitBounds(b.pad(0.4), { maxZoom: 14 });
  } catch {
    /* ignore */
  }
  hl.eachLayer((l) => l.openPopup && l.openPopup());
}

/* ------------------------------- 属性表 ------------------------------- */

function renderAttrTab() {
  const wrap = $('#attr-table-wrap');
  const fc = state.geojson;
  if (!fc || !fc.features?.length) {
    wrap.innerHTML = '<div class="empty">暂无属性数据</div>';
    return;
  }
  const fields = (state.current.dataset.profiles || []).map((p) => p.name);
  if (!fields.length) {
    wrap.innerHTML = '<div class="empty">该数据集没有属性字段</div>';
    return;
  }
  const badSet = new Set();
  for (const it of state.current.issues || []) {
    for (const s of it.samples || []) if (typeof s.index === 'number') badSet.add(s.index);
  }
  const q = state.attrFilter.trim().toLowerCase();
  const all = fc.features.map((f, i) => ({ f, i }));
  const rows = q
    ? all.filter(({ f }) => Object.values(f.properties || {}).some((v) => String(v ?? '').toLowerCase().includes(q)))
    : all;
  const pageSize = 100;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  state.attrPage = Math.min(state.attrPage, pages - 1);
  const start = state.attrPage * pageSize;
  const shown = rows.slice(start, start + pageSize);
  const profMap = new Map((state.current.dataset.profiles || []).map((p) => [p.name, p]));

  const head = fields
    .map((f) => {
      const p = profMap.get(f);
      const t = p ? (p.kind === 'number' ? '数值' : p.kind === 'numeric-text' ? '数值文本' : p.kind === 'boolean' ? '布尔' : p.kind === 'null' ? '空' : '文本') : '';
      return `<th>${esc(f)}<span class="ftype">${t}</span></th>`;
    })
    .join('');

  const bodyRows = shown
    .map(({ f, i }) => {
      const cells = fields
        .map((name) => {
          const v = f.properties?.[name];
          const p = profMap.get(name);
          const isnull = v === null || v === undefined || v === '';
          const cls = isnull ? 'null' : p?.kind === 'number' ? 'num' : '';
          return `<td class="${cls}">${isnull ? '∅' : esc(typeof v === 'object' ? JSON.stringify(v) : v)}</td>`;
        })
        .join('');
      return `<tr class="${badSet.has(i) ? 'rowbad' : ''}" data-index="${i}" title="第 ${i + 1} 条要素${badSet.has(i) ? ' · 命中问题' : ''}"><td class="num">${i + 1}</td>${cells}</tr>`;
    })
    .join('');

  wrap.innerHTML = `
    <div class="attr-bar">
      <input id="attr-filter" placeholder="筛选属性值…" value="${esc(state.attrFilter)}" />
      <span class="muted">${rows.length} 条${badSet.size ? ` · <span style="color:#bf3b2f">${badSet.size} 条命中问题</span>` : ''}</span>
      <div class="pager">
        <button id="pg-first" ${state.attrPage === 0 ? 'disabled' : ''}>«</button>
        <button id="pg-prev" ${state.attrPage === 0 ? 'disabled' : ''}>‹</button>
        <span>${state.attrPage + 1} / ${pages}</span>
        <button id="pg-next" ${state.attrPage >= pages - 1 ? 'disabled' : ''}>›</button>
        <button id="pg-last" ${state.attrPage >= pages - 1 ? 'disabled' : ''}>»</button>
      </div>
    </div>
    <table class="attr">
      <thead><tr><th style="width:42px">#</th>${head}</tr></thead>
      <tbody>${bodyRows}</tbody>
    </table>`;

  const input = $('#attr-filter');
  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.attrFilter = input.value;
      state.attrPage = 0;
      renderAttrTab();
      const el = $('#attr-filter');
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }, 180);
  });
  $('#pg-first').onclick = () => { state.attrPage = 0; renderAttrTab(); };
  $('#pg-prev').onclick = () => { state.attrPage = Math.max(0, state.attrPage - 1); renderAttrTab(); };
  $('#pg-next').onclick = () => { state.attrPage = Math.min(pages - 1, state.attrPage + 1); renderAttrTab(); };
  $('#pg-last').onclick = () => { state.attrPage = pages - 1; renderAttrTab(); };
  $$('tr[data-index]', wrap).forEach((tr) => {
    tr.addEventListener('click', () => focusFeature(Number(tr.dataset.index)));
  });
}

/* ------------------------------- 元数据 ------------------------------- */

function renderMetaTab() {
  const pane = $('#meta-pane');
  const cur = state.current;
  if (!cur) {
    pane.innerHTML = '<div class="empty">未选择数据集</div>';
    return;
  }
  const meta = cur.meta || {};
  const schema = cur.metaInfo?.schema || [];
  const comp = cur.metaInfo?.completeness || { ratio: 0, missing: [] };
  const fieldList = cur.dataset.fields || [];

  const fieldsHtml = schema
    .map((s) => {
      const v = meta[s.key] ?? '';
      const val = Array.isArray(v) ? v.join(', ') : v;
      const cls = s.type === 'textarea' || s.key === 'abstract' || s.key === 'lineage' || s.key === 'qualityNote' ? 'field wide' : 'field';
      let input;
      if (s.type === 'textarea') input = `<textarea data-meta="${s.key}" placeholder="${esc(s.placeholder || '')}">${esc(val)}</textarea>`;
      else if (s.type === 'select')
        input = `<select data-meta="${s.key}">${['', ...(s.options || [])].map((o) => `<option value="${esc(o)}" ${o === val ? 'selected' : ''}>${esc(o || '—')}</option>`).join('')}</select>`;
      else input = `<input data-meta="${s.key}" type="${s.type === 'date' ? 'date' : 'text'}" value="${esc(val)}" placeholder="${esc(s.placeholder || '')}" />`;
      return `<div class="${cls}" data-field="${s.key}">
        <label>${esc(s.label)}${s.required ? '<span class="req">*</span>' : ''}</label>
        ${input}
        <span class="hint">${esc(s.key)}</span>
      </div>`;
    })
    .join('');

  const fieldDict = (meta.fields && typeof meta.fields === 'object' ? meta.fields : {});
  const dictRows = fieldList
    .map((f) => {
      const d = fieldDict[f] || {};
      const p = (cur.dataset.profiles || []).find((x) => x.name === f) || {};
      return `<tr data-field="${esc(f)}">
        <td><b>${esc(f)}</b><br /><span class="muted" style="font-size:10.5px">${p.kind || ''}${p.nullRatio ? ` · 缺失 ${(p.nullRatio * 100).toFixed(0)}%` : ''}</span></td>
        <td><input data-dict="${esc(f)}" data-prop="alias" value="${esc(d.alias || '')}" placeholder="中文名" style="width:100%;border:1px solid var(--line);border-radius:3px;padding:3px 5px" /></td>
        <td><input data-dict="${esc(f)}" data-prop="unit" value="${esc(d.unit || '')}" placeholder="单位" style="width:100%;border:1px solid var(--line);border-radius:3px;padding:3px 5px" /></td>
        <td><input data-dict="${esc(f)}" data-prop="desc" value="${esc(d.desc || '')}" placeholder="口径说明" style="width:100%;border:1px solid var(--line);border-radius:3px;padding:3px 5px" /></td>
      </tr>`;
    })
    .join('');

  pane.innerHTML = `
    <div class="section">
      <h3>元数据 <span class="pill ${comp.ratio === 1 ? 'ok' : 'warn'}">必填完成度 ${(comp.ratio * 100).toFixed(0)}%</span>
        ${comp.missing?.length ? `<span class="muted" style="font-weight:400;text-transform:none">缺：${comp.missing.join('、')}</span>` : ''}
      </h3>
      <div class="form-grid">${fieldsHtml}</div>
      <div class="btn-row">
        <button class="btn primary" id="meta-save">保存元数据</button>
        <button class="btn" id="meta-fill">从几何与字段自动补全</button>
        <button class="btn ghost" id="meta-reload">还原</button>
        <span class="muted" id="meta-state" style="align-self:center"></span>
      </div>
    </div>
    <div class="section">
      <h3>字段字典 <span class="muted" style="font-weight:400;text-transform:none">${fieldList.length} 个字段</span></h3>
      <table class="grid" style="border:1px solid var(--line)">
        <thead><tr><th style="width:170px">字段</th><th style="width:150px">中文名</th><th style="width:90px">单位</th><th>口径说明</th></tr></thead>
        <tbody>${dictRows || '<tr><td colspan="4" class="muted">无属性字段</td></tr>'}</tbody>
      </table>
      <div class="btn-row"><button class="btn" id="dict-save">保存字段字典</button></div>
    </div>`;

  $$('#meta-save').forEach((b) => (b.onclick = () => saveMeta(false)));
  $('#dict-save').onclick = () => saveMeta(true);
  $('#meta-reload').onclick = () => selectDataset(state.currentId, { fit: false });
  $('#meta-fill').onclick = () => {
    const auto = cur.dataset;
    const bb = auto.bbox;
    setMetaInput('title', cur.meta?.title || cur.meta?.file?.split('/').pop() || '');
    setMetaInput('crs', 'EPSG:4326');
    setMetaInput('spatialExtent', bb ? bb.map((n) => n.toFixed(4)).join(', ') : '');
    setMetaInput('updatedAt', new Date().toISOString().slice(0, 10));
    toast('已根据几何与字段填入可自动推导的元数据，确认后保存');
  };
  $$('[data-meta]', pane).forEach((el) => {
    el.addEventListener('input', () => el.closest('.field')?.classList.add('dirty'));
  });
}

function setMetaInput(key, value) {
  const el = $(`[data-meta="${key}"]`);
  if (el && !el.value) {
    el.value = value;
    el.closest('.field')?.classList.add('dirty');
  } else if (el && key !== 'updatedAt' && key !== 'spatialExtent' && key !== 'crs') {
    el.value = el.value || value;
  }
}

async function saveMeta(withDict) {
  const pane = $('#meta-pane');
  const patch = {};
  if (withDict) {
    const dict = {};
    $$('[data-dict]', pane).forEach((el) => {
      const f = el.dataset.dict;
      const prop = el.dataset.prop;
      dict[f] = dict[f] || {};
      if (el.value.trim()) dict[f][prop] = el.value.trim();
    });
    // 清理空对象
    for (const k of Object.keys(dict)) if (!Object.keys(dict[k]).length) delete dict[k];
    patch.fields = dict;
  } else {
    $$('[data-meta]', pane).forEach((el) => {
      patch[el.dataset.meta] = el.value.trim();
    });
    if (patch.tags) patch.tags = String(patch.tags).split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  }
  try {
    const res = await api(`/api/meta/${encodeURIComponent(state.currentId)}`, { method: 'PUT', body: { meta: patch } });
    $('#meta-state').textContent = '已保存';
    toast('元数据已写入 .meta.json', 'ok');
    await loadCatalog();
    selectDataset(state.currentId, { fit: false });
    if (res.completeness) setStatus(`元数据必填完成度 ${(res.completeness.ratio * 100).toFixed(0)}%`);
  } catch (err) {
    toast(`保存失败：${err.message}`, 'err');
  }
}

/* ------------------------------- 治理报告 ------------------------------- */

function renderGovTab() {
  const pane = $('#gov-pane');
  const cur = state.current;
  if (!cur) {
    pane.innerHTML = '<div class="empty">未选择数据集</div>';
    return;
  }
  const s = cur.score;
  const issues = cur.issues || [];
  const fixable = [...new Set(issues.filter((i) => i.fixable).map((i) => i.id))];
  const cat = s.byCategory || { geometry: 0, attribute: 0, metadata: 0 };
  const maxCat = Math.max(1, ...Object.values(cat));

  const issueHtml = issues.length
    ? issues
        .map(
          (it, idx) => `
      <div class="issue sev-${it.severity} ${idx === 0 ? 'open' : ''}" data-issue="${it.id}">
        <div class="issue-head">
          <span class="rid">${esc(it.id)}</span>
          <span class="iname">${esc(it.name)}</span>
          <span class="icount">× ${it.count}${it.total ? ` / ${it.total}` : ''}</span>
          <span class="pill ${it.severity === 'blocker' || it.severity === 'high' ? 'bad' : it.severity === 'medium' ? 'warn' : 'neutral'}">${SEV_LABEL[it.severity] || it.severity}</span>
          <span class="spacer"></span>
          ${it.fixable ? `<button class="btn sm" data-fixone="${esc(it.id)}" title="${esc(it.fixLabel || '自动修复')}">修复</button>` : ''}
        </div>
        <div class="issue-body">
          <div class="issue-desc">${esc(it.desc || '')}${it.hint ? ` · <span class="muted">${esc(it.hint)}</span>` : ''}</div>
          <div class="samples">
            ${(it.samples || [])
              .map(
                (sm) => `<div class="sample-row" ${typeof sm.index === 'number' ? `data-goto="${sm.index}"` : ''}>
                  <span class="fid">${esc(sm.fid ?? (sm.field ? '' : ''))}</span>
                  <span class="msg">${esc(sm.message || '')}</span>
                  ${typeof sm.index === 'number' ? '<span class="muted" style="font-size:10.5px">定位</span>' : ''}
                </div>`,
              )
              .join('') || '<span class="muted">无样例</span>'}
          </div>
        </div>
      </div>`,
        )
        .join('')
    : '<div class="empty">未发现问题，数据可直接进入下游流程。</div>';

  pane.innerHTML = `
    <div class="scorecard">
      <div class="gauge">
        <div class="val ${scoreClass(s.grade)}">${s.score}</div>
        <div class="grade">${s.grade} 级 · 惩罚 ${s.penalty}</div>
        <div class="track"><i class="bar-${s.grade}" style="width:${s.score}%"></i></div>
      </div>
      <div class="catbars">
        ${['geometry', 'attribute', 'metadata']
          .map(
            (k) => `<div class="catbar"><span>${CAT_LABEL[k]}</span><span class="track"><i style="width:${(cat[k] / maxCat) * 100}%;background:${k === 'geometry' ? '#1f6fb2' : k === 'attribute' ? '#0e8c7f' : '#8a6fbf'}"></i></span><span class="v">${cat[k]}</span></div>`,
          )
          .join('')}
        <div class="chips" style="margin-top:6px">
          <span class="chip">要素 <b>${cur.dataset.featureCount}</b></span>
          <span class="chip">字段 <b>${cur.dataset.fieldCount}</b></span>
          <span class="chip">问题 <b>${issues.length}</b></span>
          <span class="chip">可修 <b>${fixable.length}</b></span>
          <span class="chip">耗时 <b>${cur.elapsedMs}ms</b></span>
        </div>
      </div>
    </div>

    <div class="btn-row">
      <button class="btn primary" id="gov-fix-all" ${fixable.length ? '' : 'disabled'}>执行全部可修复项（${fixable.length}）</button>
      <button class="btn" id="gov-report">生成治理报告 .md</button>
      <button class="btn" id="gov-export-geo">导出 GeoJSON</button>
      <button class="btn" id="gov-export-csv">导出 CSV</button>
      <button class="btn ghost" id="gov-recheck">重新检查</button>
    </div>
    <div id="gov-log">${state.lastFix ? `<div class="log">${esc(state.lastFix)}</div>` : ''}</div>
    <div class="section" style="margin-top:14px">
      <h3>问题清单 <span class="muted" style="font-weight:400;text-transform:none">按严重度排序 · 点击展开样例，点样例行定位到地图</span></h3>
      ${issueHtml}
    </div>
    <div class="section">
      <h3>规则覆盖 <span class="muted" style="font-weight:400;text-transform:none">${(cur.rules || []).length} 条</span></h3>
      <div class="chips">
        ${(cur.rules || [])
          .map((r) => {
            const hit = issues.find((i) => i.id === r.id);
            return `<span class="chip" title="${esc(r.name)}"><b>${esc(r.id)}</b> ${esc(r.name)}${hit ? ` <span style="color:#bf3b2f">×${hit.count}</span>` : ' <span style="color:#2c8a58">✓</span>'}</span>`;
          })
          .join('')}
      </div>
    </div>`;

  $$('.issue-head', pane).forEach((h) => h.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    h.parentElement.classList.toggle('open');
  }));
  $$('[data-goto]', pane).forEach((r) => r.addEventListener('click', () => focusFeature(Number(r.dataset.goto))));
  $$('[data-fixone]', pane).forEach((b) =>
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      await runFix(state.currentId, [b.dataset.fixone]);
    }),
  );
  $('#gov-fix-all').onclick = () => runFix(state.currentId, fixable);
  $('#gov-report').onclick = () => exportAs('report');
  $('#gov-export-geo').onclick = () => exportAs('geojson');
  $('#gov-export-csv').onclick = () => exportAs('csv');
  $('#gov-recheck').onclick = () => selectDataset(state.currentId, { fit: false });
}

async function runFix(id, fixes) {
  if (!fixes?.length) return;
  const log = $('#gov-log');
  if (log) log.innerHTML = '<div class="log">正在执行修复…</div>';
  try {
    const res = await api(`/api/fix/${encodeURIComponent(id)}`, { method: 'POST', body: { fixes } });
    const lines = res.log.map((l) => `${l.ok ? '✓' : '×'} ${l.id} ${l.label || ''} → ${l.note || ''}`);
    const summary = res.outputFile
      ? `已写入：data/${res.outputFile}\n评分 ${res.scoreBefore.score}(${res.scoreBefore.grade}) → ${res.scoreAfter.score}(${res.scoreAfter.grade})`
      : `未产生变更（评分 ${res.scoreBefore.score} → ${res.scoreAfter.score}）`;
    state.lastFix = `${lines.join('\n')}\n\n${summary}`;
    if (log) log.innerHTML = `<div class="log">${esc(state.lastFix)}</div>`;
    toast(res.outputFile ? `修复完成，已输出 ${res.outputFile}` : '没有实际变更', 'ok');
    await loadCatalog();
    selectDataset(id, { fit: false });
  } catch (err) {
    state.lastFix = `修复失败：${err.message}`;
    if (log) log.innerHTML = `<div class="log">${esc(state.lastFix)}</div>`;
    toast(`修复失败：${err.message}`, 'err');
  }
}

async function exportAs(format) {
  if (!state.currentId) return;
  try {
    const res = await api(`/api/export/${encodeURIComponent(state.currentId)}`, { method: 'POST', body: { format } });
    toast(`已生成 ${res.outFile}（${fmtBytes(res.bytes)}）`, 'ok');
    const a = document.createElement('a');
    a.href = res.downloadUrl;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
    await loadCatalog();
  } catch (err) {
    toast(`导出失败：${err.message}`, 'err');
  }
}

/* ------------------------------- 详情侧栏 ------------------------------- */

function renderInspector() {
  const cur = state.current;
  const box = $('#inspector-body');
  if (!cur) {
    box.innerHTML = '<div class="empty small">未选中数据集</div>';
    return;
  }
  const meta = cur.meta || {};
  const ds = cur.dataset;
  const comp = cur.metaInfo?.completeness || { ratio: 0 };
  const s = cur.score;
  const types = ds.geometryTypes || {};
  const bbox = ds.bbox;
  const issuesTop = (cur.issues || []).slice(0, 6);

  box.innerHTML = `
    <div class="ins-title">${esc(meta.title || cur.id.split('/').pop())}</div>
    <div class="ins-sub mono">${esc(cur.id)}</div>

    <div class="ins-block">
      <h4>质量</h4>
      <div class="stat-row"><span>评分</span><span class="${scoreClass(s.grade)}"><b>${s.score}</b> / 100 · ${s.grade}</span></div>
      <div class="meter"><i class="${'bar-' + s.grade}" style="width:${s.score}%"></i></div>
      <div class="stat-row"><span>几何惩罚</span><span>${s.byCategory.geometry}</span></div>
      <div class="stat-row"><span>属性惩罚</span><span>${s.byCategory.attribute}</span></div>
      <div class="stat-row"><span>元数据惩罚</span><span>${s.byCategory.metadata}</span></div>
    </div>

    <div class="ins-block">
      <h4>内容</h4>
      <div class="stat-row"><span>要素</span><span>${ds.featureCount}</span></div>
      <div class="stat-row"><span>字段</span><span>${ds.fieldCount}</span></div>
      <div class="stat-row"><span>几何</span><span>${Object.entries(types).map(([t, n]) => `${GEOM_LABEL[t] || t}×${n}`).join(' ') || '—'}</span></div>
      <div class="stat-row"><span>范围</span><span class="mono" style="font-size:10.5px">${bbox ? bbox.map((n) => n.toFixed(3)).join(', ') : '无有效坐标'}</span></div>
    </div>

    <div class="ins-block">
      <h4>元数据</h4>
      <div class="stat-row"><span>必填完成度</span><span>${(comp.ratio * 100).toFixed(0)}%</span></div>
      <div class="meter"><i style="background:${comp.ratio === 1 ? '#2c8a58' : '#d5a021'};width:${comp.ratio * 100}%"></i></div>
      <div class="stat-row"><span>密级</span><span>${esc(meta.classification || '未标注')}</span></div>
      <div class="stat-row"><span>责任人</span><span>${esc(meta.owner || '—')}</span></div>
      <div class="stat-row"><span>来源</span><span>${esc(meta.source || '—')}</span></div>
      <div class="stat-row"><span>坐标系</span><span class="mono">${esc(meta.crs || 'WGS84(默认)')}</span></div>
      <div class="stat-row"><span>更新</span><span>${esc(meta.updatedAt || '—')}</span></div>
    </div>

    ${issuesTop.length ? `<div class="ins-block"><h4>主要问题</h4>${issuesTop
      .map((i) => `<div class="stat-row"><span>${esc(i.name)}</span><span>×${i.count}</span></div>`)
      .join('')}</div>` : ''}

    <div class="ins-block">
      <h4>快捷操作</h4>
      <div class="btn-row" style="margin:0">
        <button class="btn sm" id="ins-locate">定位到地图</button>
        <button class="btn sm" id="ins-report">生成报告</button>
        <button class="btn sm" id="ins-meta">编辑元数据</button>
      </div>
    </div>`;
  $('#ins-locate').onclick = () => {
    switchTab('map');
    const map = ensureMap();
    setTimeout(() => {
      try {
        map.fitBounds(state.mapLayer.getBounds(), { padding: [24, 24] });
      } catch {
        /* ignore */
      }
    }, 30);
  };
  $('#ins-report').onclick = () => exportAs('report');
  $('#ins-meta').onclick = () => switchTab('meta');
}

/* ------------------------------- 标签页 ------------------------------- */

function bindTabs() {
  $$('#tabs .tab').forEach((b) =>
    b.addEventListener('click', () => switchTab(b.dataset.tab)),
  );
}

function switchTab(tab) {
  state.tab = tab;
  $$('#tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === tab));
  if (tab === 'map' && state.map) setTimeout(() => state.map.invalidateSize(), 20);
}

/* ------------------------------- 工具栏 ------------------------------- */

function bindToolbar() {
  $('#btn-refresh').onclick = async () => {
    await api('/api/reload', { method: 'POST' }).catch(() => {});
    await loadCatalog();
    if (state.currentId) selectDataset(state.currentId, { fit: false });
  };
  $('#btn-audit').onclick = () => state.currentId && selectDataset(state.currentId, { fit: false });
  $('#btn-autofix').onclick = () => {
    if (!state.currentId) return toast('先选择一个数据集');
    const fixable = [...new Set(state.current.issues.filter((i) => i.fixable).map((i) => i.id))];
    if (!fixable.length) return toast('当前数据集没有可自动修复项');
    runFix(state.currentId, fixable);
  };
  $('#btn-report').onclick = () => (state.currentId ? exportAs('report') : toast('先选择一个数据集'));
  $('#btn-export').onclick = () => {
    if (!state.currentId) return toast('先选择一个数据集');
    openExportDialog();
  };
  $('#btn-upload').onclick = openUploadDialog;

  const batchBtn = $('#btn-batch');
  const menu = $('#menu-batch');
  batchBtn.onclick = (e) => {
    e.stopPropagation();
    const list = batchIds();
    $$('#menu-batch button').forEach((b) => (b.disabled = !list.length));
    menu.classList.toggle('open');
  };
  document.addEventListener('click', () => menu.classList.remove('open'));
  $$('#menu-batch button').forEach((b) =>
    b.addEventListener('click', async () => {
      menu.classList.remove('open');
      const ids = batchIds();
      if (!ids.length) return toast('请先勾选数据集');
      const action = b.dataset.batch;
      if (action === 'meta') return openBatchMetaDialog(ids);
      const res = await api('/api/batch', { method: 'POST', body: { action, ids } });
      const ok = res.results.filter((r) => r.ok).length;
      const detail = res.results
        .map((r) => {
          if (!r.ok) return `✗ ${r.id}: ${r.error}`;
          if (action === 'audit') return `✓ ${r.id}: ${r.score} 分 · ${r.issueCount} 问题`;
          if (action === 'fix') return `✓ ${r.id}: 变更 ${r.changed ?? 0}${r.outputFile ? ` → ${r.outputFile}` : ''}`;
          return `✓ ${r.id}: ${r.outputFile || ''}`;
        })
        .join('\n');
      toast(`${b.textContent}：${ok}/${ids.length} 成功`, ok === ids.length ? 'ok' : '');
      setStatus(`${b.textContent}完成 · ${ok}/${ids.length}`);
      console.log(detail);
      await loadCatalog();
      if (state.currentId) selectDataset(state.currentId, { fit: false });
      showResultModal(b.textContent, detail);
    }),
  );

  const search = $('#search');
  let timer = null;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.search = search.value;
      state.folderId = null;
      $('#contents-title').textContent = '内容列表';
      renderContents();
    }, 160);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      search.value = '';
      state.search = '';
      renderContents();
    }
  });

  $('#check-all').onchange = (e) => {
    const rows = visibleDatasets();
    if (e.target.checked) rows.forEach((r) => state.checked.add(r.id));
    else rows.forEach((r) => state.checked.delete(r.id));
    renderContents();
  };

  $$('#contents thead th.sortable').forEach((th) =>
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.sort.key === key) state.sort.dir *= -1;
      else state.sort = { key, dir: key === 'name' || key === 'type' || key === 'crs' ? 1 : -1 };
      $$('#contents thead th').forEach((x) => x.classList.remove('sorted', 'asc'));
      th.classList.add('sorted');
      if (state.sort.dir === 1) th.classList.add('asc');
      renderContents();
    }),
  );

  document.addEventListener('keydown', (e) => {
    if (e.key === 'F5') {
      e.preventDefault();
      $('#btn-refresh').click();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      $('#search').focus();
    }
  });
}

function batchIds() {
  return [...state.checked];
}

function updateStatus() {
  const list = state.datasets.filter((d) => !d.error && !/\/_(governed|reports)\//.test(`/${d.id}`) && d.ext !== '.md');
  const avg = list.length ? Math.round(list.reduce((a, b) => a + b.score, 0) / list.length) : 0;
  $('#st-dir').textContent = state.catalog?.dataDir || state.catalog?.dir || '—';
  $('#st-count').textContent = `${list.length} 个数据集`;
  $('#st-avg').textContent = `平均质量 ${avg}`;
  $('#st-sel').textContent = state.checked.size ? `已勾选 ${state.checked.size} 项` : '未勾选';
}

/* ------------------------------- 弹窗 ------------------------------- */

function openModal(title, bodyHtml, footHtml) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-mask"><div class="modal"><div class="modal-head">${esc(title)}</div><div class="modal-body">${bodyHtml}</div><div class="modal-foot">${footHtml}</div></div></div>`;
  $$('.modal-mask', root).forEach((m) =>
    m.addEventListener('click', (e) => {
      if (e.target === m) closeModal();
    }),
  );
  return root;
}

function closeModal() {
  $('#modal-root').innerHTML = '';
}

function showResultModal(title, text) {
  openModal(title, `<pre class="log" style="max-height:50vh;overflow:auto">${esc(text)}</pre>`, '<button class="btn" onclick="document.getElementById(\'modal-root\').innerHTML=\'\'">关闭</button>');
}

function openDoc(id) {
  fetch(`/api/text?rel=${encodeURIComponent(id)}`)
    .then((r) => r.json())
    .then((res) => {
      if (res.error) throw new Error(res.error);
      openModal(
        id.split('/').pop(),
        `<pre class="log" style="max-height:60vh;overflow:auto;white-space:pre-wrap">${esc(res.content)}</pre>`,
        '<button class="btn" id="doc-close">关闭</button>',
      );
      $('#doc-close').onclick = closeModal;
    })
    .catch((err) => toast(`读取失败：${err.message}`, 'err'));
}

function openExportDialog() {
  const id = state.currentId;
  const body = `
    <p class="muted">选择导出格式，文件写入 <code>data/_governed</code> 并自动下载。</p>
    <div class="btn-row">
      <button class="btn primary" data-format="geojson">GeoJSON（WGS84）</button>
      <button class="btn" data-format="csv">CSV（含 lon/lat）</button>
      <button class="btn" data-format="ndjson">NDJSON</button>
      <button class="btn" data-format="report">治理报告 .md</button>
    </div>`;
  const root = openModal('导出数据集', body, '<button class="btn" id="export-cancel">取消</button>');
  $('#export-cancel').onclick = closeModal;
  $$('[data-format]', root).forEach((b) =>
    b.addEventListener('click', async () => {
      closeModal();
      await exportAs(b.dataset.format);
    }),
  );
}

function openUploadDialog() {
  const body = `
    <p class="muted">上传 GeoJSON / CSV，写入 <code>data/</code> 后立即出现在目录树中。也可直接把文件复制到数据目录。</p>
    <div class="field"><label>文件名</label><input id="up-name" placeholder="例如 road_2024.geojson" /></div>
    <div class="field" style="margin-top:8px"><label>内容</label><textarea id="up-content" placeholder="粘贴 GeoJSON 或 CSV 文本，或选择文件"></textarea></div>
    <div class="btn-row"><input type="file" id="up-file" accept=".geojson,.json,.csv,.tsv,.ndjson" /></div>`;
  openModal('导入数据', body, '<button class="btn" id="up-cancel">取消</button><button class="btn primary" id="up-go">导入</button>');
  $('#up-cancel').onclick = closeModal;
  $('#up-file').onchange = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const text = await f.text();
    $('#up-content').value = text.slice(0, 2000000);
    if (!$('#up-name').value) $('#up-name').value = f.name;
  };
  $('#up-go').onclick = async () => {
    const name = ($('#up-name').value || '').trim();
    const content = $('#up-content').value;
    if (!name || !content) return toast('文件名与内容都要填写', 'err');
    try {
      await api('/api/upload', { method: 'POST', body: { name, content } });
      closeModal();
      toast('导入成功', 'ok');
      await loadCatalog();
    } catch (err) {
      toast(`导入失败：${err.message}`, 'err');
    }
  };
}

function openBatchMetaDialog(ids) {
  const body = `
    <p class="muted">对已勾选的 ${ids.length} 个数据集批量写入元数据字段（留空表示不修改）。</p>
    <div class="form-grid">
      <div class="field"><label>密级</label><select id="bm-class"><option value="">—</option>${['公开', '内部', '敏感', '机密'].map((x) => `<option>${x}</option>`).join('')}</select></div>
      <div class="field"><label>责任人</label><input id="bm-owner" placeholder="数据 owner" /></div>
      <div class="field wide"><label>来源</label><input id="bm-source" placeholder="生产系统 / 供应商" /></div>
    </div>`;
  openModal('批量设置元数据', body, '<button class="btn" id="bm-cancel">取消</button><button class="btn primary" id="bm-go">应用</button>');
  $('#bm-cancel').onclick = closeModal;
  $('#bm-go').onclick = async () => {
    const meta = {};
    const cls = $('#bm-class').value;
    const owner = $('#bm-owner').value.trim();
    const source = $('#bm-source').value.trim();
    if (cls) meta.classification = cls;
    if (owner) meta.owner = owner;
    if (source) meta.source = source;
    if (!Object.keys(meta).length) return toast('没有填写任何字段', 'err');
    closeModal();
    const res = await api('/api/batch', { method: 'POST', body: { action: 'meta', ids, meta } });
    toast(`已更新 ${res.results.filter((r) => r.ok).length}/${ids.length} 个元数据`, 'ok');
    await loadCatalog();
  };
}

/* ------------------------------- 分栏拖拽 ------------------------------- */

function bindSplitters() {
  const drag = (handle, onMove) => {
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const move = (ev) => onMove(ev);
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
  };
  drag($('#splitter-v'), (e) => {
    const w = Math.min(480, Math.max(180, e.clientX - 0));
    $('#sidebar').style.width = `${w}px`;
    setTimeout(() => state.map?.invalidateSize(), 10);
  });
  drag($('#splitter-r'), (e) => {
    const w = Math.min(560, Math.max(220, window.innerWidth - e.clientX));
    $('#inspector').style.width = `${w}px`;
    setTimeout(() => state.map?.invalidateSize(), 10);
  });
  drag($('#splitter-h'), (e) => {
    const wrap = $('#contents-wrap');
    const box = wrap.getBoundingClientRect();
    const h = Math.min(window.innerHeight - 300, Math.max(90, e.clientY - box.top));
    wrap.style.flex = `0 0 ${h}px`;
    setTimeout(() => state.map?.invalidateSize(), 10);
  });
}

/* ------------------------------- 运行 ------------------------------- */

window.__geocat = state;
boot();