/** 子集表达式自测 */
import { compileExpression, filterFeatures } from '../src/expression.mjs';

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

const rows = [
  { name: '武昌区', pop: 1090000, type: '区', area: 82.4, note: null },
  { name: '洪山区', pop: 1210000, type: '区', area: 570.0, note: '大' },
  { name: '汉口', pop: 960000, type: '街道', area: 28.3, note: '' },
  { name: 'Wuhan West', pop: 45000, type: 'station', area: 1.2, note: 'x' },
];
const fields = ['name', 'pop', 'type', 'area', 'note'];

const cases = [
  ['"pop" > 1000000', 2],
  ['"pop" >= 960000', 3],
  ['"type" = \'区\'', 2],
  ['"type" LIKE \'%站%\' OR "type" = \'station\'', 1],
  ['"note" IS NULL', 1],
  ['"note" IS NOT NULL', 3],
  ['"pop" BETWEEN 40000 AND 50000', 1],
  ['"type" IN (\'街道\', \'station\')', 2],
  ['NOT "type" = \'区\'', 2],
  ['"pop" > 100000 AND "area" < 100', 2],
  ['("type" = \'区\' OR "type" = \'街道\') AND "pop" > 1000000', 2],
  ['', 4],
];

console.log('■ 表达式求值');
for (const [expr, expected] of cases) {
  const r = filterFeatures(rows, expr, fields);
  ok(r.matched === expected, `${expr || '(空)'} → ${expected}`, `实际 ${r.matched}`);
}

console.log('\n■ 字段缺失提示');
{
  const r = filterFeatures(rows, '"nope" = 1', fields);
  ok(r.missing.includes('nope'), '报告不存在的字段', r.missing.join(','));
}

console.log('\n■ 错误处理');
{
  const bad = [
    ['"pop" >', '缺少比较值'],
    ['"pop" = \'abc', '字符串未闭合'],
    ['"pop" ~ 1', '不支持的运算符'],
    ['"pop" > 1 EXTRA', '多余内容'],
  ];
  for (const [expr, expectMsg] of bad) {
    let msg = '';
    try {
      compileExpression(expr, fields);
    } catch (e) {
      msg = e.message;
    }
    ok(msg.length > 0, `拒绝非法表达式: ${expr}`, msg);
  }
}

console.log('\n■ 类型宽松比较');
{
  ok(compileExpression('"pop" = \'1090000\'', fields).test(rows[0]), '数字字段与字符串字面量比较');
  ok(!compileExpression('"name" = \'武昌\'', fields).test(rows[0]), '字符串精确匹配不是前缀匹配');
  ok(compileExpression('"name" LIKE \'武%\'', fields).test(rows[0]), 'LIKE 前缀匹配');
  ok(compileExpression('"name" LIKE \'洪山%\'', fields).test(rows[1]), 'LIKE 前缀匹配（中文）');
  ok(compileExpression('"name" LIKE \'%区\'', fields).test(rows[1]), 'LIKE 后缀匹配');
  ok(!compileExpression('"note" IS NULL', fields).test(rows[2]), 'IS NULL 只认 NULL，空串不算空');
}

console.log(`\n${fail === 0 ? 'ok' : 'FAILED'}  通过 ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);