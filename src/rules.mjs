/**
 * rules.mjs — 地理数据治理规则引擎
 * 规则注册表 + 审计执行器 + 自动修复器。
 * 每条规则：{ id, name, category, severity, desc, fixable, run(ctx) }
 * run 返回 issue 列表：{ ruleId, severity, count, samples, fields?, hint }
 */

import {
  walkPositions,
  bboxOf,
  ringsOf,
  ringArea,
  isNumericLike,
  fieldNames,
  profileFields,
  featureHash,
  stableStringify,
  decimalsOf,
} from './geo.mjs';

export const SEVERITY = { blocker: 12, high: 6, medium: 3, low: 1, info: 0.2 };
export const SEVERITY_LABEL = { blocker: '阻断', high: '高', medium: '中', low: '低', info: '提示' };

/* ------------------------------ 工具 ------------------------------ */

const PLACEHOLDERS = new Set([
  'null', 'none', 'nil', 'n/a', 'na', 'n.a.', 'nan', '-', '--', '?', 'unknown', 'undefined',
  '#n/a', '#null!', '未知', '空', '无', '待定', '暂无', '不详', '/', '\\', '0x', 'test', '测试',
]);

/** 标识类字段：即使是数字也不应做数值化 / 离群判定（会破坏前导零与语义） */
const ID_LIKE = /(^|_)(id|gid|fid|uid|uuid|code|zip|tel|phone|fax|no|num|sn|key)(_|$)|(编码|编号|代码|证件|电话|传真|邮编|序号)/i;

export function isIdLike(name) {
  return ID_LIKE.test(String(name));
}

function isEmptyVal(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string' && v.trim() === '') return true;
  return false;
}

function isPlaceholder(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim().toLowerCase();
  return PLACEHOLDERS.has(s);
}

const DATE_PATTERNS = [
  { re: /^\d{4}-\d{2}-\d{2}$/, name: 'YYYY-MM-DD' },
  { re: /^\d{4}\/\d{2}\/\d{2}$/, name: 'YYYY/MM/DD' },
  { re: /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?Z?$/, name: 'ISO-DATETIME' },
  { re: /^\d{4}年\d{1,2}月\d{1,2}日$/, name: 'CN-DATE' },
  { re: /^\d{4}\.\d{1,2}\.\d{1,2}$/, name: 'YYYY.MM.DD' },
  { re: /^\d{8}$/, name: 'YYYYMMDD' },
  { re: /^\d{1,2}\/\d{1,2}\/\d{4}$/, name: 'MM/DD/YYYY?' },
  { re: /^\d{4}-\d{2}$/, name: 'YYYY-MM' },
];

function datePattern(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  for (const p of DATE_PATTERNS) if (p.re.test(s)) return p.name;
  return null;
}

function normEnum(s) {
  return String(s)
    .trim()
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '')
    .toLowerCase();
}

function segIntersect(p1, p2, p3, p4) {
  const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
  if (Math.abs(d) < 1e-14) return false;
  const t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
  const u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
  return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9;
}

function selfIntersects(ring) {
  const n = ring.length;
  if (n < 5) return false;
  const m = n - 1;
  if (m > 400) return false; // 保护：超大环跳过
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      if (j === i || j === i + 1) continue;
      if (i === 0 && j === m - 1) continue;
      if (segIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

function samplePush(arr, item, cap = 12) {
  if (arr.length < cap) arr.push(item);
}

function fidOf(f, i, idField) {
  if (idField && f.properties && f.properties[idField] !== undefined) return f.properties[idField];
  return `#${i}`;
}

/* ------------------------------ 上下文 ------------------------------ */

export function buildContext(fc, meta = {}) {
  const features = fc.features || [];
  const limit = Math.min(features.length, 50000);
  return {
    fc,
    features,
    analyzed: limit,
    truncated: features.length > limit,
    meta,
    fields: fieldNames(fc),
    profiles: profileFields({ type: 'FeatureCollection', features: features.slice(0, 5000) }),
    bbox: bboxOf({ type: 'FeatureCollection', features: features.slice(0, limit) }),
    idField: meta.idField || null,
  };
}

/* ------------------------------ 规则 ------------------------------ */

export const RULES = [
  /* ---- 几何 ---- */
  {
    id: 'G001',
    name: '缺失或空几何',
    category: 'geometry',
    severity: 'blocker',
    desc: '要素没有 geometry 或 geometry 为 null，地图上不可见，无法参与空间分析。',
    fixable: false,
    run(ctx) {
      const samples = [];
      let count = 0;
      ctx.features.forEach((f, i) => {
        if (!f || !f.geometry || !f.geometry.type) {
          count++;
          samplePush(samples, { index: i, fid: fidOf(f || {}, i, ctx.idField), message: 'geometry 缺失' });
        }
      });
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples }] : [];
    },
  },
  {
    id: 'G002',
    name: '坐标超出经纬度范围',
    category: 'geometry',
    severity: 'blocker',
    desc: '经度应在 [-180,180]，纬度应在 [-90,90]。超界通常是投影坐标未转换或数据错位。',
    fixable: false,
    run(ctx) {
      const samples = [];
      let count = 0;
      ctx.features.forEach((f, i) => {
        let bad = false;
        walkPositions(f.geometry, (p) => {
          if (bad) return;
          const x = Number(p[0]);
          const y = Number(p[1]);
          if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) bad = true;
        });
        if (bad) {
          count++;
          samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: '坐标越界', value: firstPos(f.geometry) });
        }
      });
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples }] : [];
    },
  },
  {
    id: 'G003',
    name: '经纬度疑似颠倒',
    category: 'geometry',
    severity: 'high',
    desc: '大量坐标 |x|<=90 且 |y|>90，或点落在非常规位置，通常是 [lat,lon] 写成了 [lon,lat]。',
    fixable: true,
    fixLabel: '交换 x/y 轴',
    run(ctx) {
      const samples = [];
      let suspicious = 0;
      let total = 0;
      ctx.features.forEach((f, i) => {
        walkPositions(f.geometry, (p) => {
          total++;
          const x = Number(p[0]);
          const y = Number(p[1]);
          if (Math.abs(x) <= 90 && Math.abs(y) > 90 && Math.abs(y) <= 180) {
            suspicious++;
            samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: '|y|>90 且 |x|<=90', value: [x, y] });
          }
        });
      });
      if (!total || suspicious / total < 0.3) return [];
      return [
        {
          ruleId: this.id,
          severity: this.severity,
          count: suspicious,
          total,
          samples,
          hint: `疑似颠倒坐标占比 ${((suspicious / total) * 100).toFixed(1)}%`,
        },
      ];
    },
  },
  {
    id: 'G004',
    name: '坐标精度过高或为整数度',
    category: 'geometry',
    severity: 'low',
    desc: '小数位超过 7 位（亚毫米级噪声）或全部为整数度（精度不足），建议统一到 6 位。',
    fixable: true,
    fixLabel: '精度归一至 6 位',
    run(ctx) {
      const samples = [];
      let high = 0;
      let intOnly = 0;
      let total = 0;
      ctx.features.forEach((f, i) => {
        walkPositions(f.geometry, (p) => {
          total++;
          const d = Math.max(decimalsOf(p[0]), decimalsOf(p[1]));
          if (d > 7) {
            high++;
            samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: `小数位 ${d}`, value: [p[0], p[1]] });
          }
          if (d === 0) intOnly++;
        });
      });
      const out = [];
      if (high) out.push({ ruleId: this.id, severity: this.severity, count: high, total, samples, hint: '精度过高' });
      if (total && intOnly / total > 0.8 && intOnly > 2) {
        out.push({
          ruleId: this.id,
          severity: 'medium',
          count: intOnly,
          total,
          samples: [],
          hint: '几乎全部坐标为整数度，疑似精度丢失或聚合到度',
        });
      }
      return out;
    },
  },
  {
    id: 'G005',
    name: '面要素环未闭合或过短',
    category: 'geometry',
    severity: 'high',
    desc: 'Polygon 外/内环首尾点必须相同，且至少 4 个点，否则渲染失败或面积错误。',
    fixable: true,
    fixLabel: '闭合环并去重',
    run(ctx) {
      const samples = [];
      let count = 0;
      ctx.features.forEach((f, i) => {
        let bad = false;
        for (const { ring, path } of ringsOf(f.geometry)) {
          if (!Array.isArray(ring) || ring.length < 4) {
            bad = true;
            samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: `环${path} 顶点数 ${ring ? ring.length : 0} < 4` });
            continue;
          }
          const a = ring[0];
          const b = ring[ring.length - 1];
          if (a[0] !== b[0] || a[1] !== b[1]) {
            bad = true;
            samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: `环${path} 未闭合` });
          }
        }
        if (bad) count++;
      });
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples }] : [];
    },
  },
  {
    id: 'G006',
    name: '零面积 / 零长度几何',
    category: 'geometry',
    severity: 'medium',
    desc: '面面积为 0（所有点共线）或线长度为 0（所有点重合），属于退化几何。',
    fixable: false,
    run(ctx) {
      const samples = [];
      let count = 0;
      ctx.features.forEach((f, i) => {
        let degenerate = false;
        if (f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon')) {
          const rings = ringsOf(f.geometry);
          if (rings.length && rings.every((r) => ringArea(r.ring) < 1e-12)) degenerate = true;
        }
        if (f.geometry && (f.geometry.type === 'LineString' || f.geometry.type === 'MultiLineString')) {
          const lines =
            f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
          if (lines.every((l) => lineLength(l) < 1e-9)) degenerate = true;
        }
        if (degenerate) {
          count++;
          samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: '退化几何' });
        }
      });
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples }] : [];
    },
  },
  {
    id: 'G007',
    name: '相邻重复顶点',
    category: 'geometry',
    severity: 'low',
    desc: '线或面中存在连续相同坐标，增加体积并可能触发部分引擎的校验失败。',
    fixable: true,
    fixLabel: '移除重复顶点',
    run(ctx) {
      const samples = [];
      let count = 0;
      ctx.features.forEach((f, i) => {
        let dup = 0;
        const lines = coordLines(f.geometry);
        for (const line of lines) {
          for (let k = 1; k < line.length; k++) {
            if (line[k][0] === line[k - 1][0] && line[k][1] === line[k - 1][1]) dup++;
          }
        }
        if (dup) {
          count++;
          samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: `${dup} 处相邻重复点` });
        }
      });
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples }] : [];
    },
  },
  {
    id: 'G008',
    name: '面要素自相交',
    category: 'geometry',
    severity: 'high',
    desc: '环边界存在非相邻边相交，属于无效多边形，会导致面积与空间查询错误。',
    fixable: false,
    run(ctx) {
      const samples = [];
      let count = 0;
      for (let i = 0; i < ctx.features.length; i++) {
        const f = ctx.features[i];
        let bad = false;
        for (const { ring, path } of ringsOf(f.geometry)) {
          if (selfIntersects(ring)) {
            bad = true;
            samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: `环${path} 自相交` });
            break;
          }
        }
        if (bad) count++;
      }
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples }] : [];
    },
  },
  {
    id: 'G009',
    name: '疑似投影坐标未转换',
    category: 'geometry',
    severity: 'blocker',
    desc: '坐标量级达到数万/数十万，符合 UTM、Web Mercator 等平面坐标特征，需先投影反算到 WGS84。',
    fixable: false,
    run(ctx) {
      const samples = [];
      let count = 0;
      ctx.features.forEach((f, i) => {
        let big = false;
        walkPositions(f.geometry, (p) => {
          if (big) return;
          if (Math.abs(Number(p[0])) > 1000 || Math.abs(Number(p[1])) > 1000) big = true;
        });
        if (big) {
          count++;
          samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: '坐标量级 > 1000', value: firstPos(f.geometry) });
        }
      });
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples }] : [];
    },
  },

  /* ---- 属性 ---- */
  {
    id: 'A001',
    name: '完全重复要素',
    category: 'attribute',
    severity: 'medium',
    desc: '几何与属性完全一致的要素重复出现，会造成统计翻倍。',
    fixable: true,
    fixLabel: '去重（保留首条）',
    run(ctx) {
      const seen = new Map();
      const dupIndexes = [];
      ctx.features.forEach((f, i) => {
        const h = featureHash(f);
        if (seen.has(h)) {
          samplePush(dupIndexes, { index: i, fid: fidOf(f, i, ctx.idField), message: `与 #${seen.get(h)} 完全相同` });
        } else seen.set(h, i);
      });
      const count = ctx.features.length - seen.size;
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples: dupIndexes }] : [];
    },
  },
  {
    id: 'A002',
    name: '主键重复',
    category: 'attribute',
    severity: 'high',
    desc: '用于标识要素的字段存在重复值，更新与关联会互相覆盖。',
    fixable: false,
    run(ctx) {
      const idFields = ctx.meta.idFields || guessIdFields(ctx);
      if (!idFields.length) return [];
      const out = [];
      for (const fld of idFields) {
        const seen = new Map();
        const samples = [];
        let count = 0;
        ctx.features.forEach((f, i) => {
          const v = f.properties ? f.properties[fld] : undefined;
          if (isEmptyVal(v)) return;
          const k = String(v);
          if (seen.has(k)) {
            count++;
            samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: `主键 ${fld}=${k} 重复`, field: fld });
          } else seen.set(k, i);
        });
        if (count) out.push({ ruleId: this.id, severity: this.severity, count, samples, fields: [fld] });
      }
      return out;
    },
  },
  {
    id: 'A003',
    name: '字段命名不规范',
    category: 'attribute',
    severity: 'low',
    desc: '字段名含空格、全角字符、大小写混用，或存在仅空格差异的重复列。',
    fixable: true,
    fixLabel: '规范化字段名',
    run(ctx) {
      const bad = [];
      const norm = new Map();
      for (const name of ctx.fields) {
        const issues = [];
        if (/[\s\u3000]/.test(name)) issues.push('含空白');
        if (/[^\x20-\x7E\u4e00-\u9fa5]/.test(name)) issues.push('含全角/特殊字符');
        if (/^[A-Z]/.test(name) && /[a-z]/.test(name) && /[A-Z]/.test(name.slice(1))) issues.push('驼峰与下划线混用');
        if (name.length > 40) issues.push('过长');
        const k = name.trim().toLowerCase().replace(/[\s_-]/g, '');
        if (norm.has(k) && norm.get(k) !== name) issues.push(`与 ${norm.get(k)} 近似重复`);
        else norm.set(k, name);
        if (issues.length) bad.push({ name, issues });
      }
      if (!bad.length) return [];
      return [
        {
          ruleId: this.id,
          severity: this.severity,
          count: bad.length,
          samples: bad.slice(0, 12).map((b) => ({ message: `${b.name}: ${b.issues.join('、')}`, field: b.name })),
          fields: bad.map((b) => b.name),
        },
      ];
    },
  },
  {
    id: 'A004',
    name: '字段缺失率过高',
    category: 'attribute',
    severity: 'medium',
    desc: '字段空值比例超过阈值（默认 30%），影响该字段的可用性。',
    fixable: false,
    run(ctx) {
      const threshold = ctx.meta.nullThreshold ?? 0.3;
      const out = [];
      for (const p of ctx.profiles) {
        if (p.nullRatio >= threshold) {
          out.push({
            ruleId: this.id,
            severity: p.nullRatio > 0.8 ? 'high' : 'medium',
            count: p.nullCount,
            total: p.nonNull + p.nullCount,
            fields: [p.name],
            samples: [{ message: `字段 ${p.name} 缺失 ${(p.nullRatio * 100).toFixed(1)}%`, field: p.name }],
          });
        }
      }
      return out;
    },
  },
  {
    id: 'A005',
    name: '占位符代替空值',
    category: 'attribute',
    severity: 'medium',
    desc: '用 "-"、"未知"、"N/A"、"-9999" 等填充缺失，统计与筛选会被污染。',
    fixable: true,
    fixLabel: '占位符转 null',
    run(ctx) {
      const hits = [];
      let count = 0;
      ctx.features.forEach((f, i) => {
        const p = f.properties || {};
        for (const k of Object.keys(p)) {
          const v = p[k];
          const isNumSentinel = typeof v === 'number' && [-9999, -999, -99999, 9999, 99999].includes(v);
          if (isPlaceholder(v) || isNumSentinel) {
            count++;
            samplePush(hits, { index: i, fid: fidOf(f, i, ctx.idField), field: k, value: v, message: `${k}=${JSON.stringify(v)}` });
          }
        }
      });
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples: hits }] : [];
    },
  },
  {
    id: 'A006',
    name: '字段类型不一致',
    category: 'attribute',
    severity: 'high',
    desc: '同一字段混有数字与文本（如 "12" 与 "12km"），会导致排序、聚合与入库失败。',
    fixable: true,
    fixLabel: '数值化清洗（去单位后转数字）',
    run(ctx) {
      const out = [];
      for (const p of ctx.profiles) {
        if (p.kind !== 'numeric-text') continue;
        if (isIdLike(p.name)) continue;
        out.push({
            ruleId: this.id,
            severity: this.severity,
            count: p.nonNull,
            fields: [p.name],
            samples: [{ message: `字段 ${p.name} 数值占比高但存在文本值`, field: p.name, value: p.samples.slice(0, 3) }],
          });
      }
      return out;
    },
  },
  {
    id: 'A007',
    name: '首尾空格与不可见字符',
    category: 'attribute',
    severity: 'low',
    desc: '文本字段含前后空格、不间断空格或零宽字符，导致分组与关联失败。',
    fixable: true,
    fixLabel: 'trim + 去不可见字符',
    run(ctx) {
      const hits = [];
      let count = 0;
      ctx.features.forEach((f, i) => {
        const p = f.properties || {};
        for (const k of Object.keys(p)) {
          const v = p[k];
          if (typeof v !== 'string') continue;
          if (v !== v.trim() || /[\u00A0\u200B-\u200D\uFEFF]/.test(v)) {
            count++;
            samplePush(hits, { index: i, fid: fidOf(f, i, ctx.idField), field: k, value: v, message: `${k}=${JSON.stringify(v)}` });
          }
        }
      });
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples: hits }] : [];
    },
  },
  {
    id: 'A008',
    name: '数值异常值',
    category: 'attribute',
    severity: 'medium',
    desc: '数值字段存在明显离群（超过均值 ±5σ）或负值（针对面积、长度、人口等非负语义字段）。',
    fixable: false,
    run(ctx) {
      const out = [];
      const NONNEG = /(area|面积|len|length|长度|count|数量|pop|人口|value|金额|num)/i;
      for (const p of ctx.profiles) {
        if (p.kind !== 'number' && p.kind !== 'numeric-text') continue;
        if (isIdLike(p.name)) continue;
        if (p.mean === null || p.min === null) continue;
        const vals = [];
        for (const f of ctx.features.slice(0, 20000)) {
          const v = f.properties ? f.properties[p.name] : undefined;
          if (isNumericLike(v)) vals.push(Number(String(v).replace(/,/g, '')));
        }
        if (vals.length < 8) continue;
        const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
        const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
        const hits = [];
        let count = 0;
        if (sd > 0) {
          ctx.features.forEach((f, i) => {
            const v = f.properties ? f.properties[p.name] : undefined;
            if (!isNumericLike(v)) return;
            const n = Number(String(v).replace(/,/g, ''));
            if (Math.abs(n - mean) > 5 * sd) {
              count++;
              samplePush(hits, { index: i, fid: fidOf(f, i, ctx.idField), field: p.name, value: n, message: `${p.name}=${n} 偏离均值 ${(Math.abs(n - mean) / sd).toFixed(1)}σ` });
            }
          });
        }
        if (NONNEG.test(p.name) && p.min < 0) {
          let neg = 0;
          ctx.features.forEach((f, i) => {
            const v = f.properties ? f.properties[p.name] : undefined;
            if (isNumericLike(v) && Number(String(v).replace(/,/g, '')) < 0) {
              neg++;
              samplePush(hits, { index: i, fid: fidOf(f, i, ctx.idField), field: p.name, value: v, message: `${p.name} 出现负值` });
            }
          });
          count += neg;
        }
        if (count) out.push({ ruleId: this.id, severity: this.severity, count, samples: hits, fields: [p.name] });
      }
      return out;
    },
  },
  {
    id: 'A009',
    name: '日期格式不统一',
    category: 'attribute',
    severity: 'medium',
    desc: '同一字段混用多种日期格式，解析结果不可靠。',
    fixable: false,
    run(ctx) {
      const out = [];
      for (const p of ctx.profiles) {
        if (p.kind !== 'text' && p.kind !== 'numeric-text') continue;
        const patterns = new Map();
        const samples = [];
        ctx.features.forEach((f, i) => {
          const v = f.properties ? f.properties[p.name] : undefined;
          const pat = datePattern(v);
          if (!pat) return;
          patterns.set(pat, (patterns.get(pat) || 0) + 1);
          samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), field: p.name, value: v, message: `${p.name}=${v} (${pat})` });
        });
        if (patterns.size > 1) {
          const count = [...patterns.values()].reduce((a, b) => a + b, 0);
          out.push({
            ruleId: this.id,
            severity: this.severity,
            count,
            samples,
            fields: [p.name],
            hint: `格式: ${[...patterns.keys()].join(' / ')}`,
          });
        }
      }
      return out;
    },
  },
  {
    id: 'A010',
    name: '枚举值写法不一致',
    category: 'attribute',
    severity: 'medium',
    desc: '同一含义出现大小写、全半角或空格差异（如 "北京" 与 "北京市"、"Road"/"road"）。',
    fixable: true,
    fixLabel: '枚举归一（保留最高频写法）',
    run(ctx) {
      const out = [];
      for (const p of ctx.profiles) {
        if (p.kind !== 'text') continue;
        if (p.distinct > 60) continue;
        const groups = new Map();
        for (const f of ctx.features) {
          const v = f.properties ? f.properties[p.name] : undefined;
          if (typeof v !== 'string' || !v.trim()) continue;
          const k = normEnum(v);
          if (!groups.has(k)) groups.set(k, new Map());
          const m = groups.get(k);
          m.set(v, (m.get(v) || 0) + 1);
        }
        const dupGroups = [...groups.entries()].filter(([, m]) => m.size > 1);
        if (!dupGroups.length) continue;
        const samples = dupGroups.slice(0, 8).map(([k, m]) => ({
          field: p.name,
          message: `${p.name}: ${[...m.keys()].map((x) => `"${x}"`).join(' / ')}`,
        }));
        out.push({
          ruleId: this.id,
          severity: this.severity,
          count: dupGroups.length,
          samples,
          fields: [p.name],
        });
      }
      return out;
    },
  },

  /* ---- 元数据 ---- */
  {
    id: 'M001',
    name: '缺少坐标系声明',
    category: 'metadata',
    severity: 'low',
    desc: '文件未声明 CRS（RFC 7946 默认 WGS84），下游无法判断是否需投影转换。',
    fixable: true,
    fixLabel: '补写 WGS84 声明',
    run(ctx) {
      const crs = ctx.fc.crs;
      const hasCrs = crs && (crs.properties?.name || crs.name);
      const metaCrs = ctx.meta.crs;
      if (hasCrs || metaCrs) return [];
      return [
        {
          ruleId: this.id,
          severity: this.severity,
          count: 1,
          samples: [{ message: '未发现 crs 字段，按 WGS84 处理' }],
        },
      ];
    },
  },
  {
    id: 'M002',
    name: '缺少图层元数据',
    category: 'metadata',
    severity: 'low',
    desc: '缺少名称、来源、更新时间、责任人等描述信息，不利于共享与审计。',
    fixable: false,
    run(ctx) {
      const missing = [];
      if (!ctx.meta.title && !ctx.fc.name) missing.push('name');
      if (!ctx.meta.source) missing.push('source');
      if (!ctx.meta.updatedAt) missing.push('updatedAt');
      if (!ctx.meta.owner) missing.push('owner');
      if (!missing.length) return [];
      return [
        {
          ruleId: this.id,
          severity: this.severity,
          count: missing.length,
          samples: [{ message: `缺失字段: ${missing.join(', ')}` }],
        },
      ];
    },
  },
  {
    id: 'M003',
    name: '要素无属性',
    category: 'metadata',
    severity: 'medium',
    desc: '要素属性为空对象，无法检索、筛选与关联。',
    fixable: false,
    run(ctx) {
      const samples = [];
      let count = 0;
      ctx.features.forEach((f, i) => {
        const p = f.properties;
        if (!p || Object.keys(p).length === 0) {
          count++;
          samplePush(samples, { index: i, fid: fidOf(f, i, ctx.idField), message: 'properties 为空' });
        }
      });
      return count ? [{ ruleId: this.id, severity: this.severity, count, samples }] : [];
    },
  },
];

function guessIdFields(ctx) {
  const hints = /^(id|gid|fid|objectid|uid|uuid|code|key|编号|编码|标识)$/i;
  return ctx.fields.filter((f) => hints.test(f.trim()));
}

function firstPos(geometry) {
  let out = null;
  walkPositions(geometry, (p) => {
    if (!out) out = [p[0], p[1]];
  });
  return out;
}

function lineLength(line) {
  let d = 0;
  for (let i = 1; i < line.length; i++) {
    const dx = line[i][0] - line[i - 1][0];
    const dy = line[i][1] - line[i - 1][1];
    d += Math.hypot(dx, dy);
  }
  return d;
}

function coordLines(geometry) {
  if (!geometry) return [];
  const t = geometry.type;
  if (t === 'LineString') return [geometry.coordinates];
  if (t === 'MultiLineString') return geometry.coordinates;
  if (t === 'Polygon') return geometry.coordinates;
  if (t === 'MultiPolygon') return geometry.coordinates.flat();
  return [];
}

/* ------------------------------ 审计 ------------------------------ */

export function runAudit(fc, meta = {}, options = {}) {
  const ctx = buildContext(fc, meta);
  const only = options.rules ? new Set(options.rules) : null;
  const skip = options.skip ? new Set(options.skip) : null;
  const issues = [];
  const t0 = Date.now();
  for (const rule of RULES) {
    if (only && !only.has(rule.id)) continue;
    if (skip && skip.has(rule.id)) continue;
    try {
      const res = rule.run(ctx) || [];
      for (const r of res) {
        issues.push({
          ...r,
          name: rule.name,
          category: rule.category,
          desc: rule.desc,
          fixable: rule.fixable,
          fixLabel: rule.fixLabel || null,
          id: rule.id,
        });
      }
    } catch (err) {
      issues.push({
        id: rule.id,
        ruleId: rule.id,
        name: rule.name,
        category: rule.category,
        severity: 'info',
        count: 0,
        samples: [],
        error: String(err && err.message ? err.message : err),
      });
    }
  }
  const elapsed = Date.now() - t0;
  const score = computeScore(issues, ctx);
  return {
    dataset: {
      featureCount: ctx.features.length,
      analyzed: ctx.analyzed,
      truncated: ctx.truncated,
      fieldCount: ctx.fields.length,
      bbox: ctx.bbox,
      geometryTypes: countGeomTypes(fc),
      profiles: ctx.profiles,
      fields: ctx.fields,
      idField: ctx.idField,
    },
    score,
    issues: issues.sort((a, b) => (SEVERITY[b.severity] || 0) - (SEVERITY[a.severity] || 0) || b.count - a.count),
    ruleCount: RULES.length,
    ranRules: RULES.filter((r) => (!only || only.has(r.id)) && (!skip || !skip.has(r.id))).length,
    elapsedMs: elapsed,
    generatedAt: new Date().toISOString(),
  };
}

function countGeomTypes(fc) {
  const out = {};
  for (const f of fc.features) {
    const t = f.geometry ? f.geometry.type : 'None';
    out[t] = (out[t] || 0) + 1;
  }
  return out;
}

/** 0-100 分：按严重度加权求和后走饱和曲线，避免多规则叠加直接归零 */
export function computeScore(issues, ctx) {
  const total = Math.max(ctx.features.length, 1);
  const byCategory = { geometry: 0, attribute: 0, metadata: 0 };
  for (const it of issues) {
    const w = SEVERITY[it.severity] ?? 1;
    const ratio = it.total ? Math.min(it.count / Math.max(it.total, 1), 1) : Math.min(it.count / total, 1);
    const damped = Math.min(w * (0.45 + 0.55 * Math.sqrt(Math.max(ratio, 0))), w);
    const cat = it.category || 'attribute';
    byCategory[cat] = (byCategory[cat] || 0) + damped;
  }
  const raw = byCategory.geometry + byCategory.attribute + byCategory.metadata;
  const score = Math.max(0, Math.min(100, Math.round(100 * Math.exp(-raw / 60))));
  const grade = score >= 90 ? 'A' : score >= 78 ? 'B' : score >= 62 ? 'C' : score >= 45 ? 'D' : 'E';
  return {
    score,
    grade,
    penalty: Number(raw.toFixed(2)),
    byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, Number(v.toFixed(2))])),
  };
}

/* ------------------------------ 修复 ------------------------------ */

export const FIXERS = {
  G003: {
    label: '交换 x/y 轴',
    apply(fc) {
      let changed = 0;
      for (const f of fc.features) {
        walkPositions(f.geometry, (p) => {
          const x = p[0];
          p[0] = p[1];
          p[1] = x;
          changed++;
        });
      }
      return { changed, note: `交换 ${changed} 个坐标点的经纬度` };
    },
  },
  G004: {
    label: '精度归一至 6 位',
    apply(fc) {
      let changed = 0;
      const r = (n) => Math.round(n * 1e6) / 1e6;
      for (const f of fc.features) {
        walkPositions(f.geometry, (p) => {
          const nx = r(p[0]);
          const ny = r(p[1]);
          if (nx !== p[0] || ny !== p[1]) changed++;
          p[0] = nx;
          p[1] = ny;
        });
      }
      return { changed, note: `归一 ${changed} 个坐标点精度` };
    },
  },
  G005: {
    label: '闭合环并去重',
    apply(fc) {
      let changed = 0;
      for (const f of fc.features) {
        const g = f.geometry;
        if (!g) continue;
        const fixRing = (ring) => {
          const out = [];
          for (const p of ring) {
            const last = out[out.length - 1];
            if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push([p[0], p[1]]);
          }
          if (out.length >= 1) {
            const a = out[0];
            const b = out[out.length - 1];
            if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]]);
          }
          return out;
        };
        if (g.type === 'Polygon') {
          const before = JSON.stringify(g.coordinates);
          g.coordinates = g.coordinates.map(fixRing).filter((r) => r.length >= 4);
          if (JSON.stringify(g.coordinates) !== before) changed++;
        } else if (g.type === 'MultiPolygon') {
          const before = JSON.stringify(g.coordinates);
          g.coordinates = g.coordinates
            .map((poly) => poly.map(fixRing).filter((r) => r.length >= 4))
            .filter((poly) => poly.length);
          if (JSON.stringify(g.coordinates) !== before) changed++;
        }
      }
      return { changed, note: `闭合/清理 ${changed} 个面要素` };
    },
  },
  G007: {
    label: '移除重复顶点',
    apply(fc) {
      let changed = 0;
      const dedupe = (line) => {
        const out = [];
        for (const p of line) {
          const last = out[out.length - 1];
          if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
        }
        return out;
      };
      for (const f of fc.features) {
        const g = f.geometry;
        if (!g) continue;
        const before = JSON.stringify(g.coordinates);
        if (g.type === 'LineString') g.coordinates = dedupe(g.coordinates);
        else if (g.type === 'MultiLineString') g.coordinates = g.coordinates.map(dedupe);
        else if (g.type === 'Polygon') g.coordinates = g.coordinates.map(dedupe);
        else if (g.type === 'MultiPolygon') g.coordinates = g.coordinates.map((p) => p.map(dedupe));
        if (JSON.stringify(g.coordinates) !== before) changed++;
      }
      return { changed, note: `清理 ${changed} 个要素的重复顶点` };
    },
  },
  A001: {
    label: '去重（保留首条）',
    apply(fc) {
      const seen = new Set();
      const kept = [];
      for (const f of fc.features) {
        const h = featureHash(f);
        if (seen.has(h)) continue;
        seen.add(h);
        kept.push(f);
      }
      const removed = fc.features.length - kept.length;
      fc.features = kept;
      return { changed: removed, note: `删除 ${removed} 个完全重复要素` };
    },
  },
  A003: {
    label: '规范化字段名',
    apply(fc) {
      const names = fieldNames(fc);
      const map = new Map();
      const used = new Set();
      for (const n of names) {
        let s = n
          .trim()
          .replace(/[\u3000]/g, ' ')
          .replace(/\s+/g, '_')
          .replace(/[^\w\u4e00-\u9fa5]/g, '_')
          .replace(/_+/g, '_')
          .replace(/^_|_$/g, '');
        if (!s) s = 'field';
        if (/^[A-Z]/.test(s) || /[A-Z]/.test(s)) s = s.toLowerCase();
        let cand = s;
        let k = 2;
        while (used.has(cand)) cand = `${s}_${k++}`;
        used.add(cand);
        if (cand !== n) map.set(n, cand);
      }
      if (!map.size) return { changed: 0, note: '字段名已规范' };
      for (const f of fc.features) {
        const p = f.properties || {};
        const np = {};
        for (const [k, v] of Object.entries(p)) np[map.get(k) || k] = v;
        f.properties = np;
      }
      return { changed: map.size, note: `重命名 ${map.size} 个字段: ${[...map.entries()].map(([a, b]) => `${a}→${b}`).join(', ')}` };
    },
  },
  A005: {
    label: '占位符转 null',
    apply(fc) {
      let changed = 0;
      for (const f of fc.features) {
        const p = f.properties || {};
        for (const k of Object.keys(p)) {
          const v = p[k];
          const sentinel = typeof v === 'number' && [-9999, -999, -99999, 9999, 99999].includes(v);
          if (isPlaceholder(v) || sentinel) {
            p[k] = null;
            changed++;
          }
        }
      }
      return { changed, note: `置空 ${changed} 个占位符值` };
    },
  },
  A006: {
    label: '数值化清洗',
    apply(fc) {
      let changed = 0;
      const touched = [];
      const fields = fieldNames(fc);
      for (const fld of fields) {
        if (isIdLike(fld)) continue; // 编号/编码类字段保持文本，避免丢前导零
        const vals = fc.features.map((f) => (f.properties ? f.properties[fld] : undefined)).filter((v) => !isEmptyVal(v));
        if (vals.length < 3) continue;
        const numeric = vals.filter(isNumericLike).length;
        if (numeric / vals.length < 0.6) continue; // 只处理本应以数值为主的字段
        let n = 0;
        for (const f of fc.features) {
          const p = f.properties;
          if (!p || isEmptyVal(p[fld])) continue;
          const v = p[fld];
          if (typeof v === 'number') continue;
          const m = String(v).replace(/,/g, '').match(/-?\d+(\.\d+)?([eE][+-]?\d+)?/);
          if (m) {
            p[fld] = Number(m[0]);
            n++;
          }
        }
        if (n) {
          changed += n;
          touched.push(`${fld}(${n})`);
        }
      }
      return { changed, note: `数值化 ${changed} 个单元格 ${touched.length ? '· ' + touched.join(' ') : ''}` };
    },
  },
  A007: {
    label: 'trim + 去不可见字符',
    apply(fc) {
      let changed = 0;
      for (const f of fc.features) {
        const p = f.properties || {};
        for (const k of Object.keys(p)) {
          const v = p[k];
          if (typeof v !== 'string') continue;
          const nv = v.replace(/[\u00A0\u200B-\u200D\uFEFF]/g, '').trim();
          if (nv !== v) {
            p[k] = nv;
            changed++;
          }
        }
      }
      return { changed, note: `清理 ${changed} 个文本值` };
    },
  },
  A010: {
    label: '枚举归一',
    apply(fc) {
      let changed = 0;
      const fields = fieldNames(fc);
      for (const fld of fields) {
        const groups = new Map();
        for (const f of fc.features) {
          const v = f.properties ? f.properties[fld] : undefined;
          if (typeof v !== 'string' || !v.trim()) continue;
          const k = normEnum(v);
          if (!groups.has(k)) groups.set(k, new Map());
          const m = groups.get(k);
          m.set(v, (m.get(v) || 0) + 1);
        }
        const canon = new Map();
        for (const [, m] of groups) {
          if (m.size < 2) continue;
          const best = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
          for (const v of m.keys()) if (v !== best) canon.set(v, best);
        }
        if (!canon.size) continue;
        for (const f of fc.features) {
          const p = f.properties;
          if (!p) continue;
          const v = p[fld];
          if (typeof v === 'string' && canon.has(v)) {
            p[fld] = canon.get(v);
            changed++;
          }
        }
      }
      return { changed, note: `归一 ${changed} 个枚举值` };
    },
  },
  M001: {
    label: '补写 WGS84 声明',
    apply(fc) {
      fc.crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } };
      return { changed: 1, note: '已写入 CRS84 (WGS84) 声明' };
    },
  },
};

export function applyFixes(fc, fixIds) {
  const clone = structuredClone(fc);
  const log = [];
  const order = ['A001', 'A003', 'A005', 'A006', 'A007', 'A010', 'G003', 'G004', 'G005', 'G007', 'M001'];
  const ids = [...new Set(fixIds)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (const id of ids) {
    const fx = FIXERS[id];
    if (!fx) {
      log.push({ id, ok: false, note: '无自动修复器' });
      continue;
    }
    try {
      const res = fx.apply(clone);
      log.push({ id, ok: true, label: fx.label, changed: res.changed, note: res.note });
    } catch (err) {
      log.push({ id, ok: false, note: String(err && err.message ? err.message : err) });
    }
  }
  return { fc: clone, log };
}