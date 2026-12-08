/**
 * test-shapefile.mjs — src/shapefile.mjs 的自测脚本
 *
 * 完全用手写的二进制构造最小 Shapefile：
 *   1) PointZ 图层 × 3（验证 Point 坐标、Z/M 跳过、DBF 属性）
 *   2) PolygonZ 图层 × 3（外环 + 洞、Null shape、外环乱序 + 洞归属）
 *   3) PolyLineZ × 2 / MultiPointZ / PointM（验证多 part 与 Z/M 跳过）
 * 再用 readShapefile / readDbf 读回并逐项断言。
 *
 * 运行：node scripts/test-shapefile.mjs
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { isShapefile, readDbf, readShapefile } from '../src/shapefile.mjs';

/* ------------------------------------------------------------------ */
/* 断言器                                                             */
/* ------------------------------------------------------------------ */

let passed = 0;
const failures = [];

function assert(name, cond, detail) {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✗ ${name}${detail === undefined ? '' : `  → ${detail}`}`);
  }
}

function assertEqual(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  assert(name, a === e, `实际 ${a}，期望 ${e}`);
}

function assertClose(name, actual, expected, eps = 1e-9) {
  assert(
    name,
    typeof actual === 'number' && Math.abs(actual - expected) <= eps,
    `实际 ${actual}，期望 ${expected}`,
  );
}

/* ------------------------------------------------------------------ */
/* GBK 编码器（测试用）：用 TextDecoder('gbk') 反查字节，避免硬编码错误 */
/* ------------------------------------------------------------------ */

const gbkCache = new Map();

function gbkBytes(str) {
  const missing = new Set();
  for (const ch of str) {
    if (ch.codePointAt(0) >= 0x80 && !gbkCache.has(ch)) missing.add(ch);
  }
  if (missing.size > 0) {
    const decoder = new TextDecoder('gbk');
    outer: for (let hi = 0x81; hi <= 0xfe; hi++) {
      for (let lo = 0x40; lo <= 0xfe; lo++) {
        const pair = Buffer.from([hi, lo]);
        let ch;
        try {
          ch = decoder.decode(pair);
        } catch {
          continue;
        }
        if (ch.length === 1 && missing.has(ch)) {
          gbkCache.set(ch, pair);
          missing.delete(ch);
          if (missing.size === 0) break outer;
        }
      }
    }
  }
  const bytes = [];
  for (const ch of str) {
    const code = ch.codePointAt(0);
    if (code < 0x80) {
      bytes.push(code);
      continue;
    }
    const pair = gbkCache.get(ch);
    if (pair) bytes.push(pair[0], pair[1]);
    else bytes.push(0x3f); // '?'
  }
  return Buffer.from(bytes);
}

/* ------------------------------------------------------------------ */
/* .shp 构造函数                                                       */
/* ------------------------------------------------------------------ */

function buildShp(shapeType, contents, bbox) {
  let bodyLen = 0;
  for (const c of contents) bodyLen += 8 + c.length;
  const buf = Buffer.alloc(100 + bodyLen);

  buf.writeInt32BE(9994, 0); // magic（大端）
  buf.writeInt32BE((100 + bodyLen) / 2, 24); // 文件长度，单位 16-bit word（大端）
  buf.writeInt32LE(1000, 28); // version（小端）
  buf.writeInt32LE(shapeType, 32);
  buf.writeDoubleLE(bbox[0], 36);
  buf.writeDoubleLE(bbox[1], 44);
  buf.writeDoubleLE(bbox[2], 52);
  buf.writeDoubleLE(bbox[3], 60);
  // Z/M 范围保持 0

  let off = 100;
  contents.forEach((content, i) => {
    buf.writeInt32BE(i + 1, off); // recordNumber（大端）
    buf.writeInt32BE(content.length / 2, off + 4); // contentLength（大端，word）
    content.copy(buf, off + 8);
    off += 8 + content.length;
  });
  return buf;
}

/** PointZ 记录：type + x + y + z + m = 36 字节 */
function pointZContent(x, y, z = 15) {
  const buf = Buffer.alloc(36);
  buf.writeInt32LE(11, 0);
  buf.writeDoubleLE(x, 4);
  buf.writeDoubleLE(y, 12);
  buf.writeDoubleLE(z, 20);
  buf.writeDoubleLE(0, 28);
  return buf;
}

/** PointM 记录：type + x + y + m = 28 字节（M 必须被正确跳过） */
function pointMContent(x, y, m = 3) {
  const buf = Buffer.alloc(28);
  buf.writeInt32LE(21, 0);
  buf.writeDoubleLE(x, 4);
  buf.writeDoubleLE(y, 12);
  buf.writeDoubleLE(m, 20);
  return buf;
}

/** 普通 Point 记录：type + x + y = 20 字节 */
function pointContent(x, y) {
  const buf = Buffer.alloc(20);
  buf.writeInt32LE(1, 0);
  buf.writeDoubleLE(x, 4);
  buf.writeDoubleLE(y, 12);
  return buf;
}

/** Null shape 记录：只有 4 字节 shapeType = 0 */
function nullContent() {
  const buf = Buffer.alloc(4);
  buf.writeInt32LE(0, 0);
  return buf;
}

/**
 * PolyLineZ(13) / PolygonZ(15) 记录（两者布局相同）：
 * parts + points + Z 范围/Z 数组 + M 范围/M 数组
 */
function partsZContent(rings, shapeType = 15) {
  const parts = [];
  const points = [];
  for (const ring of rings) {
    parts.push(points.length);
    for (const [x, y] of ring) points.push([x, y]);
  }
  const nParts = parts.length;
  const nPoints = points.length;
  const total = 4 + 32 + 4 + 4 + nParts * 4 + nPoints * 16 + 16 + nPoints * 8 + 16 + nPoints * 8;
  const buf = Buffer.alloc(total);

  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  let o = 0;
  buf.writeInt32LE(shapeType, o);
  o += 4;
  buf.writeDoubleLE(Math.min(...xs), o);
  o += 8;
  buf.writeDoubleLE(Math.min(...ys), o);
  o += 8;
  buf.writeDoubleLE(Math.max(...xs), o);
  o += 8;
  buf.writeDoubleLE(Math.max(...ys), o);
  o += 8;
  buf.writeInt32LE(nParts, o);
  o += 4;
  buf.writeInt32LE(nPoints, o);
  o += 4;
  for (const p of parts) {
    buf.writeInt32LE(p, o);
    o += 4;
  }
  for (const [x, y] of points) {
    buf.writeDoubleLE(x, o);
    o += 8;
    buf.writeDoubleLE(y, o);
    o += 8;
  }
  // Z 范围 + Z 数组
  buf.writeDoubleLE(0, o);
  o += 8;
  buf.writeDoubleLE(0, o);
  o += 8;
  for (let i = 0; i < nPoints; i++) {
    buf.writeDoubleLE(5, o);
    o += 8;
  }
  // M 范围 + M 数组（可选字段，用于验证读取器能否正确跳过）
  buf.writeDoubleLE(0, o);
  o += 8;
  buf.writeDoubleLE(0, o);
  o += 8;
  for (let i = 0; i < nPoints; i++) {
    buf.writeDoubleLE(0, o);
    o += 8;
  }
  return buf.subarray(0, o);
}

/** MultiPointZ 记录：type + bbox + numPoints + points + Z/M 尾部 */
function multiPointZContent(points) {
  const nPoints = points.length;
  const total = 4 + 32 + 4 + nPoints * 16 + 16 + nPoints * 8 + 16 + nPoints * 8;
  const buf = Buffer.alloc(total);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  let o = 0;
  buf.writeInt32LE(18, o); // MultiPointZ
  o += 4;
  buf.writeDoubleLE(Math.min(...xs), o);
  o += 8;
  buf.writeDoubleLE(Math.min(...ys), o);
  o += 8;
  buf.writeDoubleLE(Math.max(...xs), o);
  o += 8;
  buf.writeDoubleLE(Math.max(...ys), o);
  o += 8;
  buf.writeInt32LE(nPoints, o);
  o += 4;
  for (const [x, y] of points) {
    buf.writeDoubleLE(x, o);
    o += 8;
    buf.writeDoubleLE(y, o);
    o += 8;
  }
  buf.writeDoubleLE(0, o);
  o += 8;
  buf.writeDoubleLE(0, o);
  o += 8;
  for (let i = 0; i < nPoints; i++) {
    buf.writeDoubleLE(1, o);
    o += 8;
  }
  buf.writeDoubleLE(0, o);
  o += 8;
  buf.writeDoubleLE(0, o);
  o += 8;
  for (let i = 0; i < nPoints; i++) {
    buf.writeDoubleLE(0, o);
    o += 8;
  }
  return buf.subarray(0, o);
}

/* ------------------------------------------------------------------ */
/* .dbf 构造函数                                                       */
/* ------------------------------------------------------------------ */

function encodeField(field, value, encoding) {
  const len = field.length;
  switch (field.type) {
    case 'C':
    case 'M': {
      const raw = value === null || value === undefined ? '' : String(value);
      const bytes = encoding === 'gbk' ? gbkBytes(raw) : Buffer.from(raw, 'utf8');
      const cell = Buffer.alloc(len, 0x20);
      bytes.copy(cell, 0, 0, Math.min(bytes.length, len));
      return cell;
    }
    case 'N':
    case 'F': {
      const text = value === null || value === undefined || value === '' ? '' : String(value);
      return Buffer.from(text.padStart(len, ' ').slice(0, len), 'latin1');
    }
    case 'L': {
      const text = value === true ? 'T' : value === false ? 'F' : value ? String(value) : '?';
      return Buffer.from(text.padEnd(len, ' ').slice(0, len), 'latin1');
    }
    case 'D': {
      const text = value === null || value === undefined ? '' : String(value);
      return Buffer.from(text.padEnd(len, ' ').slice(0, len), 'latin1');
    }
    case 'I':
    case '+': {
      const cell = Buffer.alloc(len, 0x20);
      if (value !== null && value !== undefined && value !== '') {
        cell.writeInt32LE(Number(value) | 0, 0);
      }
      return cell;
    }
    case 'B':
    case 'O': {
      const cell = Buffer.alloc(len, 0x20);
      if (value !== null && value !== undefined && value !== '') {
        cell.writeDoubleLE(Number(value), 0);
      }
      return cell;
    }
    case 'Y': {
      const cell = Buffer.alloc(len, 0x20);
      if (value !== null && value !== undefined && value !== '') {
        cell.writeBigInt64LE(BigInt(Math.round(Number(value) * 10000)), 0);
      }
      return cell;
    }
    case 'T': {
      // 二进制时间戳：儒略日(4 LE) + 当日毫秒(4 LE)
      const cell = Buffer.alloc(len, 0x20);
      if (value instanceof Date) {
        const ms = value.getTime();
        const days = Math.floor(ms / 86400000);
        const julianDay = 2440588 + days;
        const msOfDay = ms - days * 86400000;
        cell.writeInt32LE(julianDay, 0);
        cell.writeInt32LE(msOfDay, 4);
      }
      return cell;
    }
    default:
      return Buffer.alloc(len, 0x20);
  }
}

function buildDbf(fields, rows, options = {}) {
  const { encoding = 'utf-8', deletedRows = [] } = options;
  const recordLength = 1 + fields.reduce((sum, f) => sum + f.length, 0);
  const headerLength = 32 + fields.length * 32 + 1;
  const buf = Buffer.alloc(headerLength + recordLength * rows.length + 1);

  const now = new Date();
  buf[0] = 0x03;
  buf[1] = (now.getFullYear() - 1900) & 0xff;
  buf[2] = now.getMonth() + 1;
  buf[3] = now.getDate();
  buf.writeUInt32LE(rows.length, 4);
  buf.writeUInt16LE(headerLength, 8);
  buf.writeUInt16LE(recordLength, 10);

  let o = 32;
  for (const field of fields) {
    Buffer.from(field.name, 'latin1').copy(buf, o, 0, Math.min(11, field.name.length));
    buf[o + 11] = field.type.charCodeAt(0);
    buf[o + 16] = field.length;
    buf[o + 17] = field.decimals || 0;
    o += 32;
  }
  buf[o] = 0x0d;

  let ro = headerLength;
  rows.forEach((row, i) => {
    buf[ro] = deletedRows.includes(i) ? 0x2a : 0x20;
    let po = ro + 1;
    for (const field of fields) {
      encodeField(field, row[field.name], encoding).copy(buf, po);
      po += field.length;
    }
    ro += recordLength;
  });
  buf[ro] = 0x1a; // EOF
  return buf;
}

/* ------------------------------------------------------------------ */
/* 测试辅助                                                           */
/* ------------------------------------------------------------------ */

function pointInRing(point, ring) {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function ringArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-shapefile-test-'));
const pointDir = path.join(tmpRoot, 'point');
const polygonDir = path.join(tmpRoot, 'polygon');
const dbfOnlyDir = path.join(tmpRoot, 'dbfonly');
for (const dir of [pointDir, polygonDir, dbfOnlyDir]) fs.mkdirSync(dir, { recursive: true });

const pointShp = path.join(pointDir, 'cities.shp');
const pointDbf = path.join(pointDir, 'cities.dbf');
const pointPrj = path.join(pointDir, 'cities.prj');
const pointCpg = path.join(pointDir, 'cities.cpg');
const polygonShp = path.join(polygonDir, 'parcels.shp');

const WKT_GEOGCS =
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],' +
  'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]';

try {
  /* ---------------- 构造 Point 图层 ---------------- */
  const pointContents = [
    pointZContent(120.15, 30.28),
    pointZContent(118.78, 32.04),
    pointZContent(121.47, 31.23),
  ];
  fs.writeFileSync(pointShp, buildShp(11, pointContents, [118.78, 30.28, 121.47, 32.04]));

  const pointFields = [
    { name: 'NAME', type: 'C', length: 20, decimals: 0 },
    { name: 'POP', type: 'N', length: 10, decimals: 2 },
    { name: 'FLAG', type: 'L', length: 1, decimals: 0 },
    { name: 'DATE', type: 'D', length: 8, decimals: 0 },
    { name: 'CNT', type: 'I', length: 4, decimals: 0 },
    { name: 'RATE', type: 'F', length: 12, decimals: 4 },
  ];
  const pointRows = [
    { NAME: '杭州', POP: '1234.50', FLAG: 'T', DATE: '20240506', CNT: 42, RATE: '1.5000' },
    { NAME: '江苏省', POP: '', FLAG: 'F', DATE: '', CNT: 0, RATE: '' },
    { NAME: '', POP: '7', FLAG: '?', DATE: '20240101', CNT: -5, RATE: '0.2500' },
  ];
  fs.writeFileSync(pointDbf, buildDbf(pointFields, pointRows, { encoding: 'gbk' }));
  fs.writeFileSync(pointCpg, '936'); // GBK 代码页
  fs.writeFileSync(pointPrj, WKT_GEOGCS);

  /* ---------------- 构造 Polygon 图层 ---------------- */
  const outer1 = [
    [0, 0],
    [0, 10],
    [10, 10],
    [10, 0],
    [0, 0],
  ];
  const hole1 = [
    [2, 2],
    [4, 2],
    [4, 4],
    [2, 4],
    [2, 2],
  ];
  const outerA = [
    [0, 0],
    [0, 10],
    [10, 10],
    [10, 0],
    [0, 0],
  ];
  const holeC = [
    [105, 105],
    [110, 105],
    [110, 110],
    [105, 110],
    [105, 105],
  ];
  const outerC = [
    [100, 100],
    [100, 120],
    [120, 120],
    [120, 100],
    [100, 100],
  ];

  const polygonContents = [
    partsZContent([outer1, hole1]), // 外环 + 洞
    nullContent(), // Null shape
    partsZContent([outerA, holeC, outerC]), // 洞在外环之前出现
  ];
  fs.writeFileSync(polygonShp, buildShp(15, polygonContents, [0, 0, 120, 120]));
  const polygonFields = [{ name: 'NAME', type: 'C', length: 24, decimals: 0 }];
  const polygonRows = [{ NAME: 'poly-with-hole' }, { NAME: 'null-shape' }, { NAME: 'multi-ring' }];
  fs.writeFileSync(
    path.join(polygonDir, 'parcels.dbf'),
    buildDbf(polygonFields, polygonRows, { encoding: 'utf-8' }),
  );
  fs.writeFileSync(
    path.join(polygonDir, 'parcels.prj'),
    'PROJCS["WGS_1984_UTM_Zone_50N",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",' +
      'SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],' +
      'UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],' +
      'UNIT["Meter",1.0],AUTHORITY["EPSG","32650"]]',
  );

  /* ---------------- 构造仅 DBF（含删除标记） ---------------- */
  const deletedDbf = path.join(dbfOnlyDir, 'attr.dbf');
  fs.writeFileSync(
    deletedDbf,
    buildDbf(
      [{ name: 'NAME', type: 'C', length: 10, decimals: 0 }],
      [{ NAME: 'keep' }, { NAME: 'gone' }],
      { encoding: 'utf-8', deletedRows: [1] },
    ),
  );

  /* ---------------- 构造二进制字段 DBF（I/B/Y/T） ---------------- */
  const binaryDbf = path.join(dbfOnlyDir, 'binary.dbf');
  const stamp = new Date(Date.UTC(2024, 4, 6, 12, 34, 56));
  fs.writeFileSync(
    binaryDbf,
    buildDbf(
      [
        { name: 'IVAL', type: 'I', length: 4, decimals: 0 },
        { name: 'BVAL', type: 'B', length: 8, decimals: 0 },
        { name: 'YVAL', type: 'Y', length: 8, decimals: 4 },
        { name: 'TVAL', type: 'T', length: 8, decimals: 0 },
      ],
      [{ IVAL: 0, BVAL: 0, YVAL: 123.4567, TVAL: stamp }],
    ),
  );

  /* ---------------- 构造 PolyLineZ / MultiPointZ / PointM ---------------- */
  const lineShp = path.join(tmpRoot, 'lines.shp');
  fs.writeFileSync(
    lineShp,
    buildShp(
      13,
      [
        partsZContent(
          [
            [
              [0, 0],
              [5, 5],
            ],
            [
              [10, 10],
              [15, 10],
              [20, 0],
            ],
          ],
          13,
        ),
        partsZContent(
          [
            [
              [30, 30],
              [40, 40],
              [50, 30],
            ],
          ],
          13,
        ),
      ],
      [0, 0, 50, 40],
    ),
  );
  fs.writeFileSync(
    path.join(tmpRoot, 'lines.dbf'),
    buildDbf(
      [{ name: 'NAME', type: 'C', length: 12, decimals: 0 }],
      [{ NAME: 'two-parts' }, { NAME: 'one-part' }],
    ),
  );

  const multiPointShp = path.join(tmpRoot, 'mps.shp');
  fs.writeFileSync(
    multiPointShp,
    buildShp(
      18,
      [
        multiPointZContent([
          [1, 1],
          [2, 2],
          [3, 3],
        ]),
      ],
      [1, 1, 3, 3],
    ),
  );

  const pointMShp = path.join(tmpRoot, 'pm.shp');
  fs.writeFileSync(
    pointMShp,
    buildShp(21, [pointMContent(70.5, 40.25), pointMContent(71.5, 41.25)], [70.5, 40.25, 71.5, 41.25]),
  );

  // 无 .cpg 的 GBK 属性表：应回退到 GBK 解码
  const gbkNoCpgDbf = path.join(tmpRoot, 'gbk-no-cpg.dbf');
  fs.writeFileSync(
    gbkNoCpgDbf,
    buildDbf([{ name: 'NAME', type: 'C', length: 20, decimals: 0 }], [{ NAME: '江苏省' }], {
      encoding: 'gbk',
    }),
  );

  /* ================================================================ */
  console.log('\n[1] isShapefile()');
  console.log('='.repeat(60));
  assert('isShapefile(.shp) === true', isShapefile(pointShp) === true);
  assert('isShapefile(.dbf) 自动换扩展名 === true', isShapefile(pointDbf) === true);
  assert('isShapefile(.prj) === true', isShapefile(pointPrj) === true);
  assert('isShapefile(无扩展名基名) === true', isShapefile(path.join(pointDir, 'cities')) === true);
  assert('isShapefile(不存在) === false', isShapefile(path.join(pointDir, 'nope.shp')) === false);
  assert('isShapefile(空参数) === false', isShapefile('') === false);

  /* ================================================================ */
  console.log('\n[2] PointZ 图层（DBF 为 GBK）');
  console.log('='.repeat(60));
  const pointFc = readShapefile(pointShp);
  assertEqual('type === FeatureCollection', pointFc.type, 'FeatureCollection');
  assertEqual('要素数 === 3', pointFc.features.length, 3);
  assertEqual('encoding === gbk', pointFc.encoding, 'gbk');
  assertEqual('crs.name === EPSG:4326', pointFc.crs && pointFc.crs.properties.name, 'EPSG:4326');
  assert('warnings 是数组', Array.isArray(pointFc.warnings), String(pointFc.warnings));

  assertEqual('第 1 个要素类型', pointFc.features[0].geometry.type, 'Point');
  assertEqual('第 1 个坐标', pointFc.features[0].geometry.coordinates, [120.15, 30.28]);
  assertEqual('第 2 个坐标', pointFc.features[1].geometry.coordinates, [118.78, 32.04]);
  assertEqual('第 3 个坐标', pointFc.features[2].geometry.coordinates, [121.47, 31.23]);

  assertEqual('属性 NAME（中文 GBK）', pointFc.features[0].properties.NAME, '杭州');
  assertEqual('属性 NAME 第 2 行', pointFc.features[1].properties.NAME, '江苏省');
  assertClose('属性 POP 数值', pointFc.features[0].properties.POP, 1234.5);
  assertEqual('属性 POP 空值 → null', pointFc.features[1].properties.POP, null);
  assertEqual('属性 DATE → YYYY-MM-DD', pointFc.features[0].properties.DATE, '2024-05-06');
  assertEqual('属性 DATE 空值 → null', pointFc.features[1].properties.DATE, null);
  assertEqual('属性 FLAG true', pointFc.features[0].properties.FLAG, true);
  assertEqual('属性 FLAG false', pointFc.features[1].properties.FLAG, false);
  assertEqual('属性 FLAG 未知 → null', pointFc.features[2].properties.FLAG, null);
  assertEqual('属性 CNT 整数', pointFc.features[0].properties.CNT, 42);
  assertEqual('属性 CNT 0 值保持 0', pointFc.features[1].properties.CNT, 0);
  assertEqual('属性 CNT 负数', pointFc.features[2].properties.CNT, -5);
  assertClose('属性 RATE 浮点', pointFc.features[0].properties.RATE, 1.5);
  assertEqual('属性 RATE 空值 → null', pointFc.features[1].properties.RATE, null);
  assertEqual('属性空字符串字段', pointFc.features[2].properties.NAME, '');

  /* ---------------- .prj 其它形态 ---------------- */
  fs.writeFileSync(
    pointPrj,
    'PROJCS["WGS_1984_UTM_Zone_50N",GEOGCS["GCS_WGS_1984"],UNIT["Meter",1.0],' +
      'AUTHORITY["EPSG","32650"]]',
  );
  const projFc = readShapefile(pointShp);
  assertEqual('PROJCS → EPSG:32650', projFc.crs && projFc.crs.properties.name, 'EPSG:32650');

  // Esri 常见写法：AUTHORITY 的代码不带引号
  fs.writeFileSync(
    pointPrj,
    'PROJCS["X",GEOGCS["GCS_WGS_1984",AUTHORITY["EPSG","4326"]],UNIT["Meter",1.0],' +
      'AUTHORITY["EPSG",3857]]',
  );
  const unquotedFc = readShapefile(pointShp);
  assertEqual('AUTHORITY 不带引号 → EPSG:3857', unquotedFc.crs && unquotedFc.crs.properties.name, 'EPSG:3857');

  // 只有内嵌 GEOGCS 带 EPSG：不能把 4326 当成投影坐标系代码
  fs.writeFileSync(
    pointPrj,
    'PROJCS["X",GEOGCS["GCS_WGS_1984",AUTHORITY["EPSG","4326"]],UNIT["Meter",1.0]]',
  );
  const nestedOnlyFc = readShapefile(pointShp);
  assert(
    '投影坐标系只认最外层 EPSG（内嵌 4326 不误用）',
    nestedOnlyFc.crs && nestedOnlyFc.crs.properties.name !== 'EPSG:4326',
    nestedOnlyFc.crs && nestedOnlyFc.crs.properties.name,
  );
  assert(
    '最外层无 EPSG 时给出重投影 warning',
    nestedOnlyFc.warnings.some((w) => w.includes('重投影')),
    JSON.stringify(nestedOnlyFc.warnings),
  );

  const wktNoAuth = 'PROJCS["Unnamed_Projection",GEOGCS["GCS_WGS_1984"],UNIT["Meter",1.0]]';
  fs.writeFileSync(pointPrj, wktNoAuth);
  const noAuthFc = readShapefile(pointShp);
  assert(
    '缺少 EPSG 时给出重投影 warning',
    noAuthFc.warnings.some((w) => w.includes('重投影')),
    JSON.stringify(noAuthFc.warnings),
  );
  assertEqual(
    '缺少 EPSG 时 crs.name 取 WKT 前 120 字符',
    noAuthFc.crs && noAuthFc.crs.properties.name,
    wktNoAuth.slice(0, 120),
  );

  // 超长 WKT 必须截断到 120 字符
  const longWkt = `PROJCS["${'X'.repeat(200)}",GEOGCS["GCS_WGS_1984"]]`;
  fs.writeFileSync(pointPrj, longWkt);
  const longFc = readShapefile(pointShp);
  assert(
    '超长 WKT 截断到 120 字符',
    longFc.crs && longFc.crs.properties.name === longWkt.slice(0, 120),
    longFc.crs && longFc.crs.properties.name.length,
  );

  // 还原成 WGS84，避免影响后续检查
  fs.writeFileSync(pointPrj, WKT_GEOGCS);

  /* ================================================================ */
  console.log('\n[3] PolygonZ 图层（环组装）');
  console.log('='.repeat(60));
  const polygonFc = readShapefile(polygonShp);
  assertEqual('要素数 === 3', polygonFc.features.length, 3);
  assertEqual('crs.name === EPSG:32650', polygonFc.crs && polygonFc.crs.properties.name, 'EPSG:32650');

  const f0 = polygonFc.features[0];
  assertEqual('第 1 个要素是 Polygon', f0.geometry && f0.geometry.type, 'Polygon');
  assertEqual('Polygon 有 2 个环（外环 + 洞）', f0.geometry && f0.geometry.coordinates.length, 2);
  if (f0.geometry && f0.geometry.coordinates.length === 2) {
    const [outer, hole] = f0.geometry.coordinates;
    assert('外环顺时针（有符号面积为负）', ringArea(outer) < 0, ringArea(outer));
    assert('洞逆时针（有符号面积为正）', ringArea(hole) > 0, ringArea(hole));
    assert('洞的首点位于外环内部', pointInRing(hole[0], outer), JSON.stringify(hole[0]));
    assertEqual('外环首尾闭合', outer[0], outer[outer.length - 1]);
  }

  const f1 = polygonFc.features[1];
  assertEqual('Null shape → geometry: null', f1.geometry, null);
  assertEqual('Null shape 仍保留属性', f1.properties.NAME, 'null-shape');

  const f2 = polygonFc.features[2];
  assertEqual('第 3 个要素是 MultiPolygon', f2.geometry && f2.geometry.type, 'MultiPolygon');
  assertEqual('MultiPolygon 有 2 个 polygon', f2.geometry && f2.geometry.coordinates.length, 2);
  if (f2.geometry && f2.geometry.coordinates.length === 2) {
    const [polyA, polyB] = f2.geometry.coordinates;
    assertEqual('第 1 个 polygon 只有外环', polyA.length, 1);
    assertEqual('第 2 个 polygon 含外环 + 洞', polyB.length, 2);
    const hole = polyB[1];
    assert('洞被归入第 2 个外环（乱序也能归属）', pointInRing(hole[0], polyB[0]), JSON.stringify(hole[0]));
    assert('洞没有落到第 1 个外环', !pointInRing(hole[0], polyA[0]));
  }

  /* ================================================================ */
  console.log('\n[4] PolyLineZ / MultiPointZ / PointM（Z/M 跳过）');
  console.log('='.repeat(60));
  const lineFc = readShapefile(lineShp);
  assertEqual('PolyLineZ 记录数', lineFc.features.length, 2);
  assertEqual('多 part → MultiLineString', lineFc.features[0].geometry.type, 'MultiLineString');
  assertEqual('MultiLineString 有 2 条线', lineFc.features[0].geometry.coordinates.length, 2);
  assertEqual('单 part → LineString', lineFc.features[1].geometry.type, 'LineString');
  assertEqual('LineString 点数', lineFc.features[1].geometry.coordinates.length, 3);
  assertEqual('MultiLineString 第 2 条线坐标', lineFc.features[0].geometry.coordinates[1], [
    [10, 10],
    [15, 10],
    [20, 0],
  ]);

  const mpFc = readShapefile(multiPointShp);
  assertEqual('MultiPointZ → MultiPoint', mpFc.features[0].geometry.type, 'MultiPoint');
  assertEqual('MultiPoint 点数', mpFc.features[0].geometry.coordinates.length, 3);
  assertEqual('MultiPoint 第 3 点', mpFc.features[0].geometry.coordinates[2], [3, 3]);

  const pmFc = readShapefile(pointMShp);
  assertEqual('PointM 记录数', pmFc.features.length, 2);
  assertEqual('PointM → Point 坐标', pmFc.features[0].geometry.coordinates, [70.5, 40.25]);
  assertEqual('PointM 第 2 条坐标', pmFc.features[1].geometry.coordinates, [71.5, 41.25]);

  const gbkNoCpg = readDbf(gbkNoCpgDbf);
  assertEqual('无 .cpg 时回退 GBK 解码', gbkNoCpg.records[0].NAME, '江苏省');
  assertEqual('无 .cpg 时 encoding 识别为 gbk', gbkNoCpg.encoding, 'gbk');

  // .cpg 写错（声明 UTF-8，实际是 GBK）时，严格解码失败要回退到 GBK
  const wrongCpgDbf = path.join(dbfOnlyDir, 'wrong-cpg.dbf');
  fs.writeFileSync(
    wrongCpgDbf,
    buildDbf([{ name: 'NAME', type: 'C', length: 20, decimals: 0 }], [{ NAME: '洪山区' }], {
      encoding: 'gbk',
    }),
  );
  fs.writeFileSync(path.join(dbfOnlyDir, 'wrong-cpg.cpg'), 'UTF-8');
  const wrongCpg = readDbf(wrongCpgDbf);
  assertEqual('.cpg 声明 UTF-8 但实际 GBK → 回退成功', wrongCpg.records[0].NAME, '洪山区');
  assertEqual('.cpg 声明错误时 encoding 报实际编码 gbk', wrongCpg.encoding, 'gbk');

  // "ANSI 936" 形式也要归一化成 GBK
  const ansiCpgDbf = path.join(dbfOnlyDir, 'ansi-cpg.dbf');
  fs.writeFileSync(
    ansiCpgDbf,
    buildDbf([{ name: 'NAME', type: 'C', length: 20, decimals: 0 }], [{ NAME: '长江' }], {
      encoding: 'gbk',
    }),
  );
  fs.writeFileSync(path.join(dbfOnlyDir, 'ansi-cpg.cpg'), 'ANSI 936');
  const ansiCpg = readDbf(ansiCpgDbf);
  assertEqual('.cpg = "ANSI 936" → GBK', ansiCpg.records[0].NAME, '长江');
  assertEqual('.cpg = "ANSI 936" → encoding 为 gbk', ansiCpg.encoding, 'gbk');

  const noDbfFc = readShapefile(multiPointShp);
  assert(
    '缺少 .dbf 时给出 warning',
    noDbfFc.warnings.some((w) => w.includes('.dbf')),
    JSON.stringify(noDbfFc.warnings),
  );

  /* ================================================================ */
  console.log('\n[5] readDbf()');
  console.log('='.repeat(60));
  const dbf = readDbf(pointDbf);
  assertEqual('字段名列表', dbf.fields.map((f) => f.name), ['NAME', 'POP', 'FLAG', 'DATE', 'CNT', 'RATE']);
  assertEqual('字段类型列表', dbf.fields.map((f) => f.type), ['C', 'N', 'L', 'D', 'I', 'F']);
  assertEqual('字段长度', dbf.fields[0].length, 20);
  assertEqual('字段小数位', dbf.fields[1].decimals, 2);
  assertEqual('记录数', dbf.records.length, 3);
  assertEqual('DBF 中文（GBK）', dbf.records[0].NAME, '杭州');
  assertEqual('DBF 空数值 → null', dbf.records[1].POP, null);
  assertEqual('DBF 日期', dbf.records[0].DATE, '2024-05-06');

  const deleted = readDbf(deletedDbf);
  assertEqual('删除标记记录被跳过', deleted.records.length, 1);
  assertEqual('保留未删除记录', deleted.records[0].NAME, 'keep');

  const binary = readDbf(binaryDbf);
  assertEqual('I 字段 0 值不是 null', binary.records[0].IVAL, 0);
  assertEqual('B 字段 0 值不是 null', binary.records[0].BVAL, 0);
  assertClose('Y 货币字段 /10000', binary.records[0].YVAL, 123.4567, 1e-6);
  assertEqual('T 二进制时间戳', binary.records[0].TVAL, stamp.toISOString());

  /* ================================================================ */
  console.log('\n[6] 错误处理');
  console.log('='.repeat(60));
  const badShp = path.join(tmpRoot, 'bad.shp');
  fs.writeFileSync(badShp, Buffer.alloc(100));
  let threw = false;
  try {
    readShapefile(badShp);
  } catch (err) {
    threw = err instanceof Error && err.message.includes('9994');
  }
  assert('magic 错误时 throw Error', threw);

  let missingThrew = false;
  try {
    readShapefile(path.join(tmpRoot, 'missing.shp'));
  } catch (err) {
    missingThrew = err instanceof Error;
  }
  assert('文件不存在时 throw Error', missingThrew);

  // 单条记录失败只跳过，不影响其它记录
  const mixedShp = path.join(tmpRoot, 'mixed.shp');
  const unknownRecord = Buffer.alloc(20);
  unknownRecord.writeInt32LE(99, 0); // 未知 shape 类型
  fs.writeFileSync(mixedShp, buildShp(1, [unknownRecord, pointContent(1.5, 2.5)], [1.5, 2.5, 1.5, 2.5]));
  const mixedFc = readShapefile(mixedShp);
  assertEqual('坏记录被跳过、好记录保留', mixedFc.features.length, 1);
  assert(
    '坏记录写入 warnings',
    mixedFc.warnings.some((w) => w.includes('记录 #1') && w.includes('解析失败')),
    JSON.stringify(mixedFc.warnings),
  );
  assertEqual('跳过后坐标仍正确', mixedFc.features[0].geometry.coordinates, [1.5, 2.5]);

  // 文件被截断：给出 warning，不抛异常
  const wholeBuf = buildShp(1, [pointContent(1, 1), pointContent(2, 2)], [1, 1, 2, 2]);
  const truncatedShp = path.join(tmpRoot, 'truncated.shp');
  fs.writeFileSync(truncatedShp, wholeBuf.subarray(0, wholeBuf.length - 20));
  let truncatedFc = null;
  let truncatedThrew = false;
  try {
    truncatedFc = readShapefile(truncatedShp);
  } catch {
    truncatedThrew = true;
  }
  assert('截断文件不抛异常', !truncatedThrew);
  assert('截断文件保留完整记录', truncatedFc && truncatedFc.features.length === 1);
  assert(
    '截断文件产生 warning',
    truncatedFc && truncatedFc.warnings.some((w) => w.includes('越界') || w.includes('声明长度')),
    truncatedFc && JSON.stringify(truncatedFc.warnings),
  );

  /* ================================================================ */
  console.log('\n[7] 真实 .shp 探测（只查 data/ 与 %TEMP%，含一层子目录）');
  console.log('='.repeat(60));
  const searchDirs = [path.resolve('data'), os.tmpdir()];
  const realShpFiles = [];
  for (const dir of searchDirs) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        // 只往下看一层，避免全盘搜索；跳过本脚本自己造的临时目录
        if (entry.name.startsWith('dsh-shapefile-test-')) continue;
        const sub = path.join(dir, entry.name);
        if (sub === tmpRoot) continue;
        let subEntries = [];
        try {
          subEntries = fs.readdirSync(sub, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const se of subEntries) {
          if (se.isFile() && se.name.toLowerCase().endsWith('.shp')) {
            realShpFiles.push(path.join(sub, se.name));
          }
        }
        continue;
      }
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.shp')) {
        realShpFiles.push(path.join(dir, entry.name));
      }
    }
  }

  let realFound = 0;
  for (const full of realShpFiles.slice(0, 10)) {
    try {
      const fc = readShapefile(full);
      const types = [...new Set(fc.features.map((f) => (f.geometry ? f.geometry.type : 'null')))];
      console.log(
        `  · ${full}\n    要素 ${fc.features.length} 个，类型 ${types.join('/') || '无'}，encoding=${fc.encoding}`,
      );
      if (fc.crs) console.log(`    crs=${fc.crs.properties.name}`);
      if (fc.warnings.length) console.log(`    warnings=${JSON.stringify(fc.warnings)}`);
      realFound += 1;
    } catch (err) {
      console.log(`  · ${full}: 读取失败（${err.message}）`);
    }
  }
  if (realFound === 0) console.log('  · 未发现真实 .shp 文件，跳过额外验证');
  else console.log(`  · 共验证 ${realFound} 个真实 .shp 文件（均为成功读取）`);

  /* ================================================================ */
  console.log('\n' + '='.repeat(60));
  console.log(`断言结果：通过 ${passed} 项，失败 ${failures.length} 项`);
  if (failures.length > 0) {
    console.log('失败项：');
    for (const name of failures) console.log(`  - ${name}`);
    process.exitCode = 1;
  } else {
    console.log('全部通过 ✅');
  }
} finally {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    /* 清理失败不影响测试结论 */
  }
}
