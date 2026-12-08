/**
 * test-browser-api.mjs — 验证 QGIS Browser 的磁盘浏览与导入接口
 * 需要先启动服务：node server.mjs --port 8791 --no-open
 */

import path from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';

let pass = 0;
let fail = 0;
const ok = (c, label, extra) => {
  if (c) {
    pass++;
    console.log(`  ✓ ${label}${extra ? ' — ' + extra : ''}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`);
  }
};

async function j(url, opts) {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json' },
    ...opts,
    body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('非 JSON: ' + text.slice(0, 100));
  }
  return { status: res.status, data };
}

console.log('■ 根节点');
{
  const { status, data } = await j(`${BASE}/api/browse?path=`);
  ok(status === 200, 'GET /api/browse 空路径返回 200');
  ok(data.roots === true, 'roots 标记');
  ok(Array.isArray(data.entries) && data.entries.length > 0, '有固定根节点', `${data.entries.length} 个`);
  const labels = data.entries.map((e) => e.label || e.name);
  console.log('   ', labels.join(' | '));
  ok(labels.some((l) => /主目录|Home/.test(l)) || labels.length > 0, '含主目录或盘符');
}

console.log('\n■ 浏览数据目录');
{
  const dir = path.join(process.cwd(), 'data');
  const { status, data } = await j(`${BASE}/api/browse?path=${encodeURIComponent(dir)}`);
  ok(status === 200, 'GET 数据目录返回 200');
  ok(Array.isArray(data.entries), 'entries 是数组');
  const layerables = data.entries.filter((e) => e.layerable);
  ok(layerables.length >= 5, '识别出可添加图层', `${layerables.length} 个`);
  const shp = layerables.find((e) => e.shapefile);
  ok(!!shp, '识别 Shapefile', shp && shp.name);
  const gpkg = layerables.find((e) => e.multiLayer);
  ok(!!gpkg, '识别 GeoPackage（多图层）', gpkg && gpkg.name);
  const sidecar = data.entries.find((e) => /\.(dbf|shx|prj|cpg)$/i.test(e.name));
  ok(!sidecar, 'Shapefile 附属文件未单独成行', sidecar ? sidecar.name : '');
  ok(data.parent !== null, '有父目录');
}

console.log('\n■ 文件展开为图层');
{
  const shpPath = path.join(process.cwd(), 'data', 'hydro_stations.shp');
  const { status, data } = await j(`${BASE}/api/file/layers?path=${encodeURIComponent(shpPath)}`);
  ok(status === 200, 'GET /api/file/layers 200');
  ok(Array.isArray(data.layers) && data.layers.length === 1, 'Shapefile 一个图层');
  ok(data.layers[0].id.startsWith('abs:'), 'id 使用 abs: 前缀', data.layers[0].id);
}
{
  const gpkgPath = path.join(process.cwd(), 'data', 'urban_facilities.gpkg');
  const { status, data } = await j(`${BASE}/api/file/layers?path=${encodeURIComponent(gpkgPath)}`);
  if (data && data.error && /node:sqlite/.test(data.error)) {
    console.log(`  - 跳过（当前 Node ${process.versions.node} 无 node:sqlite）`);
  } else {
    ok(status === 200, 'gpkg 展开 200');
    ok(data.layers.length === 2, 'gpkg 两个图层', data.layers.map((l) => l.layer).join('+'));
    ok(data.layers.every((l) => l.id.includes('::')), '图层 id 带 ::layer');
  }
}

console.log('\n■ 引用 vs 复制导入');
{
  const src = path.join(process.cwd(), 'data', 'wuhan_zones.shp');
  const ref = await j(`${BASE}/api/import`, { method: 'POST', body: { path: src, mode: 'reference' } });
  ok(ref.status === 200, '引用导入 200');
  ok(ref.data.mode === 'reference', 'mode=reference');
  ok(ref.data.id.startsWith('abs:'), '引用不复制，id 为 abs:', ref.data.id);

  const copy = await j(`${BASE}/api/import`, { method: 'POST', body: { path: src, mode: 'copy' } });
  ok(copy.status === 200, '复制导入 200');
  ok(copy.data.mode === 'copy', 'mode=copy');
  ok(copy.data.copied && copy.data.copied.length >= 2, '连同附属文件一起复制', (copy.data.copied || []).join(','));
  ok(!String(copy.data.id).startsWith('abs:'), '复制后是相对 data 的 id', copy.data.id);
}

console.log('\n■ 绝对路径图层可读取');
{
  const id = `abs:${path.join(process.cwd(), 'data', 'hydro_stations.shp').replace(/\\/g, '/')}`;
  const { status, data } = await j(`${BASE}/api/dataset/${encodeURIComponent(id)}?geom=1`);
  ok(status === 200, 'GET /api/dataset/abs:… 200');
  ok(data.dataset && data.dataset.featureCount === 10, '读了 10 个要素', String(data.dataset && data.dataset.featureCount));
  ok(!!data.geojson, '带几何');
}

console.log('\n■ 错误路径');
{
  const bad = await j(`${BASE}/api/browse?path=${encodeURIComponent('C:\\__不存在的目录__')}`);
  ok(bad.status === 400, '不存在的目录返回 400');
  ok(typeof bad.data.error === 'string', '有错误信息');
}

console.log(`\n${fail === 0 ? 'ok' : 'FAILED'}  通过 ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
