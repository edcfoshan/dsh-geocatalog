/**
 * make-extra-samples.mjs — 生成 Shapefile 与 GeoPackage 示例数据
 * 运行： node scripts/make-extra-samples.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '..', 'data');
fs.mkdirSync(DATA, { recursive: true });

/* ============================ 通用：写 .shp ============================ */

function writeShp(file, shapeType, records) {
  const parts = [];
  let offsetWords = 50; // 100 字节头
  const recordBuffers = [];
  let recNo = 1;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const track = (x, y) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const rec of records) {
    let content;
    if (shapeType === 1) {
      content = Buffer.alloc(4 + 16);
      content.writeInt32LE(1, 0);
      content.writeDoubleLE(rec[0], 4);
      content.writeDoubleLE(rec[1], 12);
      track(rec[0], rec[1]);
    } else if (shapeType === 3 || shapeType === 5) {
      // rec = [[x,y],...] 单部件
      const n = rec.length;
      content = Buffer.alloc(4 + 32 + 4 + 4 + 4 + n * 16);
      let o = 0;
      content.writeInt32LE(shapeType, o);
      o += 4;
      // bbox
      let bx0 = Infinity;
      let by0 = Infinity;
      let bx1 = -Infinity;
      let by1 = -Infinity;
      for (const p of rec) {
        bx0 = Math.min(bx0, p[0]);
        by0 = Math.min(by0, p[1]);
        bx1 = Math.max(bx1, p[0]);
        by1 = Math.max(by1, p[1]);
        track(p[0], p[1]);
      }
      content.writeDoubleLE(bx0, o);
      content.writeDoubleLE(by0, o + 8);
      content.writeDoubleLE(bx1, o + 16);
      content.writeDoubleLE(by1, o + 24);
      o += 32;
      content.writeInt32LE(1, o); // numParts
      o += 4;
      content.writeInt32LE(n, o); // numPoints
      o += 4;
      content.writeInt32LE(0, o); // part start
      o += 4;
      for (const p of rec) {
        content.writeDoubleLE(p[0], o);
        content.writeDoubleLE(p[1], o + 8);
        o += 16;
      }
    } else {
      throw new Error('unsupported shapeType ' + shapeType);
    }
    const header = Buffer.alloc(8);
    header.writeInt32BE(recNo, 0);
    header.writeInt32BE(content.length / 2, 4);
    recordBuffers.push(header, content);
    recNo++;
  }

  const bodyLen = recordBuffers.reduce((a, b) => a + b.length, 0);
  const header = Buffer.alloc(100);
  header.writeInt32BE(9994, 0);
  header.writeInt32BE((100 + bodyLen) / 2, 24);
  header.writeInt32LE(1000, 28);
  header.writeInt32LE(shapeType, 32);
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }
  header.writeDoubleLE(minX, 36);
  header.writeDoubleLE(minY, 44);
  header.writeDoubleLE(maxX, 52);
  header.writeDoubleLE(maxY, 60);

  fs.writeFileSync(file, Buffer.concat([header, ...recordBuffers]));
}

/* ============================ 通用：写 .dbf ============================ */

function writeDbf(file, fields, records, encoding = 'utf8') {
  // 字段: {name, type, length, decimals}
  const headerLen = 32 + fields.length * 32 + 1;
  const recLen = 1 + fields.reduce((a, f) => a + f.length, 0);
  const buf = Buffer.alloc(headerLen + records.length * recLen + 1);
  const now = new Date();
  buf.writeUInt8(0x03, 0);
  buf.writeUInt8(now.getFullYear() - 1900, 1);
  buf.writeUInt8(now.getMonth() + 1, 2);
  buf.writeUInt8(now.getDate(), 3);
  buf.writeUInt32LE(records.length, 4);
  buf.writeUInt16LE(headerLen, 8);
  buf.writeUInt16LE(recLen, 10);
  let o = 32;
  for (const f of fields) {
    const nameBuf = Buffer.alloc(11);
    const src = Buffer.from(f.name, 'ascii');
    src.copy(nameBuf, 0, 0, Math.min(10, src.length));
    nameBuf.copy(buf, o);
    buf.writeUInt8(f.type.charCodeAt(0), o + 11);
    buf.writeUInt32LE(0, o + 12);
    buf.writeUInt8(f.length, o + 16);
    buf.writeUInt8(f.decimals || 0, o + 17);
    o += 32;
  }
  buf.writeUInt8(0x0d, o);
  o = headerLen;
  for (const rec of records) {
    buf.writeUInt8(0x20, o); // 未删除
    let p = o + 1;
    for (const f of fields) {
      const raw = rec[f.name];
      let text = raw === null || raw === undefined ? '' : String(raw);
      if (f.type === 'N') {
        text = text.trim();
        text = text.padStart(f.length, ' ');
      } else {
        // C 类型：按目标编码截断
        while (Buffer.byteLength(text, encoding) > f.length && text.length > 0) text = text.slice(0, -1);
        const bytes = Buffer.from(text, encoding);
        bytes.copy(buf, p, 0, Math.min(bytes.length, f.length));
        for (let k = bytes.length; k < f.length; k++) buf.writeUInt8(0x20, p + k);
        p += f.length;
        continue;
      }
      const bytes = Buffer.from(text, 'latin1');
      bytes.copy(buf, p, 0, Math.min(bytes.length, f.length));
      p += f.length;
    }
    o += recLen;
  }
  buf.writeUInt8(0x1a, o);
  fs.writeFileSync(file, buf);
}

/* ============================ 1. 点 Shapefile ============================ */

const stations = [
  ['S001', '武汉关', '长江', 114.29, 30.58, 26.4],
  ['S002', '汉口', '长江', 114.27, 30.62, 25.9],
  ['S003', '九江', '长江', 116.0, 29.71, 19.2],
  ['S004', '安庆', '长江', 117.05, 30.52, 17.8],
  ['S005', '芜湖', '长江', 118.37, 31.33, 12.1],
  ['S006', '南京', '长江', 118.78, 32.06, 9.7],
  ['S007', '镇江', '长江', 119.45, 32.2, 8.4],
  ['S008', '南通', '长江', 120.86, 31.98, 6.2],
  ['S009', '上海', '长江', 121.49, 31.24, 4.1],
  ['S010', '宜昌', '长江', 111.29, 30.7, 43.5],
];

writeShp(
  path.join(DATA, 'hydro_stations.shp'),
  1,
  stations.map((s) => [s[3], s[4]]),
);
writeDbf(
  path.join(DATA, 'hydro_stations.dbf'),
  [
    { name: 'STATION_ID', type: 'C', length: 12 },
    { name: 'NAME', type: 'C', length: 24 },
    { name: 'RIVER', type: 'C', length: 16 },
    { name: 'WATER_LVL', type: 'N', length: 10, decimals: 2 },
  ],
  stations.map((s) => ({ STATION_ID: s[0], NAME: s[1], RIVER: s[2], WATER_LVL: s[5] })),
);
fs.writeFileSync(
  path.join(DATA, 'hydro_stations.prj'),
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]',
  'utf8',
);
fs.writeFileSync(path.join(DATA, 'hydro_stations.cpg'), 'UTF-8', 'utf8');
console.log('  ✓ hydro_stations.shp/.dbf/.prj/.cpg  (10 点)');

/* ============================ 2. 面 Shapefile ============================ */

function square(x0, y0, size) {
  return [
    [x0, y0],
    [x0 + size, y0],
    [x0 + size, y0 + size],
    [x0, y0 + size],
    [x0, y0],
  ];
}

const zones = [
  { id: 'Z01', name: '洪山区', code: '420111', area: 570.0, ring: square(114.3, 30.45, 0.1) },
  { id: 'Z02', name: '武昌区', code: '420106', area: 82.4, ring: square(114.3, 30.55, 0.1) },
  { id: 'Z03', name: '江岸区', code: '420102', area: 70.2, ring: square(114.28, 30.62, 0.09) },
  { id: 'Z04', name: '江汉区', code: '420103', area: 28.3, ring: square(114.26, 30.6, 0.05) },
  { id: 'Z05', name: '汉阳区', code: '420105', area: 108.0, ring: square(114.2, 30.53, 0.09) },
];

// 真正写成 Web Mercator 坐标（米），配合 .prj 的 EPSG:3857，验证重投影链路
const R = 6378137;
const toMerc = (lon, lat) => [
  (lon * Math.PI * R) / 180,
  R * Math.log(Math.tan(Math.PI / 4 + ((lat * Math.PI) / 180) / 2)),
];

writeShp(
  path.join(DATA, 'wuhan_zones.shp'),
  5,
  zones.map((z) => z.ring.map(([lon, lat]) => toMerc(lon, lat))),
);
writeDbf(
  path.join(DATA, 'wuhan_zones.dbf'),
  [
    { name: 'ZONE_ID', type: 'C', length: 8 },
    { name: 'NAME', type: 'C', length: 20 },
    { name: 'ADCODE', type: 'C', length: 10 },
    { name: 'AREA_KM2', type: 'N', length: 12, decimals: 2 },
  ],
  zones.map((z) => ({ ZONE_ID: z.id, NAME: z.name, ADCODE: z.code, AREA_KM2: z.area })),
);
fs.writeFileSync(path.join(DATA, 'wuhan_zones.cpg'), 'UTF-8', 'utf8');
fs.writeFileSync(
  path.join(DATA, 'wuhan_zones.prj'),
  'PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Mercator_Auxiliary_Sphere"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",0.0],PARAMETER["Standard_Parallel_1",0.0],PARAMETER["Auxiliary_Sphere_Type",0.0],UNIT["Meter",1.0],AUTHORITY["EPSG",3857]]',
  'utf8',
);
console.log('  ✓ wuhan_zones.shp/.dbf/.prj  (5 面，EPSG:3857)');

console.log('\nShapefile 示例生成完成 →', DATA);