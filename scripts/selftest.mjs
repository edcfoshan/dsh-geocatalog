/** 自测：治理引擎在示例数据上的表现 */
import fs from 'node:fs';
import path from 'node:path';
import { listDataFiles, parseGeoJSON, csvToFeatureCollection } from '../src/geo.mjs';
import { runAudit, applyFixes, RULES } from '../src/rules.mjs';

const DATA = path.resolve('data');
const files = listDataFiles(DATA);
console.log(`规则 ${RULES.length} 条，数据集 ${files.length} 个\n`);

for (const f of files) {
  const text = fs.readFileSync(f.file, 'utf8');
  const fc = f.ext === '.csv' ? csvToFeatureCollection(text) : parseGeoJSON(text, { format: f.ext === '.ndjson' ? 'sequence' : 'geojson' });
  const meta = { file: f.relPath };
  const t = Date.now();
  const audit = runAudit(fc, meta);
  const fixes = [...new Set(audit.issues.filter((i) => i.fixable).map((i) => i.id))];
  const after = applyFixes(fc, fixes);
  const audit2 = runAudit(after.fc, meta);
  console.log(`■ ${f.relPath}  要素=${fc.features.length}  字段=${audit.dataset.fieldCount}  几何=${JSON.stringify(audit.dataset.geometryTypes)}`);
  console.log(`  评分 ${audit.score.score}(${audit.score.grade}) → 修复后 ${audit2.score.score}(${audit2.score.grade})   用时 ${Date.now() - t}ms`);
  for (const it of audit.issues) {
    console.log(`   - [${it.severity}] ${it.id} ${it.name} × ${it.count}${it.hint ? '  (' + it.hint + ')' : ''}`);
  }
  for (const l of after.log) console.log(`     fix ${l.id}: ${l.ok ? l.note : l.note}`);
  console.log('');
}