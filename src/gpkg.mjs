/**
 * gpkg.mjs — 零依赖 OGC GeoPackage(.gpkg) 矢量图层读取器
 *
 * GeoPackage 本质是一个 SQLite 数据库：用 node:sqlite 的 DatabaseSync 只读打开，
 * 从 gpkg_contents / gpkg_geometry_columns / gpkg_spatial_ref_sys 发现图层，
 * 逐行读取要素表，解析 GPKG 几何二进制（'GP' 头 + envelope + WKB）并输出 GeoJSON。
 *
 * 只用 node: 内置模块，无任何第三方依赖。
 *
 * 几何 blob 结构：
 *   magic 'GP'(2) | version(1) | flags(1) | srs_id(int32) | envelope(0/32/48/48/64) | WKB
 *   flags bit0        = 字节序（1 = little endian）
 *   flags bits 1..3   = envelope 指示位：0 无 / 1 XY(32B) / 2 XYZ(48B) / 3 XYM(48B) / 4 XYZM(64B)
 *   flags bit4        = empty 标记
 *
 * WKB 支持：类型 1..7（Point/LineString/Polygon/MultiPoint/MultiLineString/MultiPolygon/
 * GeometryCollection），ISO 变体 Z(1001..1007) / M(2001..2007) / ZM(3001..3007)，
 * 以及 EWKB（PostGIS 风格：0x80000000=Z、0x40000000=M、0x20000000=SRID）。
 * Z / M 值读出后丢弃，只保留 XY；空点（NaN 坐标）返回 null。
 */

import fs from 'node:fs';

/* node:sqlite 自 Node 22.5 起提供。低版本不要直接崩在模块加载阶段，
   而是给出可读的错误，让其它数据源仍可用。 */
let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  DatabaseSync = null;
}

function requireSqlite() {
  if (DatabaseSync) return DatabaseSync;
  const v = process.versions.node;
  throw new Error(
    `GeoPackage 需要 node:sqlite（Node >= 22.5），当前 Node ${v}。` +
      `请升级 Node，或改用 GeoJSON / Shapefile / PostGIS 数据源。`,
  );
}

/* ============================== 常量 ============================== */

/** 默认最多读取的要素数 */
const DEFAULT_LIMIT = 50000;
/** 要素数超过该值且存在 RTree 索引时，bbox 优先走索引而不是全表扫描 */
const BBOX_RTREE_THRESHOLD = 100000;
/** envelope 指示位 -> envelope 字节数（索引即 flag 的 1..3 位取值） */
const ENVELOPE_BYTES = Object.freeze([0, 32, 48, 48, 64]);
/** EWKB 高位标志 */
const EWKB_Z = 0x80000000;
const EWKB_M = 0x40000000;
const EWKB_SRID = 0x20000000;
/** WKB 基础类型码 -> 名称（仅用于报错信息） */
const WKB_TYPE_NAMES = Object.freeze({
  1: 'Point',
  2: 'LineString',
  3: 'Polygon',
  4: 'MultiPoint',
  5: 'MultiLineString',
  6: 'MultiPolygon',
  7: 'GeometryCollection',
});

/* ============================== 公开 API ============================== */

/**
 * 列出 GeoPackage 中所有矢量图层。
 * @param {string} gpkgPath .gpkg 文件路径
 * @returns {Array<{name:string, identifier?:string, description?:string, geometryColumn:string,
 *   geometryType:string, srsId:number, srsName?:string, featureCount:number,
 *   bbox?:[number,number,number,number]}>}
 */
export function listGpkgLayers(gpkgPath) {
  const db = openGpkg(gpkgPath);
  try {
    const tableNames = assertGeoPackage(db, gpkgPath);
    return discoverLayers(db, tableNames, gpkgPath, { withBbox: true });
  } finally {
    db.close();
  }
}

/**
 * 读取一个矢量图层为 GeoJSON FeatureCollection。
 * @param {string} gpkgPath .gpkg 文件路径
 * @param {string} [layerName] 图层名（表名）；省略时取第一个矢量图层
 * @param {{limit?: number}} [opts] limit 默认 50000，<=0 表示不限制
 */
export function readGpkgLayer(gpkgPath, layerName, opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const limit = normalizeLimit(options.limit);

  const db = openGpkg(gpkgPath);
  try {
    const tableNames = assertGeoPackage(db, gpkgPath);
    const layers = discoverLayers(db, tableNames, gpkgPath, { withBbox: false });
    if (layers.length === 0) {
      throw new Error(`GeoPackage 中没有矢量图层：${gpkgPath}`);
    }

    let layer = null;
    if (layerName === undefined || layerName === null || String(layerName).trim() === '') {
      layer = layers[0];
    } else {
      const wanted = String(layerName);
      layer = layers.find((l) => l.name === wanted) ?? null;
      if (!layer) {
        throw new Error(`找不到图层 "${wanted}"，可用图层：${layers.map((l) => l.name).join(', ')}`);
      }
    }

    const warnings = [];
    const crsName = layer.srsName ?? `srs:${layer.srsId}`;
    if (layer.srsId !== 4326) {
      warnings.push(`坐标系为 ${crsName}，未做重投影`);
    }

    // 该表可能注册了多个几何列（正常只有一个），全部从属性里排除
    const geomCols = new Set(queryGeometryColumns(db, layer.name));
    geomCols.add(layer.geometryColumn);

    const sql = `SELECT * FROM ${quoteIdent(layer.name)}` + (Number.isFinite(limit) ? ' LIMIT ?' : '');
    const stmt = db.prepare(sql);
    const rows = Number.isFinite(limit) ? stmt.all(limit) : stmt.all();

    const features = [];
    let parseFailures = 0;
    let lastParseError = '';

    for (const row of rows) {
      const properties = {};
      for (const [key, value] of Object.entries(row)) {
        if (geomCols.has(key)) continue;
        properties[key] = toPropertyValue(value);
      }

      // 取几何列：优先图层声明的列，兜底取任一已注册几何列
      let rawGeom = row[layer.geometryColumn];
      if (rawGeom === undefined) {
        for (const col of geomCols) {
          if (row[col] !== undefined) {
            rawGeom = row[col];
            break;
          }
        }
      }

      let geometry = null;
      if (rawGeom !== null && rawGeom !== undefined) {
        try {
          geometry = decodeGpkgGeometry(rawGeom).geometry;
        } catch (err) {
          parseFailures += 1;
          lastParseError = err.message;
          geometry = null;
        }
      }

      const feature = { type: 'Feature', properties, geometry };
      const idValue = properties.fid ?? properties.FID ?? properties.id ?? properties.OBJECTID;
      if (typeof idValue === 'number' || typeof idValue === 'string') feature.id = idValue;
      features.push(feature);
    }

    if (parseFailures > 0) {
      warnings.push(`有 ${parseFailures} 个几何解析失败，已置为 null（最后一条错误：${lastParseError}）`);
    }

    const total = layer.featureCount;
    return {
      type: 'FeatureCollection',
      features,
      crs: { type: 'name', properties: { name: crsName } },
      layer: layer.name,
      total,
      truncated: features.length < total,
      warnings,
    };
  } finally {
    db.close();
  }
}

/**
 * 解析单个 GPKG 几何 blob，返回 GeoJSON Geometry（解析不出坐标时返回 null）。
 * 供外部单测/调试使用。
 * @param {Uint8Array|Buffer} blob
 */
export function parseGpkgGeometry(blob) {
  return decodeGpkgGeometry(blob).geometry;
}

/* ============================== 数据库打开 / 校验 ============================== */

/** 只读打开 GeoPackage 数据库 */
function openGpkg(gpkgPath) {
  if (typeof gpkgPath !== 'string' || gpkgPath.trim() === '') {
    throw new TypeError('gpkgPath 必须是非空文件路径字符串');
  }
  if (!fs.existsSync(gpkgPath)) {
    throw new Error(`GeoPackage 文件不存在：${gpkgPath}`);
  }
  if (!fs.statSync(gpkgPath).isFile()) {
    throw new Error(`路径不是文件：${gpkgPath}`);
  }
  // 只读打开：不会写 wal / 改动原文件
  const DB = requireSqlite();
  try {
    return new DB(gpkgPath, { readOnly: true });
  } catch (err) {
    // 常见原因：不是 SQLite 文件、被其它进程独占，或残留 -wal 且目录不可写（无法建 -shm）
    throw new Error(`无法以只读方式打开 GeoPackage：${gpkgPath}（${err.message}）`);
  }
}

/**
 * 校验是否像 GeoPackage，返回库里的表/视图名集合。
 * 缺少 gpkg_contents（例如普通 SQLite 库）时抛清晰错误。
 */
function assertGeoPackage(db, gpkgPath) {
  let tableNames;
  try {
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view')").all();
    tableNames = new Set(rows.map((r) => r.name));
  } catch (err) {
    throw new Error(`无法读取 ${gpkgPath} 的 SQLite 结构（可能根本不是 SQLite 数据库）：${err.message}`);
  }
  if (!tableNames.has('gpkg_contents')) {
    throw new Error(
      `不是有效的 GeoPackage：${gpkgPath} 缺少 gpkg_contents 表（可能只是普通 SQLite 数据库）`,
    );
  }
  if (!tableNames.has('gpkg_geometry_columns')) {
    throw new Error(
      `GeoPackage 结构不完整：${gpkgPath} 缺少 gpkg_geometry_columns 表，无法发现矢量图层`,
    );
  }
  return tableNames;
}

/* ============================== 图层发现 ============================== */

/**
 * 查询矢量图层清单。
 * @param {DatabaseSync} db
 * @param {Set<string>} tableNames
 * @param {string} gpkgPath
 * @param {{withBbox?: boolean}} [options]
 */
function discoverLayers(db, tableNames, gpkgPath, options) {
  const withBbox = options?.withBbox !== false;
  const hasSrsTable = tableNames.has('gpkg_spatial_ref_sys');

  const sql = `
    SELECT c.*,
           g.column_name         AS gpkg_geom_column,
           g.geometry_type_name  AS gpkg_geom_type,
           g.srs_id              AS gpkg_geom_srs_id,
           ${hasSrsTable ? 's.organization AS gpkg_srs_org, s.organization_coordsys_id AS gpkg_srs_code' : 'NULL AS gpkg_srs_org, NULL AS gpkg_srs_code'}
      FROM gpkg_contents AS c
      JOIN gpkg_geometry_columns AS g ON g.table_name = c.table_name
      ${hasSrsTable ? 'LEFT JOIN gpkg_spatial_ref_sys AS s ON s.srs_id = g.srs_id' : ''}
     WHERE lower(c.data_type) = 'features'
     ORDER BY c.table_name`;

  let rows;
  try {
    rows = db.prepare(sql).all();
  } catch (err) {
    throw new Error(`查询图层清单失败（${gpkgPath}）：${err.message}`);
  }

  const layers = [];
  const seen = new Set();
  for (const row of rows) {
    const name = row.table_name;
    if (!name || seen.has(name)) continue; // 同表多几何列时只保留第一条
    seen.add(name);

    const geomCol = row.gpkg_geom_column;
    if (!geomCol) continue;

    const srsId =
      toNumberOrNull(row.gpkg_geom_srs_id) ?? toNumberOrNull(row.srs_id) ?? 0;
    const srsName = resolveSrsName(srsId, row);

    /** @type {Record<string, any>} */
    const layer = {
      name,
      geometryColumn: geomCol,
      geometryType: String(row.gpkg_geom_type || 'GEOMETRY').toUpperCase(),
      srsId,
      featureCount: countFeatures(db, name),
    };
    if (row.identifier !== null && row.identifier !== undefined && row.identifier !== '') {
      layer.identifier = String(row.identifier);
    }
    if (row.description !== null && row.description !== undefined && row.description !== '') {
      layer.description = String(row.description);
    }
    if (srsName) layer.srsName = srsName;

    if (withBbox) {
      const bbox = computeBbox(db, name, geomCol, layer.featureCount);
      if (bbox) layer.bbox = bbox;
    }
    layers.push(layer);
  }
  return layers;
}

/** 表内要素数（表读不出来时按 0 处理，不拖垮整个目录） */
function countFeatures(db, table) {
  try {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(table)}`).get();
    const n = Number(row?.n ?? 0);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** 该表在 gpkg_geometry_columns 里注册的所有几何列名 */
function queryGeometryColumns(db, table) {
  try {
    const rows = db.prepare('SELECT column_name FROM gpkg_geometry_columns WHERE table_name = ?').all(table);
    return rows.map((r) => r.column_name).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * srs_id -> 'ORG:CODE'。
 * 4326 固定 'EPSG:4326'；其它优先用 gpkg_spatial_ref_sys 的 organization/organization_coordsys_id；
 * 查不到就退化为 'srs:<id>'。
 */
function resolveSrsName(srsId, row) {
  const id = Number(srsId);
  if (!Number.isFinite(id)) return undefined;
  if (id === 4326) return 'EPSG:4326';
  const org = row?.gpkg_srs_org;
  const code = toNumberOrNull(row?.gpkg_srs_code);
  if (org && String(org).toUpperCase() !== 'NONE' && code !== null) {
    return `${String(org).toUpperCase()}:${code}`;
  }
  return `srs:${id}`;
}

/* ============================== bbox ============================== */

/** 计算图层 bbox：[minX, minY, maxX, maxY]；无要素时返回 undefined */
function computeBbox(db, table, geomCol, featureCount) {
  if (!featureCount) return undefined;
  if (featureCount > BBOX_RTREE_THRESHOLD) {
    const indexed = bboxFromRtree(db, table, geomCol);
    if (indexed) return indexed;
  }
  return bboxByScan(db, table, geomCol);
}

/** 用 GeoPackage 的 RTree 索引表快速取 bbox（大图层优先） */
function bboxFromRtree(db, table, geomCol) {
  const rtree = `rtree_${table}_${geomCol}`;
  try {
    const exists = db
      .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(rtree);
    if (!exists) return undefined;
    const row = db
      .prepare(`SELECT MIN(minx) AS a, MIN(miny) AS b, MAX(maxx) AS c, MAX(maxy) AS d FROM ${quoteIdent(rtree)}`)
      .get();
    if (!row || row.a === null || row.b === null || row.c === null || row.d === null) return undefined;
    return [Number(row.a), Number(row.b), Number(row.c), Number(row.d)];
  } catch {
    return undefined;
  }
}

/** 全表扫描几何算 bbox（用迭代器，避免一次性把整层读进内存） */
function bboxByScan(db, table, geomCol) {
  const stmt = db.prepare(
    `SELECT ${quoteIdent(geomCol)} AS g FROM ${quoteIdent(table)} WHERE ${quoteIdent(geomCol)} IS NOT NULL`,
  );
  const iterable = typeof stmt.iterate === 'function' ? stmt.iterate() : stmt.all();
  let bbox = null;
  for (const row of iterable) {
    try {
      const geom = decodeGpkgGeometry(row.g).geometry;
      bbox = extendBbox(bbox, geom);
    } catch {
      // 单个坏几何不影响 bbox 统计
    }
  }
  return bbox ?? undefined;
}

/** 把几何的所有 XY 坐标并入 bbox（原地扩展） */
function extendBbox(bbox, geom) {
  if (!geom) return bbox;
  if (geom.type === 'GeometryCollection') {
    for (const child of geom.geometries) bbox = extendBbox(bbox, child);
    return bbox;
  }
  const walk = (node) => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === 'number') {
      const [x, y] = node;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (!bbox) {
        bbox = [x, y, x, y];
        return;
      }
      if (x < bbox[0]) bbox[0] = x;
      if (y < bbox[1]) bbox[1] = y;
      if (x > bbox[2]) bbox[2] = x;
      if (y > bbox[3]) bbox[3] = y;
      return;
    }
    for (const child of node) walk(child);
  };
  walk(geom.coordinates);
  return bbox;
}

/* ============================== GPKG 几何 -> WKB ============================== */

/**
 * 解析 GPKG 几何 blob。
 * @returns {{geometry: object|null, srsId: number|null, envelope: number[]|null, version: number, empty: boolean}}
 */
function decodeGpkgGeometry(blob) {
  const bytes = toUint8(blob);
  if (!bytes || bytes.length === 0) {
    return { geometry: null, srsId: null, envelope: null, version: 0, empty: true };
  }
  if (bytes.length < 8) {
    throw new Error(`GPKG 几何 blob 太短：${bytes.length} 字节（至少需要 8 字节头部）`);
  }
  if (bytes[0] !== 0x47 || bytes[1] !== 0x50) {
    throw new Error(
      `GPKG 几何魔数错误：期望 'GP'，实际 0x${bytes[0].toString(16).padStart(2, '0')} 0x${bytes[1]
        .toString(16)
        .padStart(2, '0')}`,
    );
  }

  const version = bytes[2];
  const flags = bytes[3];
  const littleEndian = (flags & 0x01) === 0x01;
  const envelopeIndicator = (flags >> 1) & 0x07; // bits 1..3
  const emptyFlag = (flags & 0x10) === 0x10; // bit 4

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 4;
  const srsId = view.getInt32(pos, littleEndian); // 头部的 srs_id 也跟随 flags 字节序
  pos += 4;

  const envelopeSize = ENVELOPE_BYTES[envelopeIndicator] ?? 0;
  if (pos + envelopeSize > bytes.length) {
    throw new Error(`GPKG 几何 envelope 越界：需要 ${envelopeSize} 字节，只剩 ${bytes.length - pos} 字节`);
  }
  // envelope 只是索引用的包围盒，这里读出 XY 供调试，解析几何时直接跳过
  let envelope = null;
  if (envelopeSize >= 32) {
    envelope = [
      view.getFloat64(pos, littleEndian),
      view.getFloat64(pos + 8, littleEndian),
      view.getFloat64(pos + 16, littleEndian),
      view.getFloat64(pos + 24, littleEndian),
    ];
  }
  pos += envelopeSize;

  // empty 标记且后面没有 WKB：空几何
  if (emptyFlag && pos >= bytes.length) {
    return { geometry: null, srsId, envelope, version, empty: true };
  }

  const cursor = new WkbCursor(bytes);
  cursor.pos = pos;
  const geometry = readWkbGeometry(cursor, null);
  return { geometry, srsId, envelope, version, empty: false };
}

/* ============================== WKB 解析 ============================== */

/** 带边界检查的小端/大端 WKB 游标 */
class WkbCursor {
  constructor(bytes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = 0;
  }

  get remaining() {
    return this.bytes.length - this.pos;
  }

  ensure(size, what) {
    if (this.pos + size > this.bytes.length) {
      throw new Error(`WKB 数据不足：读取${what}需要 ${size} 字节，剩余 ${this.remaining} 字节`);
    }
  }

  uint8(what = '字节') {
    this.ensure(1, what);
    return this.bytes[this.pos++];
  }

  uint32(le, what = 'uint32') {
    this.ensure(4, what);
    const value = this.view.getUint32(this.pos, le);
    this.pos += 4;
    return value;
  }

  int32(le, what = 'int32') {
    this.ensure(4, what);
    const value = this.view.getInt32(this.pos, le);
    this.pos += 4;
    return value;
  }

  float64(le, what = 'double') {
    this.ensure(8, what);
    const value = this.view.getFloat64(this.pos, le);
    this.pos += 8;
    return value;
  }
}

/**
 * 递归读一个 WKB 几何。
 * @param {WkbCursor} c
 * @param {{hasZ:boolean, hasM:boolean}|null} inherit 父几何的维度（部分写入器只在 Multi* 外层声明 Z/M）
 * @returns {object|null} GeoJSON Geometry，空几何返回 null
 */
function readWkbGeometry(c, inherit) {
  const orderByte = c.uint8('WKB 字节序标记');
  if (orderByte !== 0 && orderByte !== 1) {
    throw new Error(`WKB 字节序标记非法：${orderByte}`);
  }
  const le = orderByte === 1;

  let code = c.uint32(le, 'WKB 类型码');
  const rawCode = code;
  let dimsDeclared = false;
  let hasZ = false;
  let hasM = false;

  // EWKB 高位标志（按高到低依次剥离）
  if (code >= EWKB_Z) {
    hasZ = true;
    dimsDeclared = true;
    code -= EWKB_Z;
  }
  if (code >= EWKB_M) {
    hasM = true;
    dimsDeclared = true;
    code -= EWKB_M;
  }
  if (code >= EWKB_SRID) {
    dimsDeclared = true;
    code -= EWKB_SRID;
    c.int32(le, 'EWKB SRID'); // SRID 值本身不用，只需跳过 4 字节
  }

  // ISO WKB 维度变体：1000+ / 2000+ / 3000+
  if (code >= 3000 && code < 4000) {
    hasZ = true;
    hasM = true;
    dimsDeclared = true;
    code -= 3000;
  } else if (code >= 2000 && code < 3000) {
    hasM = true;
    dimsDeclared = true;
    code -= 2000;
  } else if (code >= 1000 && code < 2000) {
    hasZ = true;
    dimsDeclared = true;
    code -= 1000;
  }

  const z = dimsDeclared ? hasZ : Boolean(inherit?.hasZ);
  const m = dimsDeclared ? hasM : Boolean(inherit?.hasM);
  const child = { hasZ: z, hasM: m };

  switch (code) {
    case 1: {
      const point = readPosition(c, le, z, m);
      return point ? { type: 'Point', coordinates: point } : null;
    }
    case 2: {
      const n = c.uint32(le, 'LineString 点数');
      const coords = readPositions(c, le, z, m, n);
      return coords.length ? { type: 'LineString', coordinates: coords } : null;
    }
    case 3: {
      const ringCount = c.uint32(le, 'Polygon 环数');
      const rings = [];
      for (let i = 0; i < ringCount; i += 1) {
        const n = c.uint32(le, `第 ${i} 环点数`);
        const ring = readPositions(c, le, z, m, n);
        if (ring.length) rings.push(ring);
      }
      return rings.length ? { type: 'Polygon', coordinates: rings } : null;
    }
    case 4: {
      const n = c.uint32(le, 'MultiPoint 数量');
      const coords = [];
      for (let i = 0; i < n; i += 1) {
        const g = readWkbGeometry(c, child);
        if (g && g.type === 'Point') coords.push(g.coordinates);
      }
      return coords.length ? { type: 'MultiPoint', coordinates: coords } : null;
    }
    case 5: {
      const n = c.uint32(le, 'MultiLineString 数量');
      const lines = [];
      for (let i = 0; i < n; i += 1) {
        const g = readWkbGeometry(c, child);
        if (g && g.type === 'LineString') lines.push(g.coordinates);
      }
      return lines.length ? { type: 'MultiLineString', coordinates: lines } : null;
    }
    case 6: {
      const n = c.uint32(le, 'MultiPolygon 数量');
      const polygons = [];
      for (let i = 0; i < n; i += 1) {
        const g = readWkbGeometry(c, child);
        if (g && g.type === 'Polygon') polygons.push(g.coordinates);
      }
      return polygons.length ? { type: 'MultiPolygon', coordinates: polygons } : null;
    }
    case 7: {
      const n = c.uint32(le, 'GeometryCollection 数量');
      const geometries = [];
      for (let i = 0; i < n; i += 1) {
        const g = readWkbGeometry(c, child);
        if (g) geometries.push(g);
      }
      return geometries.length ? { type: 'GeometryCollection', geometries } : null;
    }
    default: {
      const known = WKB_TYPE_NAMES[code] ?? '未知';
      throw new Error(`不支持的 WKB 几何类型码：${code}（原始类型码 ${rawCode}，${known}）`);
    }
  }
}

/** 读一个坐标：Z / M 分量必须消费掉（否则后续错位），但只返回 [x, y]；NaN 坐标返回 null */
function readPosition(c, le, hasZ, hasM) {
  const x = c.float64(le, 'X 坐标');
  const y = c.float64(le, 'Y 坐标');
  if (hasZ) c.float64(le, 'Z 坐标');
  if (hasM) c.float64(le, 'M 坐标');
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
}

/** 读 n 个坐标，丢弃非有限坐标（例如空点里的 NaN） */
function readPositions(c, le, hasZ, hasM, n) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const p = readPosition(c, le, hasZ, hasM);
    if (p) out.push(p);
  }
  return out;
}

/* ============================== 属性值处理 ============================== */

/** SQLite 原生值 -> 可 JSON 序列化的属性值（BLOB 折叠成摘要字符串） */
function toPropertyValue(value) {
  if (value === null || value === undefined) return null;
  const bytes = toUint8(value);
  if (bytes) return `<blob ${bytes.length} bytes>`;
  if (typeof value === 'bigint') {
    const asNumber = Number(value);
    return Number.isSafeInteger(asNumber) ? asNumber : value.toString();
  }
  if (typeof value === 'object') return String(value);
  return value;
}

/** 把 Buffer / Uint8Array / ArrayBuffer / 其它视图统一成 Uint8Array（非二进制返回 null） */
function toUint8(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}

/* ============================== 杂项工具 ============================== */

/** 双引号转义标识符（表名 / 列名），防注入 */
function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/** limit 归一化：undefined -> 默认值；<=0 -> 不限制（Infinity） */
function normalizeLimit(limit) {
  if (limit === undefined || limit === null) return DEFAULT_LIMIT;
  const n = Number(limit);
  if (!Number.isFinite(n)) return DEFAULT_LIMIT;
  if (n < 1) return Infinity;
  return Math.floor(n);
}

/** 数值或 null（用于 SQLite 可能返回 null 的整型字段） */
function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
