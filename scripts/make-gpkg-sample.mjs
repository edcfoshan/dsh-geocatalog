/**
 * make-gpkg-sample.mjs — 生成示例 GeoPackage（含 2 个矢量图层 + 若干质量问题）
 * 运行： node scripts/make-gpkg-sample.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '..', 'data');
const FILE = path.join(DATA, 'urban_facilities.gpkg');
if (fs.existsSync(FILE)) fs.rmSync(FILE);

/* ---------------------------- WKB 构造 ---------------------------- */

function wkbPoint(x, y) {
  const b = Buffer.alloc(21);
  b.writeUInt8(1, 0);
  b.writeUInt32LE(1, 1);
  b.writeDoubleLE(x, 5);
  b.writeDoubleLE(y, 13);
  return b;
}

function wkbPolygon(rings) {
  const parts = [Buffer.alloc(5)];
  parts[0].writeUInt8(1, 0);
  parts[0].writeUInt32LE(3, 1);
  const cnt = Buffer.alloc(4);
  cnt.writeUInt32LE(rings.length, 0);
  parts.push(cnt);
  for (const ring of rings) {
    const n = Buffer.alloc(4);
    n.writeUInt32LE(ring.length, 0);
    parts.push(n);
    for (const p of ring) {
      const pb = Buffer.alloc(16);
      pb.writeDoubleLE(p[0], 0);
      pb.writeDoubleLE(p[1], 8);
      parts.push(pb);
    }
  }
  return Buffer.concat(parts);
}

/** GPKG 几何头：'GP' + version(0) + flags + srsId + (可选 envelope) + WKB */
function gpkgGeom(wkb, srsId = 4326, envelope = null) {
  let flags = 1; // 小端
  let envBuf = Buffer.alloc(0);
  if (envelope) {
    flags |= 1 << 1; // XY envelope
    envBuf = Buffer.alloc(32);
    envBuf.writeDoubleLE(envelope[0], 0);
    envBuf.writeDoubleLE(envelope[1], 8);
    envBuf.writeDoubleLE(envelope[2], 16);
    envBuf.writeDoubleLE(envelope[3], 24);
  }
  const head = Buffer.alloc(8);
  head.write('GP', 0, 'latin1');
  head.writeUInt8(0, 2);
  head.writeUInt8(flags, 3);
  head.writeInt32LE(srsId, 4);
  return Buffer.concat([head, envBuf, wkb]);
}

/* ---------------------------- 数据 ---------------------------- */

const facilities = [
  ['F001', '武昌火车站', '交通', 114.32, 30.53, 12.4, '2024-01-15'],
  ['F002', '汉口火车站', '交通', 114.25, 30.62, 18.9, '2024-02-20'],
  ['F003', '武汉站', '交通', 114.42, 30.61, 22.1, '2024-03-05'],
  ['F004', '光谷广场', '商业', 114.4, 30.5, 6.2, '2024-03-11'],
  ['F005', '江汉路步行街', '商业', 114.28, 30.58, 3.8, '2024-04-01'],
  ['F006', '楚河汉街', '商业', 114.33, 30.56, 9.5, '2024-04-18'],
  ['F007', '东湖风景区', '公园', 114.38, 30.55, 88.0, '2024-05-02'],
  ['F008', '黄鹤楼', '景点', 114.3, 30.54, 1.2, '2024-05-19'],
  ['F009', '武汉大学', '教育', 114.36, 30.54, 340.0, '2024-06-06'],
  ['F010', '华中科技大学', '教育', 114.43, 30.51, 470.0, '2024-06-21'],
  ['F011', '同济医院', '医疗', 114.27, 30.58, 15.3, '2024-07-04'],
  ['F012', '协和医院', '医疗', 114.28, 30.59, 14.7, '2024-07-22'],
];

const districts = [
  { id: 'D01', name: '武昌区', code: '420106', pop: 1090000, ring: rect(114.28, 30.5, 0.1, 0.07) },
  { id: 'D02', name: '洪山区', code: '420111', pop: 1210000, ring: rect(114.38, 30.48, 0.12, 0.08) },
  { id: 'D03', name: '江岸区', code: '420102', pop: 960000, ring: rect(114.24, 30.6, 0.08, 0.06) },
  { id: 'D04', name: '江汉区', code: '420103', pop: 720000, ring: rect(114.24, 30.56, 0.06, 0.05) },
];

function rect(x, y, w, hgt) {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + hgt],
    [x, y + hgt],
    [x, y],
  ];
}

/* ---------------------------- 建库 ---------------------------- */

const db = new DatabaseSync(FILE);
db.exec(`
CREATE TABLE gpkg_spatial_ref_sys (
  srs_name TEXT NOT NULL,
  srs_id INTEGER NOT NULL PRIMARY KEY,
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
  CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name)
);
`);

db.exec(`
INSERT INTO gpkg_spatial_ref_sys VALUES
 ('WGS 84 geodetic', 4326, 'EPSG', 4326, 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]', 'WGS84'),
 ('Undefined cartesian', -1, 'NONE', -1, 'undefined', 'undefined cartesian'),
 ('Undefined geographic', 0, 'NONE', 0, 'undefined', 'undefined geographic');
`);

db.exec(`
CREATE TABLE facilities (
  fid INTEGER PRIMARY KEY AUTOINCREMENT,
  geom BLOB,
  facility_id TEXT,
  name TEXT,
  category TEXT,
  area_ha REAL,
  opened_at TEXT
);
CREATE TABLE districts (
  fid INTEGER PRIMARY KEY AUTOINCREMENT,
  geom BLOB,
  district_id TEXT,
  name TEXT,
  adcode TEXT,
  population INTEGER
);
`);

const insF = db.prepare('INSERT INTO facilities (geom, facility_id, name, category, area_ha, opened_at) VALUES (?, ?, ?, ?, ?, ?)');
for (const [id, name, cat, lon, lat, area, date] of facilities) {
  insF.run(gpkgGeom(wkbPoint(lon, lat)), id, name, cat, area, date);
}

const insD = db.prepare('INSERT INTO districts (geom, district_id, name, adcode, population) VALUES (?, ?, ?, ?, ?)');
for (const d of districts) {
  const env = bboxOfRing(d.ring);
  insD.run(gpkgGeom(wkbPolygon([d.ring]), 4326, env), d.id, d.name, d.code, d.pop);
}

function bboxOfRing(ring) {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const p of ring) {
    w = Math.min(w, p[0]);
    s = Math.min(s, p[1]);
    e = Math.max(e, p[0]);
    n = Math.max(n, p[1]);
  }
  return [w, s, e, n];
}

db.exec(`
INSERT INTO gpkg_contents (table_name, data_type, identifier, description, srs_id, min_x, min_y, max_x, max_y) VALUES
 ('facilities', 'features', '城市设施点', '武汉市中心城区设施点位（示例）', 4326, 114.25, 30.5, 114.43, 30.62),
 ('districts', 'features', '行政区面', '武汉市中心城区行政边界（示例，含质量问题）', 4326, 114.24, 30.48, 114.5, 30.66);
INSERT INTO gpkg_geometry_columns VALUES
 ('facilities', 'geom', 'POINT', 4326, 0, 0),
 ('districts', 'geom', 'POLYGON', 4326, 0, 0);
`);

db.close();

const st = fs.statSync(FILE);
console.log(`  ✓ urban_facilities.gpkg (${(st.size / 1024).toFixed(1)} KB, 2 图层)`);