/**
 * test-gpkg.mjs — gpkg.mjs 自测
 *
 * 用 node:sqlite 现场造一个最小但结构合法的 GeoPackage（%TEMP% 下），
 * 几何 blob 全部手写 Buffer 构造（魔数 'GP' + version + flags + srs + envelope + WKB），
 * 覆盖：无 envelope / 有 envelope / ISO Z / ISO ZM / EWKB(SRID) / Multi* /
 * GeometryCollection / 空点 NaN / NULL 几何 / BLOB 属性 / limit 截断 / 非 4326 坐标系 / 报错路径。
 *
 * 运行：node scripts/test-gpkg.mjs
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { listGpkgLayers, readGpkgLayer, parseGpkgGeometry } from '../src/gpkg.mjs';

/* ============================== 极简断言 ============================== */

let passed = 0;
const failures = [];

function ok(cond, label) {
  if (cond) {
    passed += 1;
  } else {
    failures.push(label);
  }
}

function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed += 1;
  } else {
    failures.push(`${label}\n      期望: ${e}\n      实际: ${a}`);
  }
}

function close(actual, expected, label, tol = 1e-9) {
  if (typeof actual === 'number' && Math.abs(actual - expected) <= tol) {
    passed += 1;
  } else {
    failures.push(`${label}\n      期望: ${expected} 实际: ${actual}`);
  }
}

function throwsWith(fn, fragment, label) {
  try {
    fn();
    failures.push(`${label}（没有抛错）`);
  } catch (err) {
    if (String(err.message).includes(fragment)) passed += 1;
    else failures.push(`${label}\n      错误信息里没有 "${fragment}"：${err.message}`);
  }
}

/* ============================== 手写二进制缓冲 ============================== */

/** 顺序写二进制的小工具 */
class Buf {
  constructor() {
    this.parts = [];
    this.len = 0;
  }

  u8(value) {
    this.parts.push(Buffer.from([value & 0xff]));
    this.len += 1;
    return this;
  }

  u32(value) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(value >>> 0, 0);
    this.parts.push(b);
    this.len += 4;
    return this;
  }

  i32(value) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(value | 0, 0);
    this.parts.push(b);
    this.len += 4;
    return this;
  }

  f64(value) {
    const b = Buffer.alloc(8);
    b.writeDoubleLE(value, 0);
    this.parts.push(b);
    this.len += 8;
    return this;
  }

  raw(buf) {
    this.parts.push(buf);
    this.len += buf.length;
    return this;
  }

  done() {
    return Buffer.concat(this.parts, this.len);
  }
}

const LE = 1; // WKB 字节序标记：1 = little endian

/* ------------------------------ WKB 构造 ------------------------------ */

function wkbPoint(x, y, { z, m } = {}) {
  let type = 1;
  if (z && m) type = 3001;
  else if (z) type = 1001;
  else if (m) type = 2001;
  const b = new Buf().u8(LE).u32(type).f64(x).f64(y);
  if (z) b.f64(z);
  if (m) b.f64(m);
  return b.done();
}

/** EWKB 风格：0x80000000=Z、0x40000000=M、0x20000000=SRID（SRID 值随类型码后写 4 字节） */
function wkbPointEwkb(x, y, { z, m, srid } = {}) {
  let type = 1;
  if (z) type |= 0x80000000;
  if (m) type |= 0x40000000;
  if (srid !== undefined) type |= 0x20000000;
  const b = new Buf().u8(LE).u32(type);
  if (srid !== undefined) b.i32(srid);
  b.f64(x).f64(y);
  if (z) b.f64(z);
  if (m) b.f64(m);
  return b.done();
}

function wkbEmptyPoint() {
  const b = new Buf().u8(LE).u32(1);
  b.f64(Number.NaN).f64(Number.NaN);
  return b.done();
}

/** 大端 WKB 点：0 表示 big endian，用来验证字节序分支 */
function wkbPointBE(x, y) {
  const b = Buffer.alloc(1 + 4 + 8 + 8);
  b.writeUInt8(0, 0);
  b.writeUInt32BE(1, 1);
  b.writeDoubleBE(x, 5);
  b.writeDoubleBE(y, 13);
  return b;
}

function wkbLineString(points) {
  const b = new Buf().u8(LE).u32(2).u32(points.length);
  for (const [x, y] of points) b.f64(x).f64(y);
  return b.done();
}

function wkbPolygon(rings) {
  const b = new Buf().u8(LE).u32(3).u32(rings.length);
  for (const ring of rings) {
    b.u32(ring.length);
    for (const [x, y] of ring) b.f64(x).f64(y);
  }
  return b.done();
}

function wkbMultiPoint(points) {
  const b = new Buf().u8(LE).u32(4).u32(points.length);
  for (const [x, y] of points) b.raw(wkbPoint(x, y));
  return b.done();
}

function wkbMultiLineString(lines) {
  const b = new Buf().u8(LE).u32(5).u32(lines.length);
  for (const line of lines) b.raw(wkbLineString(line));
  return b.done();
}

function wkbMultiPolygon(polygons) {
  const b = new Buf().u8(LE).u32(6).u32(polygons.length);
  for (const poly of polygons) b.raw(wkbPolygon(poly));
  return b.done();
}

function wkbGeometryCollection(geometries) {
  const b = new Buf().u8(LE).u32(7).u32(geometries.length);
  for (const g of geometries) b.raw(g);
  return b.done();
}

/* ------------------------------ GPKG 头 + WKB ------------------------------ */

/**
 * 组装 GPKG 几何 blob。
 * flags：bit0=1 小端；bits1-3= envelope 指示位；bit4 = empty。
 * @param {Buffer} wkbBody
 * @param {{srsId?:number, envelope?:number[]|null, empty?:boolean, version?:number}} [opt]
 */
function gpkgBlob(wkbBody, opt = {}) {
  const { srsId = 4326, envelope = null, empty = false, version = 0, envelopeIndicator = null } = opt;
  let indicator = 0;
  if (envelope) {
    // 1=XY(32B) 2=XYZ(48B) 3=XYM(48B) 4=XYZM(64B)
    indicator = envelope.length === 4 ? 1 : envelope.length === 6 ? 2 : envelope.length === 8 ? 4 : 0;
  }
  if (envelopeIndicator !== null) indicator = envelopeIndicator;
  const flags = 0x01 | (indicator << 1) | (empty ? 0x10 : 0x00);
  const b = new Buf()
    .u8(0x47) // 'G'
    .u8(0x50) // 'P'
    .u8(version)
    .u8(flags)
    .i32(srsId);
  if (indicator >= 1) {
    // XY 4 个 double；XYZ / XYM 各 6 个；XYZM 8 个
    for (const v of envelope) b.f64(v);
  }
  if (wkbBody && wkbBody.length) b.raw(wkbBody);
  return b.done();
}

/** 大端 GPKG 头（flags bit0 = 0），几何体仍由 wkbBody 自己决定字节序 */
function gpkgBlobBE(wkbBody, { srsId = 4326 } = {}) {
  const head = Buffer.alloc(8);
  head.write('GP', 0, 'latin1');
  head.writeUInt8(0, 2);
  head.writeUInt8(0x00, 3); // 大端 + 无 envelope
  head.writeInt32BE(srsId, 4);
  return Buffer.concat([head, wkbBody]);
}

/* ============================== 造库 ============================== */

function buildFixture() {
  const dir = path.join(os.tmpdir(), 'dsh-geocatalog-gpkg-test');
  fs.mkdirSync(dir, { recursive: true });
  const gpkgPath = path.join(dir, 'fixture.gpkg');
  fs.rmSync(gpkgPath, { force: true });

  const db = new DatabaseSync(gpkgPath);
  db.exec(`
    PRAGMA application_id = 1196444487;
    PRAGMA user_version = 10200;

    CREATE TABLE gpkg_spatial_ref_sys (
      srs_name TEXT NOT NULL,
      srs_id INTEGER PRIMARY KEY,
      organization TEXT NOT NULL,
      organization_coordsys_id INTEGER NOT NULL,
      definition TEXT NOT NULL,
      description TEXT
    );

    CREATE TABLE gpkg_contents (
      table_name TEXT NOT NULL PRIMARY KEY,
      data_type TEXT NOT NULL,
      identifier TEXT UNIQUE,
      description TEXT DEFAULT '',
      last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE,
      srs_id INTEGER
    );

    CREATE TABLE gpkg_geometry_columns (
      table_name TEXT NOT NULL,
      column_name TEXT NOT NULL,
      geometry_type_name TEXT NOT NULL,
      srs_id INTEGER NOT NULL,
      z TINYINT NOT NULL,
      m TINYINT NOT NULL,
      PRIMARY KEY (table_name, column_name)
    );
  `);

  const insSrs = db.prepare(
    'INSERT INTO gpkg_spatial_ref_sys (srs_name, srs_id, organization, organization_coordsys_id, definition, description) VALUES (?,?,?,?,?,?)',
  );
  insSrs.run('Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined cartesian');
  insSrs.run('Undefined geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined geographic');
  insSrs.run('WGS 84 geodetic', 4326, 'EPSG', 4326, 'GEOGCS["WGS 84",...]', 'longitude/latitude');
  insSrs.run('WGS 84 / Pseudo-Mercator', 3857, 'EPSG', 3857, 'PROJCS["WGS 84 / Pseudo-Mercator",...]', 'web mercator');

  const insContents = db.prepare(
    'INSERT INTO gpkg_contents (table_name, data_type, identifier, description, min_x, min_y, max_x, max_y, srs_id) VALUES (?,?,?,?,?,?,?,?,?)',
  );
  insContents.run('places', 'features', 'places', '点要素图层', 1, 2, 7, 8, 4326);
  insContents.run('areas', 'features', 'areas', '面要素图层', 0, 0, 10, 10, 4326);
  insContents.run('trails', 'features', 'trails', '线要素图层（3857）', 100, 200, 110, 220, 3857);
  insContents.run('misc', 'features', 'misc', '混合几何图层', 0, 0, 9, 9, 4326);
  // 非矢量内容，必须被忽略
  insContents.run('tiles_a', 'tiles', 'tiles_a', '瓦片', null, null, null, null, 4326);

  const insGeomCol = db.prepare(
    'INSERT INTO gpkg_geometry_columns (table_name, column_name, geometry_type_name, srs_id, z, m) VALUES (?,?,?,?,?,?)',
  );
  insGeomCol.run('places', 'geom', 'POINT', 4326, 0, 0);
  insGeomCol.run('areas', 'geom', 'POLYGON', 4326, 0, 0);
  insGeomCol.run('trails', 'geom', 'LINESTRING', 3857, 0, 0);
  insGeomCol.run('misc', 'geom', 'GEOMETRY', 4326, 0, 0);

  db.exec(`
    CREATE TABLE places (
      fid INTEGER PRIMARY KEY AUTOINCREMENT,
      geom BLOB,
      name TEXT,
      pop INTEGER,
      ratio REAL,
      photo BLOB,
      note TEXT
    );
    CREATE TABLE areas (
      fid INTEGER PRIMARY KEY AUTOINCREMENT,
      geom BLOB,
      label TEXT
    );
    CREATE TABLE trails (
      fid INTEGER PRIMARY KEY AUTOINCREMENT,
      geom BLOB,
      label TEXT,
      "weird""name" TEXT
    );
    CREATE TABLE misc (
      fid INTEGER PRIMARY KEY AUTOINCREMENT,
      geom BLOB,
      kind TEXT
    );
  `);

  const insPlace = db.prepare(
    'INSERT INTO places (fid, geom, name, pop, ratio, photo, note) VALUES (?,?,?,?,?,?,?)',
  );
  // 1) 无 envelope
  insPlace.run(
    1,
    gpkgBlob(wkbPoint(1, 2), { srsId: 4326 }),
    'A 点',
    100,
    0.5,
    Buffer.from([0xde, 0xad, 0xbe, 0xef]),
    null,
  );
  // 2) XY envelope（32B），且 envelope 值故意写成与真实坐标一致
  insPlace.run(
    2,
    gpkgBlob(wkbPoint(3, 4), { srsId: 4326, envelope: [3, 4, 3, 4] }),
    'B 点',
    200,
    1.25,
    null,
    '带 envelope',
  );
  // 3) ISO WKB Z（1001），Z 值必须被消费掉
  insPlace.run(3, gpkgBlob(wkbPoint(5, 6, { z: 42 }), { srsId: 4326 }), 'C 点(Z)', 300, 2.5, null, null);
  // 4) EWKB：Z + SRID 高位标志，SRID 4 字节必须跳过
  insPlace.run(
    4,
    gpkgBlob(wkbPointEwkb(7, 8, { z: 99, srid: 4326 }), { srsId: 4326 }),
    'D 点(EWKB)',
    400,
    3.75,
    null,
    null,
  );

  const insArea = db.prepare('INSERT INTO areas (fid, geom, label) VALUES (?,?,?)');
  // 外环 + 内环（洞）
  insArea.run(
    1,
    gpkgBlob(
      wkbPolygon([
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
        [
          [2, 2],
          [4, 2],
          [4, 4],
          [2, 4],
          [2, 2],
        ],
      ]),
      { srsId: 4326, envelope: [0, 0, 10, 10] },
    ),
    '方框带洞',
  );

  const insTrail = db.prepare('INSERT INTO trails (fid, geom, label, "weird""name") VALUES (?,?,?,?)');
  insTrail.run(
    1,
    gpkgBlob(wkbLineString([[100, 200], [105, 210], [110, 220]]), { srsId: 3857 }),
    '路线一',
    '带引号列名',
  );

  const insMisc = db.prepare('INSERT INTO misc (fid, geom, kind) VALUES (?,?,?)');
  insMisc.run(1, gpkgBlob(wkbMultiPoint([[1, 1], [2, 2]]), { srsId: 4326 }), 'MultiPoint');
  insMisc.run(2, gpkgBlob(wkbMultiLineString([[[0, 0], [1, 1]]]), { srsId: 4326 }), 'MultiLineString');
  insMisc.run(
    3,
    gpkgBlob(wkbMultiPolygon([[[[0, 0], [1, 0], [1, 1], [0, 0]]]]), { srsId: 4326 }),
    'MultiPolygon',
  );
  insMisc.run(
    4,
    gpkgBlob(
      wkbGeometryCollection([wkbPoint(9, 9), wkbLineString([[5, 5], [6, 6]])]),
      { srsId: 4326 },
    ),
    'GeometryCollection',
  );
  // 空点：NaN 坐标 -> geometry null
  insMisc.run(5, gpkgBlob(wkbEmptyPoint(), { srsId: 4326 }), 'EmptyPoint');
  // NULL 几何
  insMisc.run(6, null, 'NullGeom');
  // 坏几何：魔数正确但 WKB 被截断，应记 warning 并降级为 geometry null
  insMisc.run(7, gpkgBlob(Buffer.from([0x01])), 'BrokenGeom');

  db.close();
  return gpkgPath;
}

/* ============================== 跑测试 ============================== */

function main() {
  const gpkgPath = buildFixture();

  /* ---------- 1. listGpkgLayers ---------- */
  const layers = listGpkgLayers(gpkgPath);
  eq(
    layers.map((l) => l.name),
    ['areas', 'misc', 'places', 'trails'],
    '图层名列表（按表名排序，tiles 被忽略）',
  );
  eq(layers.length, 4, '矢量图层数 = 4');

  const byName = Object.fromEntries(layers.map((l) => [l.name, l]));
  eq(byName.places.geometryColumn, 'geom', 'places 几何列 = geom');
  eq(byName.places.geometryType, 'POINT', 'places geometryType = POINT');
  eq(byName.areas.geometryType, 'POLYGON', 'areas geometryType = POLYGON');
  eq(byName.misc.geometryType, 'GEOMETRY', 'misc geometryType = GEOMETRY');
  eq(byName.places.srsId, 4326, 'places srsId = 4326');
  eq(byName.places.srsName, 'EPSG:4326', 'places srsName = EPSG:4326');
  eq(byName.trails.srsName, 'EPSG:3857', 'trails srsName = EPSG:3857');
  eq(byName.places.featureCount, 4, 'places featureCount = 4');
  eq(byName.areas.featureCount, 1, 'areas featureCount = 1');
  eq(byName.misc.featureCount, 7, 'misc featureCount = 7');
  eq(byName.places.identifier, 'places', 'places identifier');
  eq(byName.places.description, '点要素图层', 'places description');

  eq(byName.places.bbox, [1, 2, 7, 8], 'places bbox');
  eq(byName.areas.bbox, [0, 0, 10, 10], 'areas bbox');
  eq(byName.trails.bbox, [100, 200, 110, 220], 'trails bbox');
  eq(byName.misc.bbox, [0, 0, 9, 9], 'misc bbox（Multi*/GC 递归）');

  /* ---------- 2. readGpkgLayer：places ---------- */
  const places = readGpkgLayer(gpkgPath, 'places');
  eq(places.type, 'FeatureCollection', 'places type = FeatureCollection');
  eq(places.layer, 'places', 'places layer 名');
  eq(places.total, 4, 'places total = 4');
  eq(places.truncated, false, 'places 未截断');
  eq(places.features.length, 4, 'places 要素数 = 4');
  eq(places.crs, { type: 'name', properties: { name: 'EPSG:4326' } }, 'places crs');
  eq(places.warnings, [], 'places 无 warning');

  const p1 = places.features[0];
  eq(p1.type, 'Feature', 'feature.type = Feature');
  eq(p1.id, 1, 'feature.id 来自 fid');
  eq(p1.geometry, { type: 'Point', coordinates: [1, 2] }, '第 1 点坐标');
  eq(p1.properties.name, 'A 点', '第 1 点 name');
  eq(p1.properties.pop, 100, '第 1 点 pop（整数）');
  eq(p1.properties.ratio, 0.5, '第 1 点 ratio（实数）');
  eq(p1.properties.photo, '<blob 4 bytes>', 'BLOB 属性折叠为摘要');
  eq(p1.properties.note, null, 'NULL 属性保持 null');
  ok(!('geom' in p1.properties), '几何列不出现在 properties 里');

  eq(places.features[1].geometry, { type: 'Point', coordinates: [3, 4] }, '第 2 点坐标（跳过 32B envelope）');
  eq(places.features[2].geometry, { type: 'Point', coordinates: [5, 6] }, '第 3 点坐标（ISO Z 1001）');
  eq(places.features[3].geometry, { type: 'Point', coordinates: [7, 8] }, '第 4 点坐标（EWKB Z+SRID）');

  /* ---------- 3. readGpkgLayer：areas（环） ---------- */
  const areas = readGpkgLayer(gpkgPath, 'areas');
  const poly = areas.features[0].geometry;
  eq(poly.type, 'Polygon', 'areas 几何类型');
  eq(poly.coordinates.length, 2, 'Polygon 环数 = 2（外环 + 洞）');
  eq(poly.coordinates[0].length, 5, '外环 5 个坐标');
  eq(poly.coordinates[0][0], [0, 0], '外环首点');
  eq(poly.coordinates[0][2], [10, 10], '外环第 3 点');
  eq(poly.coordinates[1][0], [2, 2], '内环首点');
  eq(areas.features[0].properties.label, '方框带洞', 'areas 属性 label');

  /* ---------- 4. readGpkgLayer：trails（3857 warning + 引号列名） ---------- */
  const trails = readGpkgLayer(gpkgPath, 'trails');
  eq(trails.crs, { type: 'name', properties: { name: 'EPSG:3857' } }, 'trails crs = EPSG:3857');
  eq(trails.warnings, ['坐标系为 EPSG:3857，未做重投影'], 'trails 未重投影 warning');
  eq(
    trails.features[0].geometry,
    { type: 'LineString', coordinates: [[100, 200], [105, 210], [110, 220]] },
    'LineString 坐标',
  );
  eq(trails.features[0].properties['weird"name'], '带引号列名', '含双引号的列名');

  /* ---------- 5. readGpkgLayer：misc（嵌套几何 / 空几何 / NULL） ---------- */
  const misc = readGpkgLayer(gpkgPath, 'misc');
  eq(misc.features.length, 7, 'misc 要素数 = 7');
  eq(
    misc.features[0].geometry,
    { type: 'MultiPoint', coordinates: [[1, 1], [2, 2]] },
    'MultiPoint 递归',
  );
  eq(
    misc.features[1].geometry,
    { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]]] },
    'MultiLineString 递归',
  );
  eq(
    misc.features[2].geometry,
    { type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]]] },
    'MultiPolygon 递归',
  );
  eq(
    misc.features[3].geometry,
    {
      type: 'GeometryCollection',
      geometries: [
        { type: 'Point', coordinates: [9, 9] },
        { type: 'LineString', coordinates: [[5, 5], [6, 6]] },
      ],
    },
    'GeometryCollection 递归',
  );
  eq(misc.features[4].geometry, null, '空点（NaN 坐标）-> geometry null');
  eq(misc.features[5].geometry, null, 'NULL 几何 -> geometry null');
  eq(misc.features[6].geometry, null, '坏几何降级为 null');
  eq(misc.features[6].properties.kind, 'BrokenGeom', '坏几何行的属性仍保留');
  ok(
    misc.warnings.length === 1 && misc.warnings[0].includes('几何解析失败'),
    '坏几何产生解析失败 warning',
  );

  /* ---------- 6. 省略 layerName -> 第一个矢量图层 ---------- */
  const first = readGpkgLayer(gpkgPath);
  eq(first.layer, 'areas', '省略 layerName 时取第一个图层 areas');

  /* ---------- 7. limit / truncated ---------- */
  const limited = readGpkgLayer(gpkgPath, 'places', { limit: 2 });
  eq(limited.features.length, 2, 'limit=2 时只读 2 条');
  eq(limited.total, 4, 'limit 时 total 仍是全量');
  eq(limited.truncated, true, 'limit 时 truncated = true');
  const unlimited = readGpkgLayer(gpkgPath, 'places', { limit: 0 });
  eq(unlimited.features.length, 4, 'limit=0 表示不限制');

  /* ---------- 8. 直接解析几何 blob ---------- */
  const rawPoint = parseGpkgGeometry(gpkgBlob(wkbPoint(11.5, -22.25), { srsId: 4326 }));
  eq(rawPoint, { type: 'Point', coordinates: [11.5, -22.25] }, 'parseGpkgGeometry 直接调用');
  const ewkbNoZ = parseGpkgGeometry(gpkgBlob(wkbPointEwkb(1.5, 2.5, { srid: 4326 })));
  eq(ewkbNoZ, { type: 'Point', coordinates: [1.5, 2.5] }, 'EWKB 仅 SRID（跳过 4 字节）');
  const isoM = parseGpkgGeometry(gpkgBlob(wkbPoint(3.5, 4.5, { m: 7 })));
  eq(isoM, { type: 'Point', coordinates: [3.5, 4.5] }, 'ISO M(2001) 丢弃 M 值');
  const isoZM = parseGpkgGeometry(gpkgBlob(wkbPoint(5.5, 6.5, { z: 1, m: 2 })));
  eq(isoZM, { type: 'Point', coordinates: [5.5, 6.5] }, 'ISO ZM(3001) 丢弃 Z/M');
  // XYZ envelope（48B）也要正确跳过
  const withXyzEnv = parseGpkgGeometry(
    gpkgBlob(wkbPoint(13, 14), { srsId: 4326, envelope: [13, 14, 0, 13, 14, 0] }),
  );
  eq(withXyzEnv, { type: 'Point', coordinates: [13, 14] }, 'XYZ envelope(48B) 跳过');
  // XYZM envelope（64B）
  const withXyzmEnv = parseGpkgGeometry(
    gpkgBlob(wkbPoint(15, 16), { srsId: 4326, envelope: [15, 16, 0, 0, 15, 16, 0, 0] }),
  );
  eq(withXyzmEnv, { type: 'Point', coordinates: [15, 16] }, 'XYZM envelope(64B) 跳过');
  // XYM envelope（指示位 3，同样是 48B）
  const withXymEnv = parseGpkgGeometry(
    gpkgBlob(wkbPoint(17, 18), {
      srsId: 4326,
      envelope: [17, 18, 0, 17, 18, 0],
      envelopeIndicator: 3,
    }),
  );
  eq(withXymEnv, { type: 'Point', coordinates: [17, 18] }, 'XYM envelope(48B, 指示位3) 跳过');
  // 大端 WKB + 大端 GPKG 头
  eq(
    parseGpkgGeometry(gpkgBlobBE(wkbPointBE(21.5, -33.25))),
    { type: 'Point', coordinates: [21.5, -33.25] },
    '大端 GPKG 头 + 大端 WKB',
  );
  // 大端 GPKG 头 + 小端 WKB（头部字节序与 WKB 字节序互不影响）
  eq(
    parseGpkgGeometry(gpkgBlobBE(wkbPoint(6.5, 7.5))),
    { type: 'Point', coordinates: [6.5, 7.5] },
    '大端 GPKG 头 + 小端 WKB',
  );
  // empty 标记 + 无 WKB
  eq(
    parseGpkgGeometry(gpkgBlob(null, { srsId: 4326, empty: true })),
    null,
    'empty 标记且无 WKB -> null',
  );

  /* ---------- 9. 报错路径 ---------- */
  throwsWith(
    () => listGpkgLayers(path.join(os.tmpdir(), 'dsh-geocatalog-gpkg-test', 'missing.gpkg')),
    '不存在',
    '文件不存在报错',
  );

  const plainSqlite = path.join(os.tmpdir(), 'dsh-geocatalog-gpkg-test', 'plain.sqlite');
  fs.rmSync(plainSqlite, { force: true });
  const plain = new DatabaseSync(plainSqlite);
  plain.exec('CREATE TABLE foo (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO foo (v) VALUES (\'x\');');
  plain.close();
  throwsWith(
    () => listGpkgLayers(plainSqlite),
    '缺少 gpkg_contents',
    '普通 SQLite 库缺 gpkg_contents 时报错',
  );

  throwsWith(
    () => readGpkgLayer(gpkgPath, 'nope'),
    '找不到图层',
    '请求不存在的图层报错',
  );

  throwsWith(
    () => parseGpkgGeometry(Buffer.from('XX\0\0\0\0\0\0\0', 'latin1')),
    '魔数错误',
    '几何魔数错误报错',
  );

  /* ---------- 10. 缺 gpkg_spatial_ref_sys：srs 名退化 ---------- */
  const noSrsPath = path.join(path.dirname(gpkgPath), 'no-srs.gpkg');
  fs.rmSync(noSrsPath, { force: true });
  const noSrs = new DatabaseSync(noSrsPath);
  noSrs.exec(`
    CREATE TABLE gpkg_contents (
      table_name TEXT PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT,
      description TEXT, srs_id INTEGER
    );
    CREATE TABLE gpkg_geometry_columns (
      table_name TEXT NOT NULL, column_name TEXT NOT NULL,
      geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL
    );
    CREATE TABLE pts (fid INTEGER PRIMARY KEY, geom BLOB, name TEXT);
  `);
  noSrs
    .prepare('INSERT INTO gpkg_contents (table_name, data_type, identifier, srs_id) VALUES (?,?,?,?)')
    .run('pts', 'features', 'pts', 3857);
  noSrs
    .prepare('INSERT INTO gpkg_geometry_columns (table_name, column_name, geometry_type_name, srs_id) VALUES (?,?,?,?)')
    .run('pts', 'geom', 'POINT', 3857);
  noSrs
    .prepare('INSERT INTO pts (fid, geom, name) VALUES (?,?,?)')
    .run(1, gpkgBlob(wkbPoint(2, 3), { srsId: 3857 }), 'p');
  noSrs.close();

  const noSrsLayers = listGpkgLayers(noSrsPath);
  eq(noSrsLayers.length, 1, '缺 srs 表时仍能发现图层');
  eq(noSrsLayers[0].srsId, 3857, '缺 srs 表时 srsId 正确');
  eq(noSrsLayers[0].srsName, 'srs:3857', '缺 srs 表时 srsName 退化为 srs:3857');
  eq(noSrsLayers[0].bbox, [2, 3, 2, 3], '缺 srs 表时 bbox 正常');
  const noSrsRead = readGpkgLayer(noSrsPath);
  eq(noSrsRead.layer, 'pts', '缺 srs 表时能读图层');
  eq(noSrsRead.crs, { type: 'name', properties: { name: 'srs:3857' } }, '缺 srs 表时 crs 退化');
  eq(noSrsRead.warnings, ['坐标系为 srs:3857，未做重投影'], '缺 srs 表时 warning 用退化名');

  /* ---------- 11. 缺 gpkg_geometry_columns：清晰报错 ---------- */
  const noGeomColPath = path.join(path.dirname(gpkgPath), 'no-geomcol.gpkg');
  fs.rmSync(noGeomColPath, { force: true });
  const noGeomCol = new DatabaseSync(noGeomColPath);
  noGeomCol.exec(`
    CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT NOT NULL, srs_id INTEGER);
    CREATE TABLE pts (fid INTEGER PRIMARY KEY, geom BLOB);
  `);
  noGeomCol.close();
  throwsWith(
    () => listGpkgLayers(noGeomColPath),
    '缺少 gpkg_geometry_columns',
    '缺 gpkg_geometry_columns 时报错',
  );

  /* ---------- 12. 只有 tiles 没有 features：读取时清晰报错 ---------- */
  const tilesOnlyPath = path.join(path.dirname(gpkgPath), 'tiles-only.gpkg');
  fs.rmSync(tilesOnlyPath, { force: true });
  const tilesOnly = new DatabaseSync(tilesOnlyPath);
  tilesOnly.exec(`
    CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT NOT NULL, srs_id INTEGER);
    CREATE TABLE gpkg_geometry_columns (
      table_name TEXT NOT NULL, column_name TEXT NOT NULL,
      geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL
    );
    INSERT INTO gpkg_contents (table_name, data_type, srs_id) VALUES ('tiles_a', 'tiles', 4326);
  `);
  tilesOnly.close();
  eq(listGpkgLayers(tilesOnlyPath), [], '无矢量图层时 listGpkgLayers 返回空数组');
  throwsWith(
    () => readGpkgLayer(tilesOnlyPath),
    '没有矢量图层',
    '无矢量图层时 readGpkgLayer 报错',
  );

  /* ---------- 13. 只读校验：文件未被改动 ---------- */
  const before = fs.statSync(gpkgPath).size;
  listGpkgLayers(gpkgPath);
  readGpkgLayer(gpkgPath, 'places');
  eq(fs.statSync(gpkgPath).size, before, '只读访问不改变文件大小');
  ok(
    !fs.existsSync(`${gpkgPath}-wal`) && !fs.existsSync(`${gpkgPath}-shm`),
    '只读访问不产生 -wal / -shm',
  );

  /* ---------- 汇总 ---------- */
  const label = `fixture: ${gpkgPath}`;
  if (failures.length === 0) {
    process.stdout.write(`ok  全部通过（${passed} 条断言）\n${label}\n`);
    process.exit(0);
  } else {
    process.stdout.write(`FAILED  ${failures.length} 条失败 / ${passed + failures.length} 条断言\n${label}\n`);
    for (const f of failures) process.stdout.write(`  - ${f}\n`);
    process.exit(1);
  }
}

main();
