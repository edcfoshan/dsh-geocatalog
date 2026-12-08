/**
 * expression.mjs — QGIS 风格子集字符串（subset string）求值器
 *
 * 支持语法（QgsExpression 的常用子集）：
 *   "field" = 'value'        "pop" > 1000        "name" LIKE '武%'
 *   "a" IN (1,2,3)           "b" IS NULL          "c" BETWEEN 1 AND 9
 *   AND / OR / NOT / ( )
 *   字段可写 "name" 或裸 name
 *
 * 目标不是完整 QgsExpression，而是覆盖属性筛选 90% 的日常写法，
 * 且严格不用 eval / new Function。
 */

const OP = {
  '>=': (a, b) => a >= b,
  '<=': (a, b) => a <= b,
  '!=': (a, b) => a !== b,
  '<>': (a, b) => a !== b,
  '=': (a, b) => looseEq(a, b),
  '==': (a, b) => looseEq(a, b),
  '>': (a, b) => a > b,
  '<': (a, b) => a < b,
};

function looseEq(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return a === b;
  if (typeof a === 'number' || typeof b === 'number') {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na === nb;
  }
  return String(a) === String(b);
}

/* ------------------------------ 词法 ------------------------------ */

function tokenize(src) {
  const tokens = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '(' || c === ')' || c === ',') {
      tokens.push({ t: c });
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      let j = i + 1;
      let out = '';
      while (j < n) {
        if (src[j] === quote) {
          if (src[j + 1] === quote) {
            out += quote;
            j += 2;
            continue;
          }
          break;
        }
        out += src[j];
        j++;
      }
      if (j >= n) throw new Error('字符串未闭合');
      tokens.push({ t: quote === '"' ? 'field' : 'string', v: out });
      i = j + 1;
      continue;
    }
    // 比较运算符
    const two = src.slice(i, i + 2);
    if (['>=', '<=', '!=', '<>', '=='].includes(two)) {
      tokens.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('=<>'.includes(c)) {
      tokens.push({ t: 'op', v: c });
      i++;
      continue;
    }
    // 数字
    const numMatch = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(i));
    if (numMatch) {
      tokens.push({ t: 'number', v: Number(numMatch[0]) });
      i += numMatch[0].length;
      continue;
    }
    // 标识符 / 关键字
    const idMatch = /^[A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5.]*/.exec(src.slice(i));
    if (idMatch) {
      const raw = idMatch[0];
      const up = raw.toUpperCase();
      if (['AND', 'OR', 'NOT', 'LIKE', 'IN', 'IS', 'NULL', 'BETWEEN', 'TRUE', 'FALSE'].includes(up)) {
        tokens.push({ t: 'kw', v: up });
      } else {
        tokens.push({ t: 'ident', v: raw });
      }
      i += raw.length;
      continue;
    }
    throw new Error(`无法识别的字符: ${c}`);
  }
  return tokens;
}

/* ------------------------------ 语法（递归下降） ------------------------------ */

class Parser {
  constructor(tokens, fields) {
    this.tokens = tokens;
    this.pos = 0;
    this.fields = fields ? new Set(fields) : null;
    this.missing = new Set();
  }

  peek() {
    return this.tokens[this.pos];
  }
  next() {
    return this.tokens[this.pos++];
  }
  expect(type, value) {
    const tok = this.next();
    if (!tok || tok.t !== type || (value !== undefined && tok.v !== value)) {
      throw new Error(`期望 ${value || type}，实际 ${tok ? tok.t + ':' + (tok.v ?? '') : '结束'}`);
    }
    return tok;
  }

  parse() {
    const ast = this.parseOr();
    if (this.pos < this.tokens.length) throw new Error('表达式尾部有多余内容');
    return { ast, missing: [...this.missing] };
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.peek() && this.peek().t === 'kw' && this.peek().v === 'OR') {
      this.next();
      left = { k: 'or', a: left, b: this.parseAnd() };
    }
    return left;
  }

  parseAnd() {
    let left = this.parseNot();
    while (this.peek() && this.peek().t === 'kw' && this.peek().v === 'AND') {
      this.next();
      left = { k: 'and', a: left, b: this.parseNot() };
    }
    return left;
  }

  parseNot() {
    const tok = this.peek();
    if (tok && tok.t === 'kw' && tok.v === 'NOT') {
      this.next();
      return { k: 'not', a: this.parseNot() };
    }
    return this.parsePrimary();
  }

  parsePrimary() {
    const tok = this.peek();
    if (!tok) throw new Error('表达式意外结束');
    if (tok.t === '(') {
      this.next();
      const inner = this.parseOr();
      this.expect(')');
      return inner;
    }
    return this.parsePredicate();
  }

  fieldName(node) {
    const name = node.v;
    if (this.fields && !this.fields.has(name)) {
      // QGIS 允许带表前缀，去掉前缀再比对
      const short = name.includes('.') ? name.split('.').pop() : name;
      if (!this.fields.has(short)) this.missing.add(name);
      return short;
    }
    return name;
  }

  parseFieldRef() {
    const tok = this.next();
    if (!tok || (tok.t !== 'field' && tok.t !== 'ident')) throw new Error('此处应为字段名');
    return this.fieldName(tok);
  }

  parseValue() {
    const tok = this.next();
    if (!tok) throw new Error('缺少比较值');
    if (tok.t === 'number') return { k: 'lit', v: tok.v };
    if (tok.t === 'string') return { k: 'lit', v: tok.v };
    if (tok.t === 'kw' && (tok.v === 'TRUE' || tok.v === 'FALSE')) return { k: 'lit', v: tok.v === 'TRUE' };
    if (tok.t === 'kw' && tok.v === 'NULL') return { k: 'lit', v: null };
    if (tok.t === 'field' || tok.t === 'ident') return { k: 'field', name: this.fieldName(tok) };
    throw new Error(`无法解析的值: ${tok.t}`);
  }

  parsePredicate() {
    const fieldNode = { k: 'field', name: this.parseFieldRef() };
    const tok = this.peek();
    if (!tok) throw new Error('字段后缺少运算符');

    // IS [NOT] NULL
    if (tok.t === 'kw' && tok.v === 'IS') {
      this.next();
      let negate = false;
      if (this.peek() && this.peek().t === 'kw' && this.peek().v === 'NOT') {
        this.next();
        negate = true;
      }
      this.expect('kw', 'NULL');
      return { k: negate ? 'notnull' : 'isnull', field: fieldNode.name };
    }

    // [NOT] LIKE / IN / BETWEEN
    let negate = false;
    let cur = this.peek();
    if (cur && cur.t === 'kw' && cur.v === 'NOT') {
      this.next();
      negate = true;
      cur = this.peek();
    }

    if (cur && cur.t === 'kw' && cur.v === 'LIKE') {
      this.next();
      const pat = this.next();
      if (!pat || (pat.t !== 'string' && pat.t !== 'ident' && pat.t !== 'field')) throw new Error('LIKE 后应为模式串');
      return { k: negate ? 'notlike' : 'like', field: fieldNode.name, pattern: String(pat.v) };
    }

    if (cur && cur.t === 'kw' && cur.v === 'IN') {
      this.next();
      this.expect('(');
      const list = [];
      for (;;) {
        list.push(this.parseValue());
        const sep = this.peek();
        if (sep && sep.t === ',') {
          this.next();
          continue;
        }
        break;
      }
      this.expect(')');
      return { k: negate ? 'notin' : 'in', field: fieldNode.name, list };
    }

    if (cur && cur.t === 'kw' && cur.v === 'BETWEEN') {
      this.next();
      const lo = this.parseValue();
      this.expect('kw', 'AND');
      const hi = this.parseValue();
      return { k: negate ? 'notbetween' : 'between', field: fieldNode.name, lo, hi };
    }

    if (cur && cur.t === 'op') {
      this.next();
      return { k: 'cmp', op: cur.v, field: fieldNode.name, value: this.parseValue() };
    }

    throw new Error('不支持的写法（支持 = != > >= < <= LIKE IN BETWEEN IS NULL）');
  }
}

/* ------------------------------ 求值 ------------------------------ */

function val(prop, node) {
  if (node.k === 'lit') return node.v;
  if (node.k === 'field') return prop[node.name];
  return undefined;
}

function likeToRegExp(pattern) {
  let out = '^';
  for (const ch of String(pattern)) {
    if (ch === '%') out += '.*';
    else if (ch === '_') out += '.';
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(out + '$', 'su');
}

function evaluate(node, props) {
  switch (node.k) {
    case 'or':
      return evaluate(node.a, props) || evaluate(node.b, props);
    case 'and':
      return evaluate(node.a, props) && evaluate(node.b, props);
    case 'not':
      return !evaluate(node.a, props);
    case 'isnull': {
      // 与 QGIS / SQL 一致：只有 NULL 才算空，空字符串不算
      const v = props[node.field];
      return v === null || v === undefined;
    }
    case 'notnull': {
      const v = props[node.field];
      return !(v === null || v === undefined);
    }
    case 'cmp': {
      const left = props[node.field];
      const right = val(props, node.value);
      const fn = OP[node.op];
      if (!fn) return false;
      if (node.op === '=' || node.op === '==' || node.op === '!=' || node.op === '<>') return fn(left, right);
      if (left === null || left === undefined || right === null || right === undefined) return false;
      const nl = Number(left);
      const nr = Number(right);
      if (Number.isFinite(nl) && Number.isFinite(nr)) return fn(nl, nr);
      return fn(String(left), String(right));
    }
    case 'like':
      return likeToRegExp(node.pattern).test(String(props[node.field] ?? ''));
    case 'notlike':
      return !likeToRegExp(node.pattern).test(String(props[node.field] ?? ''));
    case 'in':
      return node.list.some((item) => looseEq(props[node.field], val(props, item)));
    case 'notin':
      return !node.list.some((item) => looseEq(props[node.field], val(props, item)));
    case 'between': {
      const v = Number(props[node.field]);
      const lo = Number(val(props, node.lo));
      const hi = Number(val(props, node.hi));
      if (![v, lo, hi].every(Number.isFinite)) return false;
      return v >= lo && v <= hi;
    }
    case 'notbetween': {
      const v = Number(props[node.field]);
      const lo = Number(val(props, node.lo));
      const hi = Number(val(props, node.hi));
      if (![v, lo, hi].every(Number.isFinite)) return false;
      return !(v >= lo && v <= hi);
    }
    default:
      return false;
  }
}

/**
 * 编译一个子集表达式。
 * @param {string} src 表达式文本
 * @param {string[]} [fields] 已知字段名，用于给出「字段不存在」提示
 * @returns {{ test:(props:object)=>boolean, source:string, missing:string[] }}
 */
export function compileExpression(src, fields) {
  const text = String(src || '').trim();
  if (!text) {
    return { test: () => true, source: '', missing: [], empty: true };
  }
  const tokens = tokenize(text);
  const parser = new Parser(tokens, fields);
  const { ast, missing } = parser.parse();
  return {
    test: (props) => {
      try {
        return Boolean(evaluate(ast, props || {}));
      } catch {
        return false;
      }
    },
    source: text,
    missing,
    empty: false,
  };
}

/** 便捷入口：过滤要素（支持 Feature 数组或纯属性对象数组） */
export function filterFeatures(features, expression, fields) {
  const compiled = compileExpression(expression, fields);
  if (compiled.empty) return { features, matched: features.length, total: features.length, missing: [], expression: '' };
  const propsOf = (f) => (f && typeof f === 'object' && f.properties && typeof f.properties === 'object' ? f.properties : f);
  const out = features.filter((f) => compiled.test(propsOf(f)));
  return {
    features: out,
    matched: out.length,
    total: features.length,
    missing: compiled.missing,
    expression: compiled.source,
  };
}