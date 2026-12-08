/**
 * exporters.mjs — 导出器：CSV / NDJSON / 治理报告 Markdown
 */

import { fieldNames, bboxOf } from './geo.mjs';
import { SEVERITY_LABEL } from './rules.mjs';

function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCSV(fc) {
  const fields = fieldNames(fc);
  const headers = ['geometry_type', 'lon', 'lat', ...fields];
  const lines = [headers.map(csvCell).join(',')];
  for (const f of fc.features) {
    const g = f.geometry;
    const p = f.properties || {};
    let lon = '';
    let lat = '';
    if (g && g.type === 'Point' && Array.isArray(g.coordinates)) {
      lon = g.coordinates[0];
      lat = g.coordinates[1];
    } else if (g) {
      const bb = bboxOf({ features: [f] });
      if (bb) {
        lon = ((bb[0] + bb[2]) / 2).toFixed(6);
        lat = ((bb[1] + bb[3]) / 2).toFixed(6);
      }
    }
    const row = [g ? g.type : '', lon, lat, ...fields.map((k) => p[k])];
    lines.push(row.map(csvCell).join(','));
  }
  return lines.join('\n');
}

export function toNDJSON(fc) {
  return fc.features.map((f) => JSON.stringify(f)).join('\n');
}

export function toMarkdownReport(fc, meta, audit, rules) {
  const d = new Date();
  const bb = audit.dataset.bbox;
  const lines = [];
  lines.push(`# 地理数据治理报告 · ${meta.title || meta.file || '数据集'}`);
  lines.push('');
  lines.push(`- 生成时间：${d.toISOString()}`);
  lines.push(`- 源文件：\`${meta.file || '-'}\``);
  lines.push(`- 要素数：${audit.dataset.featureCount}`);
  lines.push(`- 字段数：${audit.dataset.fieldCount}`);
  lines.push(`- 几何类型：${Object.entries(audit.dataset.geometryTypes).map(([k, v]) => `${k}×${v}`).join('、') || '-'}`);
  lines.push(`- 范围：${bb ? `[${bb.map((n) => n.toFixed(4)).join(', ')}]` : '无有效坐标'}`);
  lines.push(`- 质量评分：**${audit.score.score} / 100（${audit.score.grade} 级）**`);
  lines.push(`- 扣分构成：几何 ${audit.score.byCategory.geometry} · 属性 ${audit.score.byCategory.attribute} · 元数据 ${audit.score.byCategory.metadata}`);
  lines.push(`- 命中问题：${audit.issues.length} 项 / 参与检查规则 ${audit.ranRules} 条`);
  lines.push('');
  lines.push('## 问题清单');
  lines.push('');
  if (!audit.issues.length) {
    lines.push('未发现问题，数据可直接进入下游流程。');
  } else {
    lines.push('| 规则 | 问题 | 类别 | 严重度 | 影响要素/值 | 可自动修复 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    const CAT = { geometry: '几何', attribute: '属性', metadata: '元数据' };
    for (const it of audit.issues) {
      lines.push(
        `| ${it.id} | ${it.name} | ${CAT[it.category] || it.category} | ${SEVERITY_LABEL[it.severity] || it.severity} | ${it.count} | ${it.fixable ? '是' : '否'} |`,
      );
    }
  }
  lines.push('');
  lines.push('## 问题样例');
  lines.push('');
  for (const it of audit.issues.slice(0, 20)) {
    lines.push(`### ${it.id} ${it.name}`);
    lines.push('');
    lines.push(`> ${it.desc}`);
    if (it.hint) lines.push(`> 提示：${it.hint}`);
    lines.push('');
    if (it.samples && it.samples.length) {
      lines.push('```json');
      lines.push(JSON.stringify(it.samples.slice(0, 5), null, 2));
      lines.push('```');
    } else {
      lines.push('（无样例）');
    }
    lines.push('');
  }
  lines.push('## 字段画像');
  lines.push('');
  lines.push('| 字段 | 类型 | 非空 | 缺失率 | 去重值 | 最小 | 最大 | 均值 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const p of audit.dataset.profiles) {
    lines.push(
      `| ${p.name} | ${p.kind} | ${p.nonNull} | ${(p.nullRatio * 100).toFixed(1)}% | ${p.distinct}${p.capped ? '+' : ''} | ${p.min ?? '-'} | ${p.max ?? '-'} | ${p.mean ?? '-'} |`,
    );
  }
  lines.push('');
  lines.push('## 检查规则覆盖');
  lines.push('');
  lines.push('| 规则 | 名称 | 类别 | 默认严重度 |');
  lines.push('| --- | --- | --- | --- |');
  for (const r of rules) {
    lines.push(`| ${r.id} | ${r.name} | ${r.category} | ${SEVERITY_LABEL[r.severity] || r.severity} |`);
  }
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('_由 dsh-geocatalog 生成_');
  return lines.join('\n');
}