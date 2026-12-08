/**
 * geo.mjs — 地理数据读取 / 规范化 / 探测
 * 零第三方依赖。支持 GeoJSON、FeatureCollection、单 Feature、裸 Geometry、
 * GeoJSON Sequence(.geojsonl/.ndjson)、CSV(自动识别经纬度列)。
 */

import fs from 'node:fs';
import path from 'node:path';

export const GEO_EXT = new Set(['.geojson', '.json', '.geojsonl', '.ndjson', '.csv', '.tsv', '.topojson']);
export const DATA_EXT = new Set([...GEO_EXT, '.kml', '.gpx', '.txt', '.md', '.xlsx', '.xls', '.parquet', '.zip', '.shp', '.gpkg']);

/** 列出目录下可被浏览器读取的数据文件（递归一层） */
export function listDataFiles(dir) {
  const out = [];
  const walk = (d, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        if (depth < 2) walk(p, depth + 1);
        continue;
      }
      const ext = path.extname(e.name).toLowerCase();
      if (!GEO_EXT.has(ext)) continue;
      if (/\.meta\.json$/i.test(e.name)) continue; // 元数据附属文件不单独作为数据集
      if (e.name.startsWith('_')) continue;
      const st = fs.statSync(p);
      out.push({
        id: encodeId(path.relative(path.dirname(dir), p)),
        name: path.basename(e.name, ext),
        file: p,
        relPath: path.relative(path.dirname(dir), p).replace(/\\/g, '/'),
        ext,
        size: st.size,
        mtime: st.mtimeMs,
      });
    }
  };
  walk(dir, 0);
  return out.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

function encodeId(rel) {
  return rel.replace(/\\/g, '/');
}

export function datasetIdToPath(baseDir, id) {
  const clean = String(id).replace(/\\/g, '/').replace(/^\/+/, '');
  if (clean.includes('..')) throw new Error('非法数据集 id');
  const abs = path.resolve(baseDir, clean);
  const rel = path.relative(baseDir, abs);
  if (rel.startsWith('..')) throw new Error('越界路径');
  return abs;
}

/* ------------------------------------------------------------------ */
/* CSV 解析（RFC4180 子集，支持引号、换行、BOM）                        */
/* ------------------------------------------------------------------ */

export function parseDelimited(text, delimiter) {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  if (!delimiter) {
    const cands = [',', '\t', ';', '|'];
    delimiter = cands
      .map((d) => [d, (firstLine.match(new RegExp(escapeRe(d), 'g')) || []).length])
      .sort((a, b) => b[1] - a[1])[0][0];
    if (!delimiter) delimiter = ',';
  }
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else cell += c;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      continue;
    }
    if (c === delimiter) {
      row.push(cell);
      cell = '';
      continue;
    }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }
    cell += c;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => String(v).trim() !== ''));
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const LON_HINTS = /^(lon|lng|long|longitude|经度|x|east|经度\(|lon_deg|xcoord|x_coord)/i;
const LAT_HINTS = /^(lat|latitude|纬度|y|north|纬度\(|lat_deg|ycoord|y_coord)/i;

function pickCoordField(headers, hints, exclude) {
  const clean = headers.map((h) => String(h).trim());
  let hit = clean.find((h) => hints.test(h) && !exclude.has(h));
  if (hit) return hit;
  hit = clean.find((h) => hints.test(h.replace(/[\s_-]/g, '')) && !exclude.has(h));
  return hit || null;
}

/** CSV/TSV -> FeatureCollection（无坐标列时生成无几何要素，仅属性治理） */
export function csvToFeatureCollection(text, opts = {}) {
  const rows = parseDelimited(text, opts.delimiter);
  if (!rows.length) return { type: 'FeatureCollection', features: [] };
  const headers = rows[0].map((h, i) => {
    const v = String(h).trim();
    return v === '' ? `列${i + 1}` : v;
  });
  const used = new Set();
  const lonKey = opts.lonField || pickCoordField(headers, LON_HINTS, used);
  if (lonKey) used.add(lonKey);
  const latKey = opts.latField || pickCoordField(headers, LAT_HINTS, used);
  const features = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const props = {};
    headers.forEach((h, i) => {
      const raw = row[i] === undefined ? '' : row[i];
      props[h] = raw;
    });
    let geometry = null;
    if (lonKey && latKey) {
      const lon = toNum(props[lonKey]);
      const lat = toNum(props[latKey]);
      if (Number.isFinite(lon) && Number.isFinite(lat)) {
        geometry = { type: 'Point', coordinates: [lon, lat] };
      }
    }
    features.push({ type: 'Feature', properties: props, geometry });
  }
  return {
    type: 'FeatureCollection',
    features,
    _coordFields: { lon: lonKey, lat: latKey },
  };
}

function toNum(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim().replace(/,/g, '');
  if (s === '') return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/* ------------------------------------------------------------------ */
/* GeoJSON 解析                                                        */
/* ------------------------------------------------------------------ */

export function parseGeoJSON(text, opts = {}) {
  const trimmed = text.trim();
  if (!trimmed) return { type: 'FeatureCollection', features: [] };
  // GeoJSON Sequence / NDJSON
  if (opts.format === 'sequence' || (trimmed[0] !== '{' && trimmed[0] !== '[')) {
    const feats = [];
    for (const line of trimmed.split(/\r?\n/)) {
      const l = line.trim().replace(/,$/, '');
      if (!l || l.startsWith('#')) continue;
      try {
        const obj = JSON.parse(l);
        feats.push(...absorb(obj));
      } catch {
        /* 跳过坏行，治理层会报 */
      }
    }
    return { type: 'FeatureCollection', features: feats };
  }
  let obj = JSON.parse(trimmed);
  if (Array.isArray(obj)) obj = { type: 'FeatureCollection', features: obj };
  if (obj.type === 'FeatureCollection') {
    return {
      type: 'FeatureCollection',
      features: Array.isArray(obj.features) ? obj.features : [],
      ...(obj.crs ? { crs: obj.crs } : {}),
      ...(obj.name ? { name: obj.name } : {}),
      ...(obj.bbox ? { bbox: obj.bbox } : {}),
      _raw: obj,
    };
  }
  if (obj.type === 'Feature') return { type: 'FeatureCollection', features: [obj] };
  if (obj.type && obj.coordinates) {
    return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: obj }] };
  }
  if (obj.type === 'Topology' && obj.objects) {
    return topoToFC(obj);
  }
  if (obj.type === 'GeometryCollection') {
    return {
      type: 'FeatureCollection',
      features: obj.geometries.map((g) => ({ type: 'Feature', properties: {}, geometry: g })),
    };
  }
  throw new Error('无法识别的 GeoJSON 结构');
}

function absorb(obj) {
  if (!obj) return [];
  if (obj.type === 'Feature') return [obj];
  if (obj.type === 'FeatureCollection') return obj.features || [];
  if (obj.type && obj.coordinates) return [{ type: 'Feature', properties: {}, geometry: obj }];
  return [];
}

/** 最小 TopoJSON 解码（点/线/面，支持无量化或量化） */
export function topoToFC(topo) {
  const tr = topo.transform;
  const arcs = (topo.arcs || []).map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map((p) => {
      if (tr) {
        x += p[0];
        y += p[1];
        return [x * tr.scale[0] + tr.translate[0], y * tr.scale[1] + tr.translate[1]];
      }
      return [p[0], p[1]];
    });
  });
  const getArc = (i) => (i >= 0 ? arcs[i] : arcs[~i].slice().reverse());
  const line = (idx) => idx.flatMap((i, k) => (k === 0 ? getArc(i) : getArc(i).slice(1)));
  const ring = (idx) => {
    const pts = line(idx);
    if (pts.length && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) {
      pts.push(pts[0].slice());
    }
    return pts;
  };
  const features = [];
  const objects = topo.objects || {};
  for (const [name, o] of Object.entries(objects)) {
    const geoms = o.type === 'GeometryCollection' ? o.geometries || [] : [o];
    for (const g of geoms) {
      const props = { ...(g.properties || {}), ...(o.properties && o.type !== 'GeometryCollection' ? o.properties : {}) };
      let geometry = null;
      if (g.type === 'Point') geometry = { type: 'Point', coordinates: g.coordinates };
      else if (g.type === 'MultiPoint') geometry = { type: 'MultiPoint', coordinates: g.coordinates };
      else if (g.type === 'LineString') geometry = { type: 'LineString', coordinates: line(g.arcs) };
      else if (g.type === 'MultiLineString') geometry = { type: 'MultiLineString', coordinates: g.arcs.map(line) };
      else if (g.type === 'Polygon') geometry = { type: 'Polygon', coordinates: g.arcs.map(ring) };
      else if (g.type === 'MultiPolygon') geometry = { type: 'MultiPolygon', coordinates: g.arcs.map((p) => p.map(ring)) };
      if (geometry) features.push({ type: 'Feature', properties: props, geometry });
    }
  }
  return { type: 'FeatureCollection', features };
}

/* ------------------------------------------------------------------ */
/* 坐标与几何工具                                                       */
/* ------------------------------------------------------------------ */

export const GEOM_TYPES = [
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
  'GeometryCollection',
];

export function walkPositions(geometry, visit) {
  if (!geometry) return;
  const t = geometry.type;
  if (t === 'GeometryCollection') {
    (geometry.geometries || []).forEach((g) => walkPositions(g, visit));
    return;
  }
  const walk = (arr, depth) => {
    if (!Array.isArray(arr)) return;
    if (depth === 0) {
      visit(arr);
      return;
    }
    arr.forEach((x) => walk(x, depth - 1));
  };
  const depth = {
    Point: 0,
    MultiPoint: 1,
    LineString: 1,
    MultiLineString: 2,
    Polygon: 2,
    MultiPolygon: 3,
  }[t];
  if (depth === undefined || !geometry.coordinates) return;
  walk(geometry.coordinates, depth);
}

export function bboxOf(fc) {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const f of fc.features) {
    walkPositions(f.geometry, (p) => {
      const x = p[0];
      const y = p[1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < w) w = x;
      if (y < s) s = y;
      if (x > e) e = x;
      if (y > n) n = y;
    });
  }
  if (!Number.isFinite(w)) return null;
  return [w, s, e, n];
}

export function geometryTypeCounts(fc) {
  const out = {};
  for (const f of fc.features) {
    const t = f.geometry ? f.geometry.type : 'None';
    out[t] = (out[t] || 0) + 1;
  }
  return out;
}

export function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const keys = Object.keys(v).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}

export function featureHash(f) {
  return `${stableStringify(f.geometry)}|${stableStringify(f.properties || {})}`;
}

export function coordHash(f) {
  return stableStringify(f.geometry ? f.geometry.coordinates : null);
}

export function decimalsOf(n) {
  if (!Number.isFinite(n)) return 0;
  const s = String(n);
  if (s.includes('e-')) return Number(s.split('e-')[1]) + 0;
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

export function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(a / 2);
}

export function ringsOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return geometry.coordinates.map((r, i) => ({ ring: r, path: `[${i}]` }));
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.flatMap((poly, pi) =>
      poly.map((r, ri) => ({ ring: r, path: `[${pi}][${ri}]` })),
    );
  }
  return [];
}

/* ------------------------------------------------------------------ */
/* 字段画像                                                             */
/* ------------------------------------------------------------------ */

const NUM_RE = /^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

export function isNumericLike(v) {
  if (typeof v === 'number') return true;
  if (v === null || v === undefined || typeof v === 'boolean') return false;
  const s = String(v).trim();
  if (!s) return false;
  return NUM_RE.test(s.replace(/,/g, ''));
}

export function fieldNames(fc) {
  const seen = new Map();
  for (const f of fc.features) {
    const p = f.properties || {};
    for (const k of Object.keys(p)) {
      if (!seen.has(k)) seen.set(k, 0);
    }
  }
  return [...seen.keys()];
}

export function profileFields(fc) {
  const names = fieldNames(fc);
  const total = fc.features.length || 1;
  return names.map((name) => {
    let nonNull = 0;
    let num = 0;
    let bool = 0;
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    const distinct = new Set();
    const samples = [];
    for (const f of fc.features) {
      const p = f.properties || {};
      const v = p[name];
      if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) continue;
      nonNull++;
      if (typeof v === 'number') {
        num++;
        if (v < min) min = v;
        if (v > max) max = v;
        sum += v;
      } else if (typeof v === 'boolean') bool++;
      else if (isNumericLike(v)) {
        num++;
        const n = Number(String(v).replace(/,/g, ''));
        if (Number.isFinite(n)) {
          if (n < min) min = n;
          if (n > max) max = n;
          sum += n;
        }
      }
      if (distinct.size < 4000) distinct.add(typeof v === 'object' ? stableStringify(v) : String(v));
      if (samples.length < 5 && !samples.includes(v)) samples.push(v);
    }
    let kind = 'null';
    if (nonNull > 0) {
      if (num === nonNull) kind = 'number';
      else if (bool === nonNull) kind = 'boolean';
      else if (num / nonNull >= 0.6) kind = 'numeric-text';
      else kind = 'text';
    }
    return {
      name,
      kind,
      nonNull,
      nullCount: fc.features.length - nonNull,
      nullRatio: Number((1 - nonNull / total).toFixed(4)),
      distinct: distinct.size,
      capped: distinct.size >= 4000,
      min: Number.isFinite(min) ? Number(min.toFixed(6)) : null,
      max: Number.isFinite(max) ? Number(max.toFixed(6)) : null,
      mean: num ? Number((sum / num).toFixed(6)) : null,
      samples,
    };
  });
}

export function idFieldCandidates(fc) {
  const fields = fieldNames(fc).map((f) => f.toLowerCase());
  const hints = ['id', 'gid', 'fid', 'objectid', 'code', 'uid', 'uuid', 'code_', '编号', '编码', '标识'];
  return fieldNames(fc).filter((orig, i) => hints.some((h) => fields[i] === h || fields[i].startsWith(h)));
}