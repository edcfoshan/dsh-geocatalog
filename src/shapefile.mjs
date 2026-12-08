/**
 * shapefile.mjs — ESRI Shapefile 读取器（零第三方依赖，仅用 node: 内置模块）
 *
 * 读取一组同名文件：
 *   xxx.shp  几何（必需）
 *   xxx.dbf  属性表（可选）
 *   xxx.prj  坐标系 WKT（可选）
 *   xxx.cpg  字符编码声明（可选）
 * 输出标准 GeoJSON FeatureCollection。
 *
 * 关键实现约定：
 * - 记录推进严格按记录头里的 contentLength（16-bit word）计算，
 *   因此 PointZ / PolyLineZ / PolygonZ / MultiPointZ / *M 记录尾部附加的
 *   Z、M 数据会被自然跳过，不会导致后续记录错位。
 * - Polygon 环方向遵循 Shapefile 规范：外环顺时针（有符号面积为负）、
 *   洞逆时针（有符号面积为正）。洞按「点是否在环内」归到面积最小且包含它的外环，
 *   因此外环乱序出现也能正确组装。
 * - 单条记录解析失败只记 warning 并跳过，不影响整个文件。
 */

import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';

/* ------------------------------------------------------------------ */
/* 常量                                                               */
/* ------------------------------------------------------------------ */

const SHP_MAGIC = 9994;
const SHP_HEADER_BYTES = 100;

/** Shapefile 几何类型编号 */
const SHAPE = {
  NULL: 0,
  POINT: 1,
  POLYLINE: 3,
  POLYGON: 5,
  MULTIPOINT: 8,
  POINT_Z: 11,
  POLYLINE_Z: 13,
  POLYGON_Z: 15,
  MULTIPOINT_Z: 18,
  POINT_M: 21,
  POLYLINE_M: 23,
  POLYGON_M: 25,
  MULTIPOINT_M: 28,
  MULTIPATCH: 31,
};

const POINT_TYPES = new Set([SHAPE.POINT, SHAPE.POINT_Z, SHAPE.POINT_M]);
const POLYLINE_TYPES = new Set([SHAPE.POLYLINE, SHAPE.POLYLINE_Z, SHAPE.POLYLINE_M]);
const POLYGON_TYPES = new Set([SHAPE.POLYGON, SHAPE.POLYGON_Z, SHAPE.POLYGON_M]);
const MULTIPOINT_TYPES = new Set([SHAPE.MULTIPOINT, SHAPE.MULTIPOINT_Z, SHAPE.MULTIPOINT_M]);

/* ------------------------------------------------------------------ */
/* 对外 API                                                           */
/* ------------------------------------------------------------------ */

/**
 * 判断一个路径是否指向一个 shapefile 组（同名 .shp 存在）。
 * 传入 .shp / .dbf / .prj / 无扩展名的基名都可以。
 * 不抛异常：任何读取失败都返回 false。
 */
export function isShapefile(filePath) {
  if (!filePath) return false;
  try {
    const resolved = resolveShpPath(filePath);
    if (!resolved) return false;
    return fs.statSync(resolved).isFile();
  } catch {
    return false;
  }
}

/**
 * 读取整个 shapefile。
 * @param {string} shpPath .shp 路径（也接受同名基名 / .dbf 路径）
 * @returns {{type:'FeatureCollection', features:Array, crs?:object, encoding:string, warnings:string[]}}
 */
export function readShapefile(shpPath) {
  const shpFile = resolveShpPath(shpPath);
  if (!shpFile) throw new Error(`找不到 shapefile：${shpPath}`);

  const file = fs.readFileSync(shpFile);
  const warnings = [];

  if (file.length < SHP_HEADER_BYTES) {
    throw new Error(`shapefile 文件头不足 ${SHP_HEADER_BYTES} 字节：${shpFile}`);
  }

  const header = parseShpHeader(file);
  const end = Math.min(header.fileBytes, file.length);
  if (header.fileBytes > file.length) {
    warnings.push(
      `文件头声明长度 ${header.fileBytes} 字节，实际只有 ${file.length} 字节，按实际长度解析`,
    );
  }

  /* ---------------- 属性表 ---------------- */
  let attrRows = [];
  let encoding = 'utf-8';
  const dbfFile = findSibling(shpFile, ['.dbf']);
  if (dbfFile) {
    const dbf = readDbfInternal(dbfFile);
    attrRows = dbf.rows;
    encoding = dbf.encoding;
    warnings.push(...dbf.warnings);
  } else {
    warnings.push('缺少同名 .dbf 文件，要素将不含属性');
  }

  /* ---------------- 坐标系 ---------------- */
  let crs;
  const prjFile = findSibling(shpFile, ['.prj']);
  if (prjFile) {
    const prj = parsePrj(fs.readFileSync(prjFile));
    crs = prj.crs;
    warnings.push(...prj.warnings);
  } else {
    warnings.push('缺少同名 .prj 文件，坐标系未知');
  }

  /* ---------------- 逐条记录 ---------------- */
  const features = [];
  let offset = SHP_HEADER_BYTES;
  let index = 0;

  while (offset + 8 <= end) {
    const recordNumber = file.readInt32BE(offset);
    const contentWords = file.readInt32BE(offset + 4);
    const contentLen = contentWords * 2;
    const contentStart = offset + 8;

    if (contentWords < 0 || contentStart + contentLen > end) {
      warnings.push(`记录 #${recordNumber} 的内容长度越界，停止解析`);
      break;
    }

    const content = file.subarray(contentStart, contentStart + contentLen);
    const row = attrRows[index];

    try {
      const geometry = parseShpGeometry(content);
      if (row && row.deleted) {
        warnings.push(`记录 #${recordNumber} 的 DBF 属性被标记为删除，仍保留几何`);
      }
      features.push({
        type: 'Feature',
        geometry,
        properties: row ? row.values : {},
      });
    } catch (err) {
      warnings.push(`记录 #${recordNumber} 解析失败：${err && err.message ? err.message : err}`);
    }

    index += 1;
    offset = contentStart + contentLen;
  }

  if (index > 0 && attrRows.length > index) {
    warnings.push(`DBF 记录数（${attrRows.length}）多于几何记录数（${index}）`);
  }

  const out = { type: 'FeatureCollection', features, encoding, warnings };
  if (crs) out.crs = crs;
  return out;
}

/**
 * 只读 DBF 属性表（供属性治理使用），已删除记录会被跳过。
 * @param {string} dbfPath .dbf 路径（也接受同名基名 / .shp 路径）
 * @returns {{fields:Array<{name:string,type:string,length:number,decimals:number}>, records:Array<object>, encoding:string}}
 */
export function readDbf(dbfPath) {
  const internal = readDbfInternal(dbfPath);
  const records = internal.rows.filter((r) => !r.deleted).map((r) => r.values);
  return { fields: internal.fields, records, encoding: internal.encoding };
}

/* ------------------------------------------------------------------ */
/* 路径与附属文件                                                      */
/* ------------------------------------------------------------------ */

/** 把任意同组路径解析成真实存在的 .shp 路径，找不到返回空串 */
function resolveShpPath(filePath) {
  const p = path.resolve(String(filePath));
  const ext = path.extname(p).toLowerCase();
  const candidates = [];
  if (ext === '.shp') {
    candidates.push(p);
  } else if (ext) {
    candidates.push(p.slice(0, p.length - ext.length) + '.shp');
  } else {
    candidates.push(p + '.shp');
  }

  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      /* 继续尝试下一个候选 */
    }
  }

  // 大小写不敏感兜底（跨平台复制过的数据常见 .SHP 大写）
  const dir = path.dirname(candidates[0]);
  const base = path.basename(candidates[0], path.extname(candidates[0]));
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name.toLowerCase() === `${base}.shp`.toLowerCase()) {
        return path.join(dir, name);
      }
    }
  } catch {
    /* 目录不可读 */
  }
  return '';
}

/** 在 .shp 旁边找同名附属文件（扩展名大小写不敏感） */
function findSibling(filePath, exts) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath, path.extname(filePath));

  for (const ext of exts) {
    const candidate = path.join(dir, base + ext);
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      /* 继续 */
    }
  }

  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return '';
  }
  const lowerBase = base.toLowerCase();
  for (const name of names) {
    const ext = path.extname(name);
    if (!ext) continue;
    if (!exts.some((e) => e.toLowerCase() === ext.toLowerCase())) continue;
    if (name.slice(0, name.length - ext.length).toLowerCase() !== lowerBase) continue;
    return path.join(dir, name);
  }
  return '';
}

/** 解析出真实存在的 dbf 路径（找不到返回空串） */
function resolveDbfPath(filePath) {
  const p = path.resolve(String(filePath));
  try {
    if (fs.statSync(p).isFile()) return p;
  } catch {
    /* 继续 */
  }
  const swapped = p.slice(0, p.length - path.extname(p).length) + '.dbf';
  try {
    if (fs.statSync(swapped).isFile()) return swapped;
  } catch {
    /* 继续 */
  }
  return findSibling(p, ['.dbf']);
}

/* ------------------------------------------------------------------ */
/* .shp 文件头与几何                                                  */
/* ------------------------------------------------------------------ */

/** 解析 100 字节文件头（magic/长度为大端，其余为小端） */
function parseShpHeader(buf) {
  const magic = buf.readInt32BE(0);
  if (magic !== SHP_MAGIC) {
    throw new Error(`不是合法的 shapefile（magic=${magic}，期望 ${SHP_MAGIC}）`);
  }
  const fileWords = buf.readInt32BE(24);
  const version = buf.readInt32LE(28);
  const shapeType = buf.readInt32LE(32);
  const bbox = {
    xmin: buf.readDoubleLE(36),
    ymin: buf.readDoubleLE(44),
    xmax: buf.readDoubleLE(52),
    ymax: buf.readDoubleLE(60),
  };
  return {
    version,
    shapeType,
    bbox,
    // 文件长度单位是 16-bit word，乘以 2 得到字节数
    fileBytes: fileWords > 0 ? fileWords * 2 : buf.length,
  };
}

/** 解析一条记录的内容（content 从 shapeType 开始） */
function parseShpGeometry(content) {
  if (content.length < 4) throw new Error('记录内容不足 4 字节');
  const shapeType = content.readInt32LE(0);

  if (shapeType === SHAPE.NULL) return null;
  if (POINT_TYPES.has(shapeType)) return readPointGeometry(content);
  if (POLYLINE_TYPES.has(shapeType)) return readPolylineGeometry(content);
  if (POLYGON_TYPES.has(shapeType)) return readPolygonGeometry(content);
  if (MULTIPOINT_TYPES.has(shapeType)) return readMultiPointGeometry(content);
  if (shapeType === SHAPE.MULTIPATCH) throw new Error('暂不支持 Multipatch(31) 几何');
  throw new Error(`未知的 shape 类型 ${shapeType}`);
}

/** Point / PointZ / PointM → Point（只取 x/y） */
function readPointGeometry(content) {
  if (content.length < 20) throw new Error('Point 记录不足 20 字节');
  return {
    type: 'Point',
    coordinates: [content.readDoubleLE(4), content.readDoubleLE(12)],
  };
}

/**
 * 读取 PolyLine / Polygon 的 parts 与 points。
 * 布局：type(4) bbox(32) numParts(4) numPoints(4) parts(4*n) points(16*n)
 * Z/M 尾巴不读，靠记录长度跳过。
 */
function readParts(content) {
  if (content.length < 44) throw new Error('记录内容不足 44 字节');
  const numParts = content.readInt32LE(36);
  const numPoints = content.readInt32LE(40);
  if (numParts < 0 || numPoints < 0) throw new Error('parts/points 数量为负');
  if (numParts > 1e7 || numPoints > 1e8) throw new Error('parts/points 数量异常');

  const partsStart = 44;
  const pointsStart = partsStart + numParts * 4;
  const need = pointsStart + numPoints * 16;
  if (need > content.length) {
    throw new Error(`记录内容被截断（需要 ${need} 字节，实际 ${content.length} 字节）`);
  }

  const starts = [];
  for (let i = 0; i < numParts; i++) starts.push(content.readInt32LE(partsStart + i * 4));

  const parts = [];
  for (let i = 0; i < numParts; i++) {
    const start = starts[i];
    const stop = i + 1 < numParts ? starts[i + 1] : numPoints;
    if (start < 0 || start > numPoints || stop < start || stop > numPoints) {
      throw new Error(`part 索引非法（${start}..${stop}，共 ${numPoints} 点）`);
    }
    const coords = [];
    for (let j = start; j < stop; j++) {
      coords.push([
        content.readDoubleLE(pointsStart + j * 16),
        content.readDoubleLE(pointsStart + j * 16 + 8),
      ]);
    }
    parts.push(coords);
  }
  return parts;
}

/** PolyLine / PolyLineZ / PolyLineM → LineString 或 MultiLineString */
function readPolylineGeometry(content) {
  const parts = readParts(content).filter((p) => p.length >= 2);
  if (parts.length === 0) return null;
  if (parts.length === 1) return { type: 'LineString', coordinates: parts[0] };
  return { type: 'MultiLineString', coordinates: parts };
}

/** MultiPoint / MultiPointZ / MultiPointM → MultiPoint */
function readMultiPointGeometry(content) {
  if (content.length < 40) throw new Error('MultiPoint 记录不足 40 字节');
  const numPoints = content.readInt32LE(36);
  if (numPoints < 0 || numPoints > 1e8) throw new Error('points 数量异常');
  const pointsStart = 40;
  if (pointsStart + numPoints * 16 > content.length) {
    throw new Error('MultiPoint 记录内容被截断');
  }
  const coords = [];
  for (let i = 0; i < numPoints; i++) {
    coords.push([
      content.readDoubleLE(pointsStart + i * 16),
      content.readDoubleLE(pointsStart + i * 16 + 8),
    ]);
  }
  if (coords.length === 0) return null;
  return { type: 'MultiPoint', coordinates: coords };
}

/* ------------------------------------------------------------------ */
/* Polygon 环组装                                                      */
/* ------------------------------------------------------------------ */

/** 环的有符号面积（正 = 逆时针，负 = 顺时针），未闭合环按闭合处理 */
function signedRingArea(ring) {
  let sum = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

/** 确保环首尾闭合（GeoJSON 要求） */
function closeRing(ring) {
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, [first[0], first[1]]];
}

/** 射线法：点是否在环内 */
function pointInRing(point, ring) {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * 把一组环组装成 Polygon / MultiPolygon。
 * 规则：有符号面积为负 = 外环，为正 = 洞；洞归入包含它的最小面积外环。
 * 若所有环方向一致（脏数据），退化为按嵌套深度判定外环/洞。
 */
function assemblePolygon(rings) {
  const entries = [];
  for (const raw of rings) {
    if (!raw || raw.length < 4) continue; // 少于 4 点（含闭合点）不是合法环
    const ring = closeRing(raw);
    const area = signedRingArea(ring);
    if (!Number.isFinite(area)) continue;
    if (Math.abs(area) < 1e-14) {
      // 退化环（面积为 0）：先当作外环，避免丢数据
      entries.push({ ring, area: 0, isOuter: true, degenerate: true });
      continue;
    }
    entries.push({ ring, area: Math.abs(area), isOuter: area < 0, degenerate: false });
  }
  if (entries.length === 0) return null;

  let outers = entries.filter((e) => e.isOuter);
  let holes = entries.filter((e) => !e.isOuter);

  // 兜底：全部同向时按嵌套深度重新分类
  if (outers.length === 0) {
    const sorted = [...entries].sort((a, b) => b.area - a.area);
    for (const item of sorted) {
      let depth = 0;
      for (const other of sorted) {
        if (other === item) continue;
        if (other.area <= item.area) continue;
        if (pointInRing(item.ring[0], other.ring)) depth += 1;
      }
      item.isOuter = depth % 2 === 0;
    }
    outers = sorted.filter((e) => e.isOuter);
    holes = sorted.filter((e) => !e.isOuter);
    if (outers.length === 0 && holes.length > 0) {
      outers = [holes.shift()];
    }
  }

  const polygons = outers.map((o) => ({
    outer: o.ring,
    area: o.area > 0 ? o.area : Math.abs(signedRingArea(o.ring)),
    holes: [],
  }));

  for (const hole of holes) {
    let target = null;
    for (const poly of polygons) {
      if (!pointInRing(hole.ring[0], poly.outer)) continue;
      if (!target || poly.area < target.area) target = poly;
    }
    if (target) {
      target.holes.push(hole.ring);
    } else {
      // 没有外环包含它：提升为独立外环，保证几何不丢失
      polygons.push({ outer: hole.ring, area: hole.area, holes: [] });
    }
  }

  if (polygons.length === 0) return null;
  if (polygons.length === 1) {
    return { type: 'Polygon', coordinates: [polygons[0].outer, ...polygons[0].holes] };
  }
  return {
    type: 'MultiPolygon',
    coordinates: polygons.map((p) => [p.outer, ...p.holes]),
  };
}

/** Polygon / PolygonZ / PolygonM → Polygon 或 MultiPolygon */
function readPolygonGeometry(content) {
  const rings = readParts(content);
  return assemblePolygon(rings);
}

/* ------------------------------------------------------------------ */
/* 编码处理                                                           */
/* ------------------------------------------------------------------ */

/** 读取 .cpg 并归一化成 TextDecoder 可用的标签 */
function readCpg(filePath) {
  try {
    const raw = fs.readFileSync(filePath);
    return normalizeEncodingLabel(raw.toString('utf8'));
  } catch {
    return '';
  }
}

/** 把 "936" / "GBK" / "ANSI 936" / "UTF-8" / "ANSI 1252" 等归一化 */
function normalizeEncodingLabel(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '').trim();
  if (!text) return '';
  const low = text.toLowerCase();

  if (/utf[-_ ]?8|65001/.test(low)) return 'utf-8';

  const num = /(\d{3,5})/.exec(low);
  if (num) {
    const code = num[1];
    if (code === '936' || code === '20936' || code === '54936') return 'gbk';
    if (code === '950') return 'big5';
    if (code === '932') return 'shift_jis';
    if (code === '949') return 'euc-kr';
    if (code === '65001') return 'utf-8';
    if (/^125[0-8]$/.test(code) || code === '874') return `windows-${code}`;
    if (code === '28591' || code === '88591') return 'latin1';
  }

  if (/gbk|gb2312|gb18030|cp936|chinese/.test(low)) return 'gbk';
  if (/big5/.test(low)) return 'big5';
  if (/shift[-_ ]?jis|sjis/.test(low)) return 'shift_jis';
  if (/euc[-_ ]?kr/.test(low)) return 'euc-kr';
  if (/latin[-_ ]?1|iso[-_ ]?8859[-_ ]?1/.test(low)) return 'latin1';
  if (/ansi|1252/.test(low)) return 'windows-1252';
  return text;
}

/**
 * 构造解码链：cpg 声明优先 → UTF-8 → GBK → GB18030 → latin1。
 * 使用 fatal:true 严格解码，失败即换下一个，因此 cpg 写错也不会读出乱码。
 */
function createDecoderChain(preferredLabel) {
  const labels = [];
  const add = (label) => {
    if (label && !labels.includes(label)) labels.push(label);
  };
  add(preferredLabel);
  add('utf-8');
  add('gbk');
  add('gb18030');

  const entries = [];
  for (const label of labels) {
    try {
      entries.push({ label, decoder: new TextDecoder(label, { fatal: true }) });
    } catch {
      /* 当前运行时 ICU 不支持该标签，跳过 */
    }
  }
  if (entries.length === 0) {
    entries.push({ label: 'latin1', decoder: new TextDecoder('latin1') });
  }

  return {
    labels,
    decode(bytes) {
      for (const entry of entries) {
        try {
          return { text: entry.decoder.decode(bytes), encoding: entry.label };
        } catch {
          /* 严格解码失败，尝试下一个 */
        }
      }
      return { text: Buffer.from(bytes).toString('latin1'), encoding: 'latin1' };
    },
  };
}

/* ------------------------------------------------------------------ */
/* .dbf 解析                                                          */
/* ------------------------------------------------------------------ */

/** 读取 DBF 全部内容（含删除标记），供 readDbf 与 readShapefile 共用 */
function readDbfInternal(dbfPath) {
  const file = resolveDbfPath(dbfPath);
  if (!file) throw new Error(`找不到 DBF 文件：${dbfPath}`);

  const buf = fs.readFileSync(file);
  const warnings = [];
  if (buf.length < 32) throw new Error(`DBF 文件头不足 32 字节：${file}`);

  const recordCount = buf.readUInt32LE(4);
  const headerLength = buf.readUInt16LE(8);
  const recordLength = buf.readUInt16LE(10);
  if (headerLength < 33 || headerLength > buf.length) {
    throw new Error(`DBF 头部长度非法（${headerLength}）`);
  }
  if (recordLength < 1) throw new Error(`DBF 记录长度非法（${recordLength}）`);

  /* ---- 字段描述符 ---- */
  const fields = [];
  let off = 32;
  while (off + 32 <= headerLength && buf[off] !== 0x0d) {
    const name = readFieldName(buf, off) || `FIELD${fields.length + 1}`;
    const type = String.fromCharCode(buf[off + 11] || 0x20).toUpperCase();
    const length = buf[off + 16];
    const decimals = buf[off + 17];
    fields.push({ name, type, length, decimals });
    off += 32;
  }
  if (off >= headerLength || buf[off] !== 0x0d) {
    warnings.push('DBF 字段描述符缺少 0x0D 终止符，按头部长度截断');
  }
  if (fields.length === 0) warnings.push('DBF 未声明任何字段');

  /* ---- 编码 ---- */
  const cpgFile = findSibling(file, ['.cpg']);
  const cpgLabel = cpgFile ? readCpg(cpgFile) : '';
  const decoder = createDecoderChain(cpgLabel);
  let detected = '';
  let detectedHigh = ''; // 首个含非 ASCII 字节的字段实际使用的编码，优先级更高

  /* ---- 记录 ---- */
  const dataStart = headerLength;
  const available = Math.floor((buf.length - dataStart) / recordLength);
  if (recordCount > available) {
    warnings.push(`DBF 声明 ${recordCount} 条记录，实际只能读到 ${available} 条`);
  }
  const total = Math.min(recordCount, available);

  const rows = [];
  for (let r = 0; r < total; r++) {
    const recStart = dataStart + r * recordLength;
    const recEnd = recStart + recordLength;
    const deleted = buf[recStart] === 0x2a; // '*'
    const values = {};
    let pos = recStart + 1;

    for (const field of fields) {
      const sliceEnd = Math.min(pos + field.length, recEnd);
      const bytes = buf.subarray(pos, sliceEnd);
      pos += field.length;
      values[field.name] = parseFieldValue(field, bytes, decoder, (enc, hasHigh) => {
        if (!detected) detected = enc;
        if (hasHigh && !detectedHigh) detectedHigh = enc;
      });
    }
    rows.push({ deleted, values });
  }

  const encoding = detectedHigh || detected || cpgLabel || 'utf-8';
  return { fields, rows, encoding, warnings };
}

/** DBF 字段名：11 字节、以 0 结尾 */
function readFieldName(buf, off) {
  let s = '';
  for (let i = 0; i < 11; i++) {
    const b = buf[off + i];
    if (b === 0) break;
    s += String.fromCharCode(b);
  }
  return s.trim();
}

/**
 * 解码一段字节并回报实际使用的编码。
 * hasHigh 标记这段字节是否含非 ASCII，用来在 cpg 声明错误时选出真正的编码。
 */
function decodeText(bytes, decoder, onEncoding) {
  const decoded = decoder.decode(bytes);
  if (onEncoding) onEncoding(decoded.encoding, hasHighByte(bytes));
  return decoded.text;
}

/** 字节序列里是否含非 ASCII 字节 */
function hasHighByte(bytes) {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] > 0x7f) return true;
  }
  return false;
}

/** 逐字段解析值；类型见 DBF 规范 */
function parseFieldValue(field, bytes, decoder, onEncoding) {
  const len = bytes.length;
  if (len === 0) return field.type === 'C' ? '' : null;

  switch (field.type) {
    case 'C': {
      // 字符型：按编码解码，去掉尾部空格与填充的 0
      return decodeText(bytes, decoder, onEncoding).replace(/\0/g, '').trim();
    }
    case 'N':
    case 'F': {
      // 数值/浮点：全空格表示空值，返回 null 而不是 0
      const text = asciiTrim(bytes);
      if (!text) return null;
      if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) return null;
      const num = Number(text);
      return Number.isFinite(num) ? num : null;
    }
    case 'L': {
      // 逻辑型
      const text = asciiTrim(bytes).toUpperCase();
      if (text === 'Y' || text === 'T') return true;
      if (text === 'N' || text === 'F') return false;
      return null;
    }
    case 'D': {
      // 日期型 YYYYMMDD → "YYYY-MM-DD"
      const text = asciiTrim(bytes);
      if (!/^\d{8}$/.test(text)) return null;
      return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
    }
    case 'M': {
      // 备注型：需要同名 .dbt/.fpt 才能取正文，这里只返回原始文本
      const text = decodeText(bytes, decoder, onEncoding).replace(/\0/g, '').trim();
      return text || null;
    }
    case 'I':
    case '+': {
      // 4 字节小端整数；二进制字段用空格表示空值（0 是合法值）
      if (len < 4) return null;
      if (isAllSpaces(bytes)) return null;
      return bytes.readInt32LE(0);
    }
    case 'B':
    case 'O': {
      // 8 字节小端 double
      if (len < 8) return null;
      if (isAllSpaces(bytes)) return null;
      const num = bytes.readDoubleLE(0);
      return Number.isFinite(num) ? num : null;
    }
    case 'Y': {
      // 货币：8 字节整数 / 10000
      if (len < 8) return null;
      if (isAllSpaces(bytes)) return null;
      try {
        return Number(bytes.readBigInt64LE(0)) / 10000;
      } catch {
        return null;
      }
    }
    case 'T':
    case '@': {
      // 日期时间：二进制为 儒略日(4 LE) + 毫秒(4 LE)，也兼容 YYYYMMDD 文本
      const text = asciiTrim(bytes);
      if (/^\d{8}$/.test(text)) {
        return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
      }
      if (len < 8) return null;
      const julianDay = bytes.readInt32LE(0);
      const msOfDay = bytes.readInt32LE(4);
      if (julianDay <= 0) return null; // 全零表示未设置
      const epochMs = (julianDay - 2440588) * 86400000 + msOfDay;
      if (!Number.isFinite(epochMs)) return null;
      const date = new Date(epochMs);
      if (Number.isNaN(date.getTime())) return null;
      return date.toISOString();
    }
    default: {
      // 未知类型按文本处理，保留原始内容
      return decodeText(bytes, decoder, onEncoding).replace(/\0/g, '').trim() || null;
    }
  }
}

/** 按字节转 ASCII 文本并去掉填充空格 */
function asciiTrim(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s.replace(/\0/g, ' ').trim();
}

/** 字段是否全为空格填充（二进制字段的空值约定） */
function isAllSpaces(bytes) {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0x20) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* .prj 解析                                                          */
/* ------------------------------------------------------------------ */

/**
 * 提取 WKT 里的 EPSG 代码。
 * WKT1 用 AUTHORITY["EPSG","4326"]，WKT2 用 ID["EPSG",4326]；
 * Esri 导出的 WKT 常常写成不带引号的 AUTHORITY["EPSG",3857]。
 * 优先取最外层节点（括号深度 1）的 AUTHORITY，避免把 PROJCS 内嵌 GEOGCS 的 4326 当成投影代码。
 */
function extractEpsg(wkt) {
  const patterns = [
    /^AUTHORITY\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]/i,
    /^ID\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]/i,
  ];
  const topLevel = [];
  const anyLevel = [];
  let depth = 0;
  let inQuote = false;

  for (let i = 0; i < wkt.length; i++) {
    const ch = wkt[i];
    if (ch === '"') {
      inQuote = !inQuote;
      continue;
    }
    if (inQuote) continue;
    if (ch === '[') {
      depth += 1;
      continue;
    }
    if (ch === ']') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (ch !== 'A' && ch !== 'I') continue;
    const rest = wkt.slice(i, i + 80);
    for (const re of patterns) {
      const m = re.exec(rest);
      if (!m) continue;
      anyLevel.push(m[1]);
      if (depth === 1) topLevel.push(m[1]);
      break;
    }
  }

  return {
    top: topLevel.length > 0 ? topLevel[topLevel.length - 1] : '',
    any: anyLevel.length > 0 ? anyLevel[anyLevel.length - 1] : '',
  };
}

/** 解析 .prj 的 WKT，返回 { crs, warnings } */
function parsePrj(buf) {
  const warnings = [];
  const wkt = buf.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!wkt) {
    warnings.push('.prj 文件为空，坐标系未知');
    return { crs: undefined, warnings };
  }

  const isProjected = /\b(PROJCS|PROJCRS)\b/i.test(wkt);
  const epsg = extractEpsg(wkt);

  if (isProjected) {
    // 只认最外层 PROJCS 自己的 AUTHORITY，避免误用内嵌 GEOGCS 的 4326
    if (epsg.top) {
      return { crs: { type: 'name', properties: { name: `EPSG:${epsg.top}` } }, warnings };
    }
    warnings.push('投影坐标系未转换，需要重投影（WKT 中未找到 EPSG 代码）');
    return {
      crs: { type: 'name', properties: { name: wkt.slice(0, 120) } },
      warnings,
    };
  }

  if (/\b(GEOGCS|GEOGCRS)\b/i.test(wkt)) {
    return {
      crs: { type: 'name', properties: { name: `EPSG:${epsg.top || epsg.any || '4326'}` } },
      warnings,
    };
  }

  warnings.push('无法识别的 .prj 内容，坐标系未知');
  return { crs: undefined, warnings };
}
