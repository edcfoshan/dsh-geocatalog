/** 多数据源冒烟测试：file / shp / gpkg */
import fs from 'node:fs';
import path from 'node:path';
import { registerReaders, scanLocal, readSource, parseId } from '../src/sources.mjs';
import { readShapefile } from '../src/shapefile.mjs';
import { readGpkgLayer, listGpkgLayers } from '../src/gpkg.mjs';
import { runAudit } from '../src/rules.mjs';

registerReaders({ shapefile: readShapefile, gpkg: readGpkgLayer, listGpkgLayers });

const DATA = path.resolve('data');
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

console.log('■ 扫描目录');
const scanned = scanLocal(DATA);
const kinds = {};
for (const s of scanned) kinds[s.kind] = (kinds[s.kind] || 0) + 1;
console.log('  ', JSON.stringify(kinds));
ok(scanned.length > 0, '有数据集', `${scanned.length} 条`);
ok((kinds.shp || 0) >= 2, '识别出 Shapefile', `${kinds.shp || 0} 个`);

console.log('\n■ Shapefile');
const shpEntries = scanned.filter((s) => s.kind === 'shp');
for (const e of shpEntries) {
  const { fc, kind, warnings, encoding } = readSource(path.dirname(DATA), e.id);
  const audit = runAudit(fc, { file: e.id });
  console.log(`  ${e.id} → ${fc.features.length} 要素 · ${audit.dataset.fieldCount} 字段 · ${audit.score.score} 分 ${audit.score.grade} · enc=${encoding || '-'}`);
  if (warnings && warnings.length) console.log('    warn:', warnings.join(' | '));
  ok(fc.features.length > 0, `${e.id} 有要素`);
  ok(kind === 'shp', `${e.id} kind=shp`);
  ok(fc.features.every((f) => f.geometry), `${e.id} 几何完整`);
}

console.log('\n■ GeoPackage');
const gpkgFile = path.join(DATA, '_test.gpkg');
if (fs.existsSync(gpkgFile)) {
  const layers = listGpkgLayers(gpkgFile);
  console.log('  图层:', layers.map((l) => l.name).join(', '));
  ok(layers.length > 0, '列出图层');
  const first = layers[0];
  const res = readGpkgLayer(gpkgFile, first.name);
  console.log(`  ${first.name} → ${res.features.length} 要素 · ${res.crs?.properties?.name || '无 CRS'}`);
  ok(res.features.length > 0, '读取要素');
} else {
  console.log('  (跳过：data/_test.gpkg 不存在)');
}

console.log('\n■ parseId');
ok(parseId('data/a.geojson').kind === 'file', 'file');
ok(parseId('data/a.shp').kind === 'shp', 'shp');
ok(parseId('data/a.gpkg::roads').kind === 'gpkg', 'gpkg + layer');
ok(parseId('data/a.gpkg::roads').layer === 'roads', 'gpkg layer 名');
ok(parseId('pg:local::public.parcels').kind === 'postgis', 'postgis');
ok(parseId('pg:local::public.parcels').schema === 'public', 'postgis schema');

console.log(`\n${fail === 0 ? 'ok' : 'FAILED'}  通过 ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);