/**
 * sources.mjs — 数据源抽象层
 *
 * 统一把多种数据源读成 GeoJSON FeatureCollection：
 *   · file    .geojson / .json / .geojsonl / .ndjson / .csv / .tsv
 *   · shp     ESRI Shapefile 组（.shp + .dbf + .prj + .cpg）
 *   · gpkg    OGC GeoPackage 的某个矢量图层
 *   · postgis PostgreSQL/PostGIS 连接上的某张空间表
 *
 * 数据集 id 形如：
 *   data/yangtze_cities.geojson                  file
 *   data/roads.gpkg::public.roads                gpkg
 *   data/parcels.shp                             shp
 *   pg:local::public.parcels                     postgis
 */

import fs from 'node:fs';
import path from 'node:path';

import { parseGeoJSON, csvToFeatureCollection } from './geo.mjs';
import { parseCrs, reprojectFC, crsLabel, looksProjected } from './crs.mjs';

export const FILE_EXT = new Set(['.geojson', '.json', '.geojsonl', '.ndjson', '.csv', '.tsv']);
export const SHP_EXT = new Set(['.shp']);
export const GPKG_EXT = new Set(['.gpkg']);

/* ------------------------------ 连接配置 ------------------------------ */

/**
 * 连接配置来源（按优先级）：
 *   1. 传入的 connections 数组（插件 Config）
 *   2. <dataDir>/_connections.json  [{ id, label, dsn, ssl }]
 */
export function readConnections(dataDir) {
  const file = path.join(dataDir, '_connections.json');
  if (!fs.existsSync(file)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = Array.isArray(raw) ? raw : raw.connections || [];
    return list.filter((c) => c && c.id && c.dsn).map((c) => ({ ssl: false, ...c }));
  } catch {
    return [];
  }
}

export function connectionsOf(dataDir, extra = []) {
  const map = new Map();
  for (const c of [...readConnections(dataDir), ...(extra || [])]) {
    if (c && c.id && c.dsn) map.set(c.id, { ssl: false, ...c });
  }
  return [...map.values()];
}

/* ------------------------------ 探测 ------------------------------ */

/**
 * 扫描目录，列出所有可用数据集（不含 postgis）。
 * 返回数组，元素形如 { id, kind, name, ext, size, mtime, container?, layer? }
 */
export function scanLocal(dataDir) {
  const out = [];
  walk(dataDir, dataDir, out, 0);
  const collator = new Intl.Collator('zh-Hans-CN');
  return out.sort((a, b) => collator.compare(a.name, b.name));
}

function walk(root, dir, out, depth) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth < 3) walk(root, full, out, depth + 1);
      continue;
    }
    const ext = path.extname(e.name).toLowerCase();
    const rel = path.relative(path.dirname(root), full).replace(/\\/g, '/');
    if (e.name.endsWith('.meta.json')) continue;
    if (e.name.startsWith('_') && e.name !== '_connections.json') {
      // 治理产物目录里的文件依然列出，只是不参与默认扫描根
    }
    if (FILE_EXT.has(ext)) {
      const st = fs.statSync(full);
      out.push({ id: rel, kind: 'file', name: e.name, ext, size: st.size, mtime: st.mtimeMs, file: full });
    } else if (SHP_EXT.has(ext)) {
      const st = fs.statSync(full);
      out.push({ id: rel, kind: 'shp', name: e.name, ext, size: st.size, mtime: st.mtimeMs, file: full });
    } else if (GPKG_EXT.has(ext)) {
      // 展开为每图层一条；失败时保留一条错误记录由上层展示
      let layers = [];
      try {
        if (!READERS.gpkg || !READERS.listGpkgLayers) throw new Error('gpkg 读取器未加载');
        layers = READERS.listGpkgLayers(full);
      } catch (err) {
        out.push({
          id: `${rel}`,
          kind: 'gpkg',
          name: e.name,
          ext,
          size: fs.statSync(full).size,
          mtime: fs.statSync(full).mtimeMs,
          file: full,
          error: String(err && err.message ? err.message : err),
        });
        continue;
      }
      const st = fs.statSync(full);
      for (const layer of layers) {
        out.push({
          id: `${rel}::${layer.name}`,
          kind: 'gpkg',
          name: `${e.name} / ${layer.identifier || layer.name}`,
          ext,
          size: st.size,
          mtime: st.mtimeMs,
          file: full,
          container: e.name,
          layer: layer.name,
          geometryType: layer.geometryType,
          srsName: layer.srsName,
          featureCount: layer.featureCount,
        });
      }
    }
  }
}

/* ------------------------------ 读取 ------------------------------ */

export function parseId(id) {
  let text = String(id);
  // 绝对路径图层：abs:C:/data/roads.shp、abs:C:/data/x.gpkg::layer
  let absolute = false;
  if (text.startsWith('abs:')) {
    absolute = true;
    text = text.slice(4);
  }
  if (text.startsWith('pg:')) {
    const rest = text.slice(3);
    const [connectionId, target] = rest.split('::');
    const [schema, name] = (target || '').split('.');
    return { kind: 'postgis', connectionId, schema: schema || 'public', name };
  }
  const [base, layer] = text.split('::');
  const ext = path.extname(base).toLowerCase();
  const out = { absolute, path: base, layer };
  if (ext === '.gpkg') return { ...out, kind: 'gpkg' };
  if (ext === '.shp') return { ...out, kind: 'shp' };
  return { ...out, kind: 'file' };
}

/** 把绝对路径转成可用的图层 id */
export function absoluteLayerId(absPath) {
  return `abs:${String(absPath).replace(/\\/g, '/')}`;
}

/** 解析图层路径：relative 走 safeResolve，absolute 直接使用 */
function resolveLayerPath(baseDir, parsed) {
  if (parsed.absolute) return path.resolve(parsed.path);
  return safeResolve(baseDir, parsed.path);
}

/**
 * 读一个数据集为 { fc, meta, kind }
 * 依赖注入：读者由 registerReaders() 提供，避免循环引用。
 */
let READERS = {};
export function registerReaders(readers) {
  READERS = { ...READERS, ...readers };
}

export function readSource(baseDir, id, opts = {}) {
  const parsed = parseId(id);
  const out = readRaw(baseDir, parsed, opts);
  return finalize(out, opts);
}

function readRaw(baseDir, parsed, opts) {
  if (parsed.kind === 'file') {
    const full = resolveLayerPath(baseDir, parsed);
    const text = fs.readFileSync(full, 'utf8');
    const ext = path.extname(full).toLowerCase();
    if (ext === '.csv' || ext === '.tsv') {
      const fc = csvToFeatureCollection(text, { delimiter: ext === '.tsv' ? '\t' : undefined });
      return { fc, kind: 'file', declaredCrs: null };
    }
    const fmt = ext === '.geojsonl' || ext === '.ndjson' ? 'sequence' : 'geojson';
    const fc = parseGeoJSON(text, { format: fmt });
    return { fc, kind: 'file', declaredCrs: fc.crs || null };
  }
  if (parsed.kind === 'shp') {
    if (!READERS.shapefile) throw new Error('shapefile 读取器未加载');
    const full = resolveLayerPath(baseDir, parsed);
    const res = READERS.shapefile(full);
    const fc = { type: 'FeatureCollection', features: res.features || [] };
    if (res.crs) fc.crs = res.crs;
    return { fc, kind: 'shp', warnings: res.warnings || [], encoding: res.encoding, declaredCrs: res.crs || null };
  }
  if (parsed.kind === 'gpkg') {
    if (!READERS.gpkg) throw new Error('gpkg 读取器未加载');
    const full = resolveLayerPath(baseDir, parsed);
    const res = READERS.gpkg(full, parsed.layer, opts);
    const fc = { type: 'FeatureCollection', features: res.features || [] };
    if (res.crs) fc.crs = res.crs;
    return { fc, kind: 'gpkg', warnings: res.warnings || [], layer: res.layer, declaredCrs: res.crs || null };
  }
  if (parsed.kind === 'postgis') {
    if (!READERS.postgis) throw new Error('postgis 读取器未加载');
    return READERS.postgis(parsed, opts);
  }
  throw new Error(`未知数据源类型: ${parsed.kind}`);
}

/**
 * 统一收尾：CRS 识别 → 重投影到 WGS84（QGIS 的图层 CRS + 变换语义）。
 * 只有 opts.reproject !== false 且确实需要时才动坐标。
 */
function finalize(out, opts) {
  const { fc } = out;
  const warnings = out.warnings ? [...out.warnings] : [];
  const bbox = quickBbox(fc);
  const declared = out.declaredCrs || opts.declaredCrs || null;
  let crs = parseCrs(declared);

  // 没有声明但坐标量级像投影 → 尝试按 Web Mercator 解释（最常见）
  let assumed = false;
  if (crs.kind === 'geographic' && looksProjected(bbox) && !declared) {
    crs = parseCrs('EPSG:3857');
    assumed = true;
    warnings.push('未声明坐标系但坐标量级像投影坐标，按 Web Mercator 解释');
  }

  const wantReproject = opts.reproject !== false;

  // 声明为投影坐标，但坐标量级明显是经纬度 → .prj 与实际不符，不能盲目变换
  const declaredProjectedButLooksGeographic =
    crs.kind === 'projected' && bbox && Math.abs(bbox[0]) <= 180 && Math.abs(bbox[2]) <= 180 && Math.abs(bbox[1]) <= 90 && Math.abs(bbox[3]) <= 90;

  if (declaredProjectedButLooksGeographic) {
    warnings.push(
      `元数据声明为 ${crsLabel(crs)}，但坐标量级像经纬度（可能是 .prj 与实际数据不符），已按 WGS84 处理、未做变换`,
    );
    return {
      ...out,
      warnings,
      sourceCrs: parseCrs('EPSG:4326'),
      declaredCrs: crs,
      reprojected: false,
      crsMismatch: true,
    };
  }

  if (wantReproject && crs.kind === 'projected') {
    const res = reprojectFC(fc, crs, {});
    if (res.transformed) {
      warnings.push(`已从 ${crsLabel(crs)} 变换到 WGS84（${res.points} 个坐标点）`);
    } else if (res.skipped) {
      warnings.push(res.reason);
    }
  } else if (!wantReproject && crs.kind === 'projected') {
    warnings.push(`坐标系为 ${crsLabel(crs)}，未重投影`);
  }

  return {
    ...out,
    warnings,
    sourceCrs: crs,
    reprojected: wantReproject && crs.kind === 'projected',
    assumedCrs: assumed,
  };
}

function quickBbox(fc) {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const walk = (a, d) => {
    if (!Array.isArray(a)) return;
    if (d === 0) {
      if (Number.isFinite(a[0]) && Number.isFinite(a[1])) {
        if (a[0] < w) w = a[0];
        if (a[1] < s) s = a[1];
        if (a[0] > e) e = a[0];
        if (a[1] > n) n = a[1];
      }
      return;
    }
    a.forEach((x) => walk(x, d - 1));
  };
  for (const f of fc.features || []) {
    const g = f.geometry;
    if (!g) continue;
    const t = g.type;
    if (t === 'GeometryCollection') {
      (g.geometries || []).forEach((sub) => {
        const d = { Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 }[sub.type];
        if (d !== undefined && sub.coordinates) walk(sub.coordinates, d);
      });
      continue;
    }
    const d = { Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 }[t];
    if (d !== undefined && g.coordinates) walk(g.coordinates, d);
  }
  if (!Number.isFinite(w)) return null;
  return [w, s, e, n];
}

export function safeResolve(baseDir, rel) {
  const abs = path.resolve(baseDir, rel);
  const root = path.resolve(baseDir);
  if (!abs.startsWith(root)) throw new Error('越界路径');
  return abs;
}

/* ------------------------------ 元数据 ------------------------------ */

export function metaPathOf(baseDir, id) {
  const parsed = parseId(id);
  const rel = parsed.path || id;
  return path.join(path.dirname(path.resolve(baseDir)), `${String(rel).replace(/\.\./g, '')}.meta.json`);
}