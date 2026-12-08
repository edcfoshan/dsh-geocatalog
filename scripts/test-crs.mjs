/**
 * test-crs.mjs — 坐标系变换精度自测
 * 运行： node scripts/test-crs.mjs
 */

import { parseCrs, reprojectFC, transformerTo4326, transformerFrom4326 } from '../src/crs.mjs';

let pass = 0;
let fail = 0;
function ok(cond, label, extra) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`);
  }
}
function near(a, b, tol, label) {
  const d = Math.abs(a - b);
  ok(d <= tol, label, `Δ=${d.toExponential(2)} (容差 ${tol})`);
}

console.log('■ CRS 解析');
ok(parseCrs('EPSG:4326').kind === 'geographic', 'EPSG:4326 → geographic');
ok(parseCrs('EPSG:3857').family === 'web-mercator', 'EPSG:3857 → web-mercator');
ok(parseCrs('EPSG:32650').zone === 50, 'EPSG:32650 → UTM zone 50');
ok(parseCrs('EPSG:32650').centralMeridian === 117, 'UTM 50N 中央经线 117');
ok(parseCrs('EPSG:32750').south === true, 'EPSG:32750 → 南半球');
ok(parseCrs('EPSG:4548').centralMeridian === 117, 'CGCS2000 3度带 CM117');
ok(parseCrs('EPSG:4490').kind === 'geographic', 'CGCS2000 地理坐标');
ok(parseCrs('urn:ogc:def:crs:EPSG::3857').epsg === 3857, 'URN 形式');
ok(
  parseCrs('PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",GEOGCS["GCS_WGS_1984"],AUTHORITY["EPSG",3857]]').family ===
    'web-mercator',
  'WKT PROJCS → web-mercator',
);
ok(parseCrs(null).id === 'EPSG:4326', 'null → 默认 4326');

console.log('\n■ Web Mercator 往返');
{
  const toWgs = transformerTo4326('EPSG:3857');
  const fromWgs = transformerFrom4326('EPSG:3857');
  // 武汉 114.3055, 30.5928
  const [mx, my] = fromWgs(114.3055, 30.5928);
  console.log(`    114.3055,30.5928 → ${mx.toFixed(3)}, ${my.toFixed(3)}`);
  // 与解析式独立核对：x = R·λ, y = R·ln(tan(π/4+φ/2))
  const R = 6378137;
  const refX = R * ((114.3055 * Math.PI) / 180);
  const refY = R * Math.log(Math.tan(Math.PI / 4 + ((30.5928 * Math.PI) / 180) / 2));
  near(mx, refX, 1e-6, '正算 X 与解析式一致');
  near(my, refY, 1e-6, '正算 Y 与解析式一致');
  const [lon, lat] = toWgs(mx, my);
  near(lon, 114.3055, 1e-9, '反算经度往返');
  near(lat, 30.5928, 1e-9, '反算纬度往返');
}

console.log('\n■ UTM 50N 往返');
{
  const toWgs = transformerTo4326('EPSG:32650');
  const fromWgs = transformerFrom4326('EPSG:32650');
  const [ux, uy] = fromWgs(117.0, 30.0);
  console.log(`    117.0,30.0 → ${ux.toFixed(3)}, ${uy.toFixed(3)}`);
  near(ux, 500000, 1, '中央经线上东坐标 = 500000');
  const [lon, lat] = toWgs(ux, uy);
  near(lon, 117.0, 1e-7, 'UTM 往返经度');
  near(lat, 30.0, 1e-7, 'UTM 往返纬度');

  // 远离中央经线（±3°）也应闭合
  const [x2, y2] = fromWgs(120.0, 30.0);
  const [lon2, lat2] = toWgs(x2, y2);
  near(lon2, 120.0, 1e-6, '偏移 3° 往返经度');
  near(lat2, 30.0, 1e-6, '偏移 3° 往返纬度');
}

console.log('\n■ CGCS2000 3 度带 CM 120E');
{
  const crs = parseCrs('EPSG:4549');
  ok(crs.centralMeridian === 120, 'CM = 120');
  const fromWgs = transformerFrom4326(crs);
  const toWgs = transformerTo4326(crs);
  const [x, y] = fromWgs(120.0, 31.0);
  near(x, 500000, 1, '中央经线东坐标');
  const [lon, lat] = toWgs(x, y);
  near(lon, 120.0, 1e-7, '往返经度');
  near(lat, 31.0, 1e-7, '往返纬度');
}

console.log('\n■ reprojectFC');
{
  const fromWgs = transformerFrom4326('EPSG:3857');
  const [px, py] = fromWgs(114.3055, 30.5928);
  const [qx, qy] = fromWgs(114.35, 30.62);
  const fc = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [px, py] } },
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[px, py], [qx, qy]] } },
      {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [[[px, py], [qx, py], [qx, qy], [px, qy], [px, py]]] },
      },
    ],
  };
  const res = reprojectFC(fc, 'EPSG:3857');
  ok(res.transformed === true, '执行了变换');
  ok(res.from.id === 'EPSG:3857', '记录来源 CRS');
  const p = fc.features[0].geometry.coordinates;
  near(p[0], 114.3055, 1e-6, 'Point 经度');
  near(p[1], 30.5928, 1e-6, 'Point 纬度');
  ok(Math.abs(fc.features[1].geometry.coordinates[0][0] - 114.3055) < 1e-6, 'LineString 顶点被变换');
  ok(Math.abs(fc.features[2].geometry.coordinates[0][0][0] - 114.3055) < 1e-6, 'Polygon 顶点被变换');
  ok(fc.__reprojected && fc.__reprojected.points > 0, '记录变换点数', `points=${fc.__reprojected.points}`);
}

console.log('\n■ 已是地理坐标时跳过');
{
  const fc = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [114, 30] } }] };
  const res = reprojectFC(fc, 'EPSG:4326');
  ok(res.transformed === false, '不重复变换');
  ok(fc.features[0].geometry.coordinates[0] === 114, '坐标未改动');
}

console.log('\n■ 未知投影');
{
  const fc = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [500000, 3000000] } }] };
  const res = reprojectFC(fc, 'EPSG:99999');
  ok(res.skipped === true, '跳过并给出原因', res.reason);
}

console.log(`\n${fail === 0 ? 'ok' : 'FAILED'}  通过 ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);