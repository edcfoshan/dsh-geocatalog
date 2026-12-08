/**
 * crs.mjs — 坐标系识别与坐标变换（参考 QGIS 的 QgsCoordinateReferenceSystem /
 * QgsCoordinateTransform 思路：先解析 CRS 身份，再按投影族选变换器）
 *
 * 支持：
 *   EPSG:4326  WGS84 地理坐标
 *   EPSG:3857  Web Mercator
 *   EPSG:4490  CGCS2000 地理坐标
 *   EPSG:326xx / 327xx  WGS84 UTM 北/南半球
 *   EPSG:4547-4554  CGCS2000 3 度带高斯-克吕格（CM 114/117/120/123/126/129/132/135）
 *   EPSG:4501-4512  CGCS2000 6 度带高斯-克吕格
 *
 * 变换实现基于标准公式（Snyder / EPSG Guidance Note 7-2），不依赖 PROJ。
 */

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

/* ------------------------------ CRS 身份 ------------------------------ */

/** WGS84 椭球 */
const WGS84 = { a: 6378137, f: 1 / 298.257223563 };
/** CGCS2000 椭球（与 WGS84 差异在厘米级，工程上等价） */
const CGCS2000 = { a: 6378137, f: 1 / 298.257222101 };

/** UTM 中央经线：zone n → (n-1)*6 - 180 + 3 */
function utmCentralMeridian(zone, south) {
  return (zone - 1) * 6 - 180 + 3;
}

/**
 * 解析 CRS 描述为规范对象。
 * @param {string|object|null} input 'EPSG:3857' / 'urn:ogc:def:crs:EPSG::3857' / WKT / {epsg:3857}
 */
export function parseCrs(input) {
  if (!input) return { id: 'EPSG:4326', kind: 'geographic', ellipsoid: WGS84, name: 'WGS84 (默认)' };
  let text = '';
  if (typeof input === 'string') text = input;
  else if (typeof input === 'object') {
    if (input.epsg) text = `EPSG:${input.epsg}`;
    else if (input.properties && input.properties.name) text = String(input.properties.name);
    else if (input.name) text = String(input.name);
  }
  text = String(text).trim();

  // WKT 优先：PROJCS 里往往内嵌 GEOGCS，直接抓数字会抓错
  if (/PROJCS|PROJCRS/i.test(text)) {
    const code = outermostEpsg(text);
    if (code) return fromEpsg(code, text);
    if (/Mercator/i.test(text) && /3857|900913|Pseudo/i.test(text)) return fromEpsg(3857, text);
    if (/Gauss|Transverse_Mercator/i.test(text)) {
      const cm = text.match(/Central_Meridian"?\s*,\s*(-?[\d.]+)/i);
      return {
        id: cm ? `CUSTOM:TM:${Number(cm[1])}` : 'CUSTOM:TM',
        kind: 'projected',
        family: 'transverse-mercator',
        ellipsoid: /CGCS2000|China_2000/i.test(text) ? CGCS2000 : WGS84,
        centralMeridian: cm ? Number(cm[1]) : 0,
        scaleFactor: 1,
        falseEasting: 500000,
        falseNorthing: 0,
        name: '高斯-克吕格（WKT 解析）',
        wkt: text.slice(0, 200),
      };
    }
    return { id: 'UNKNOWN:PROJECTED', kind: 'projected', family: 'unknown', name: '未知投影坐标系', wkt: text.slice(0, 200) };
  }
  if (/GEOGCS|GEOGCRS|GEOGCRS/i.test(text)) return fromEpsg(outermostEpsg(text) || 4326, text);

  // 直接 EPSG 码
  const m = text.match(/EPSG\s*[:_]{1,2}\s*(\d{3,6})/i) || text.match(/^(\d{4,6})$/);
  if (m) return fromEpsg(Number(m[1]), text);

  return { id: 'UNKNOWN', kind: 'unknown', name: text.slice(0, 60) || '未知' };
}

/** 取 WKT 最外层的 EPSG 码，兼容 Esri 的无引号写法 AUTHORITY["EPSG",3857] 与 WKT2 的 ID["EPSG",3857] */
function outermostEpsg(wkt) {
  const re = /(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d{3,6})"?\s*\]/gi;
  let first = null;
  let m;
  while ((m = re.exec(wkt)) !== null) {
    if (first === null) first = Number(m[1]);
  }
  return first;
}

function fromEpsg(code, raw) {
  const base = { id: `EPSG:${code}`, epsg: code, raw: raw.slice(0, 200) };

  if (code === 4326) return { ...base, kind: 'geographic', ellipsoid: WGS84, name: 'WGS84 经纬度' };
  if (code === 4490) return { ...base, kind: 'geographic', ellipsoid: CGCS2000, name: 'CGCS2000 经纬度' };
  if (code === 3857 || code === 900913 || code === 3785) {
    return { ...base, kind: 'projected', family: 'web-mercator', ellipsoid: WGS84, name: 'Web Mercator' };
  }
  if (code >= 32601 && code <= 32660) {
    const zone = code - 32600;
    return {
      ...base,
      kind: 'projected',
      family: 'transverse-mercator',
      ellipsoid: WGS84,
      zone,
      south: false,
      centralMeridian: utmCentralMeridian(zone, false),
      scaleFactor: 0.9996,
      falseEasting: 500000,
      falseNorthing: 0,
      name: `WGS84 / UTM ${zone}N`,
    };
  }
  if (code >= 32701 && code <= 32760) {
    const zone = code - 32700;
    return {
      ...base,
      kind: 'projected',
      family: 'transverse-mercator',
      ellipsoid: WGS84,
      zone,
      south: true,
      centralMeridian: utmCentralMeridian(zone, true),
      scaleFactor: 0.9996,
      falseEasting: 500000,
      falseNorthing: 10000000,
      name: `WGS84 / UTM ${zone}S`,
    };
  }
  // CGCS2000 3 度带（EPSG 4547-4554，CM 114..135）
  if (code >= 4547 && code <= 4554) {
    const cm = 114 + (code - 4547) * 3;
    return {
      ...base,
      kind: 'projected',
      family: 'transverse-mercator',
      ellipsoid: CGCS2000,
      zone: cm / 3,
      south: false,
      centralMeridian: cm,
      scaleFactor: 1,
      falseEasting: 500000,
      falseNorthing: 0,
      name: `CGCS2000 / 3-degree Gauss-Kruger CM ${cm}E`,
    };
  }
  // CGCS2000 6 度带（EPSG 4501-4512，CM 75..135）
  if (code >= 4501 && code <= 4512) {
    const cm = 75 + (code - 4501) * 6;
    return {
      ...base,
      kind: 'projected',
      family: 'transverse-mercator',
      ellipsoid: CGCS2000,
      zone: cm / 6,
      south: false,
      centralMeridian: cm,
      scaleFactor: 1,
      falseEasting: 500000,
      falseNorthing: 0,
      name: `CGCS2000 / 6-degree Gauss-Kruger CM ${cm}E`,
    };
  }
  return { ...base, kind: 'projected', family: 'unknown', name: `EPSG:${code}` };
}

/** 给 UI 用的简短标签 */
export function crsLabel(crs) {
  if (!crs) return '未知';
  if (crs.kind === 'geographic') return `${crs.id} 经纬度`;
  return `${crs.id} ${crs.name || ''}`.trim();
}

/* ------------------------------ 椭球与子午线弧 ------------------------------ */

function meridionalArc(phi, e) {
  const e2 = e * e;
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  return (
    (1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi -
    ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) +
    ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) -
    ((35 * e6) / 3072) * Math.sin(6 * phi)
  );
}

/* ------------------------------ Web Mercator ------------------------------ */

const R = 6378137;

function mercToLonLat(x, y) {
  const lon = (x / R) * RAD;
  const lat = (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * RAD;
  return [lon, lat];
}

function lonLatToMerc(lon, lat) {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  return [(lon * DEG) * R, Math.log(Math.tan(Math.PI / 4 + (clamped * DEG) / 2)) * R];
}

/* --------------------------- Transverse Mercator --------------------------- */

function tmForward(lon, lat, crs) {
  const { ellipsoid } = crs;
  const a = ellipsoid.a;
  const f = ellipsoid.f;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const k0 = crs.scaleFactor;
  const phi = lat * DEG;
  const lam = (lon - crs.centralMeridian) * DEG;

  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2;
  const C = ep2 * Math.cos(phi) ** 2;
  const A = Math.cos(phi) * lam;

  const M = a * meridionalArc(phi, Math.sqrt(e2));

  const x =
    crs.falseEasting +
    k0 *
      N *
      (A +
        ((1 - T + C) * A ** 3) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120);

  const y =
    crs.falseNorthing +
    k0 *
      (M +
        N *
          Math.tan(phi) *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));

  return [x, y];
}

function tmInverse(x, y, crs) {
  const { ellipsoid } = crs;
  const a = ellipsoid.a;
  const f = ellipsoid.f;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const k0 = crs.scaleFactor;

  const M = (y - crs.falseNorthing) / k0;
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 ** 3) / 256));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);

  const C1 = ep2 * Math.cos(phi1) ** 2;
  const T1 = Math.tan(phi1) ** 2;
  const N1 = a / Math.sqrt(1 - e2 * Math.sin(phi1) ** 2);
  const R1 = (a * (1 - e2)) / (1 - e2 * Math.sin(phi1) ** 2) ** 1.5;
  const D = (x - crs.falseEasting) / (N1 * k0);

  const lat =
    phi1 -
    ((N1 * Math.tan(phi1)) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6) / 720);

  const lon =
    (D -
      ((1 + 2 * T1 + C1) * D ** 3) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5) / 120) /
    Math.cos(phi1);

  return [crs.centralMeridian + lon * RAD, lat * RAD];
}

/* ------------------------------ 变换入口 ------------------------------ */

/**
 * 建一个从 source CRS 到 EPSG:4326 的变换函数。
 * @returns {(x:number,y:number)=>[number,number]}
 */
export function transformerTo4326(source) {
  const crs = typeof source === 'string' || !source ? parseCrs(source) : source;
  if (crs.kind === 'geographic') return (x, y) => [x, y];
  if (crs.kind === 'projected') {
    if (crs.family === 'web-mercator') return (x, y) => mercToLonLat(x, y);
    if (crs.family === 'transverse-mercator') return (x, y) => tmInverse(x, y, crs);
  }
  // 未知投影：原样返回，由上层给告警
  return null;
}

export function transformerFrom4326(target) {
  const crs = typeof target === 'string' || !target ? parseCrs(target) : target;
  if (crs.kind === 'geographic') return (lon, lat) => [lon, lat];
  if (crs.kind === 'projected') {
    if (crs.family === 'web-mercator') return (lon, lat) => lonLatToMerc(lon, lat);
    if (crs.family === 'transverse-mercator') return (lon, lat) => tmForward(lon, lat, crs);
  }
  return null;
}

/** 粗略判断坐标是否像投影坐标（量级） */
export function looksProjected(bbox) {
  if (!bbox) return false;
  return Math.abs(bbox[0]) > 1000 || Math.abs(bbox[1]) > 1000 || Math.abs(bbox[2]) > 1000 || Math.abs(bbox[3]) > 1000;
}

/**
 * 对 FeatureCollection 就地重投影到 EPSG:4326。
 * @returns {{ transformed:boolean, from:object, skipped:boolean, reason?:string }}
 */
export function reprojectFC(fc, sourceCrs, options = {}) {
  const crs = parseCrs(sourceCrs);
  if (crs.kind === 'geographic') {
    return { transformed: false, from: crs, skipped: false, reason: '已是地理坐标' };
  }
  const tf = transformerTo4326(crs);
  if (!tf) {
    return { transformed: false, from: crs, skipped: true, reason: `不支持从 ${crs.id} 变换到 WGS84` };
  }
  let count = 0;
  for (const f of fc.features || []) {
    if (!f.geometry) continue;
    walkGeom(f.geometry, (p) => {
      const out = tf(p[0], p[1]);
      if (Number.isFinite(out[0]) && Number.isFinite(out[1])) {
        p[0] = out[0];
        p[1] = out[1];
        if (p.length > 2) p[2] = p[2];
        count++;
      }
    });
  }
  if (options.keepOriginalCrs !== false) {
    // 记录来源，便于元数据追溯
    fc.__reprojected = { from: crs.id, points: count, at: new Date().toISOString() };
  }
  return { transformed: true, from: crs, skipped: false, points: count };
}

function walkGeom(geom, visit) {
  const t = geom.type;
  if (t === 'GeometryCollection') {
    (geom.geometries || []).forEach((g) => walkGeom(g, visit));
    return;
  }
  const depth = {
    Point: 0,
    MultiPoint: 1,
    LineString: 1,
    MultiLineString: 2,
    Polygon: 2,
    MultiPolygon: 3,
  }[t];
  if (depth === undefined || !geom.coordinates) return;
  const walk = (a, d) => {
    if (!Array.isArray(a)) return;
    if (d === 0) {
      visit(a);
      return;
    }
    a.forEach((x) => walk(x, d - 1));
  };
  walk(geom.coordinates, depth);
}

/** 常用 CRS 清单（给 UI 下拉） */
export const COMMON_CRS = [
  { id: 'EPSG:4326', label: 'WGS84 经纬度' },
  { id: 'EPSG:3857', label: 'Web Mercator' },
  { id: 'EPSG:4490', label: 'CGCS2000 经纬度' },
  { id: 'EPSG:4547', label: 'CGCS2000 3 度带 CM 114E' },
  { id: 'EPSG:4548', label: 'CGCS2000 3 度带 CM 117E' },
  { id: 'EPSG:4549', label: 'CGCS2000 3 度带 CM 120E' },
  { id: 'EPSG:32650', label: 'WGS84 / UTM 50N' },
  { id: 'EPSG:32651', label: 'WGS84 / UTM 51N' },
];