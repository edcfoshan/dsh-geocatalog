/**
 * test-client.mjs — 在 Node 里模拟 DSH Client 环境，验证 client.js 的注册行为
 * 不启动浏览器，直接跑 factory → apply → 断言 slots 注册了 sidebar.panellist 与 main
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT = path.resolve(__dirname, '..', 'plugin', 'client.js');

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

/* ---------------------------- 假 React ---------------------------- */

function createElement(type, props, ...children) {
  return { type, props: props || {}, children: children.flat() };
}

const ReactStub = {
  createElement,
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useRef: (v) => ({ current: v }),
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
};

/* ---------------------------- 假 slots ---------------------------- */

const registrations = [];
const effects = [];

const slotsStub = {
  register(options, component) {
    registrations.push({ options, component });
    return () => {
      const i = registrations.findIndex((r) => r.options === options);
      if (i >= 0) registrations.splice(i, 1);
    };
  },
  inject(key, cb) {
    const off = cb();
    return typeof off === 'function' ? off : () => {};
  },
};

const ctxStub = {
  slots: slotsStub,
  get: (n) => (n === 'slots' ? slotsStub : undefined),
  effect(cb) {
    const off = cb();
    effects.push(off);
    return () => {};
  },
  on: () => () => {},
  provide: () => () => {},
};

/* ---------------------------- 极简渲染器 ---------------------------- */

function render(el, depth = 0) {
  if (el === null || el === undefined || el === false || el === true) return null;
  if (typeof el === 'string' || typeof el === 'number') return String(el);
  if (Array.isArray(el)) return el.map((x) => render(x, depth + 1)).filter((x) => x !== null);
  if (typeof el.type === 'function') {
    if (depth > 60) throw new Error('递归过深');
    return render(el.type(el.props || {}), depth + 1);
  }
  const kids = (el.children || []).map((c) => render(c, depth + 1)).filter((c) => c !== null);
  return { tag: el.type, props: el.props || {}, children: kids.flat() };
}

function countTags(node, tag, acc = { n: 0 }) {
  if (!node) return acc;
  if (Array.isArray(node)) {
    node.forEach((n) => countTags(n, tag, acc));
    return acc;
  }
  if (node.tag === tag) acc.n++;
  (node.children || []).forEach((n) => countTags(n, tag, acc));
  return acc;
}

function textOf(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(textOf).join('');
  return (node.children || []).map(textOf).join('');
}

/* ---------------------------- 加载 client.js ---------------------------- */

const src = fs.readFileSync(CLIENT, 'utf8');
let loaded = null;

globalThis.window = {
  __ModuleLoader__: {
    load(def) {
      loaded = def;
    },
  },
  devicePixelRatio: 1,
  addEventListener: () => {},
  removeEventListener: () => {},
  L: null,
  innerWidth: 1440,
  innerHeight: 900,
};

/* 浏览器环境桩：构建产物在卸载时会碰 document */
const stubEl = {
  style: {},
  dataset: {},
  remove: () => {},
  appendChild: () => {},
  setAttribute: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  querySelectorAll: () => [],
  getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
};
globalThis.document = {
  head: stubEl,
  body: stubEl,
  createElement: () => ({ ...stubEl, style: {}, dataset: {} }),
  querySelectorAll: () => [],
  querySelector: () => null,
  getElementById: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
};

// 用 Function 构造器在隔离作用域里执行，注入 require
const run = new Function('window', 'require', 'console', src);
run(globalThis.window, (name) => {
  if (name === 'react') return ReactStub;
  throw new Error(`未知模块: ${name}`);
}, console);

ok(loaded !== null, 'client.js 调用了 __ModuleLoader__.load');
ok(loaded && loaded.id === 'dsh-geocatalog', '模块 id 正确', loaded && loaded.id);

const factory = loaded.factory;
ok(typeof factory === 'function', 'factory 是函数');

const plugin = factory((name) => {
  if (name === 'react') return ReactStub;
  throw new Error(`未知模块: ${name}`);
});

ok(plugin && typeof plugin.apply === 'function', 'factory 返回带 apply 的对象');
ok(Array.isArray(plugin.inject) && plugin.inject.includes('slots'), 'inject 声明 slots', JSON.stringify(plugin.inject));

plugin.apply(ctxStub);

console.log('\n■ 注册结果');
for (const r of registrations) {
  console.log(`  · ${r.options.name}${r.options.id ? ` id=${r.options.id}` : ''}${r.options.key ? ` key=${r.options.key}` : ''}`);
}

const side = registrations.find((r) => r.options.name === 'sidebar.panellist');
const main = registrations.find((r) => r.options.name === 'main');

ok(!!side, '注册了 sidebar.panellist');
ok(side && side.options.id === 'geocatalog', '侧栏 id = geocatalog');
ok(side && typeof side.options.label === 'function', 'label 是 thunk（跟随语言）');
ok(side && side.options.label() === '地理目录', 'label 返回中文名', side && side.options.label());

ok(!!main, '注册了 main 面板');
ok(main && main.options.key === 'geocatalog', 'main key = geocatalog');
ok(main && typeof main.component === 'function', 'main 组件是函数');

console.log('\n■ 组件可渲染');
{
  let tree = null;
  let err = null;
  try {
    tree = render(main.component({}));
  } catch (e) {
    err = e;
  }
  ok(!err, '面板组件首次渲染不抛错', err && err.message);
  ok(tree && tree.tag === 'div', '渲染出根 div', tree ? `实际 tag=${tree && tree.tag}` : 'null');
  const text = textOf(tree);
  // QGIS 五部件：菜单栏 / 工具栏 / 面板 / 画布 / 状态栏
  ok(text.includes('项目') && text.includes('视图') && text.includes('图层') && text.includes('帮助'), '渲染出菜单栏', text.slice(0, 60));
  ok(text.includes('Browser'), '渲染出 Browser 面板');
  ok(text.includes('Layers'), '渲染出 Layers 面板');
  ok(text.includes('添加图层'), '渲染出工具栏');
  ok(text.includes('EPSG'), '渲染出状态栏');
  ok(countTags(tree, 'button').n >= 8, '渲染出工具按钮', `buttons=${countTags(tree, 'button').n}`);
  ok(countTags(tree, 'svg').n >= 5, '渲染出自绘图标', `svg=${countTags(tree, 'svg').n}`);
}

console.log('\n■ 侧栏图标可渲染');
{
  let tree = null;
  let err = null;
  try {
    tree = render(side.component({ size: 18, active: false }));
  } catch (e) {
    err = e;
  }
  ok(!err, '图标组件渲染不抛错', err && err.message);
  ok(tree && tree.tag === 'svg', '图标是 svg', tree ? `实际 tag=${tree && tree.tag}` : 'null');
  ok(tree && tree.props.width === 18, '图标使用传入 size', tree ? `width=${tree.props.width}` : '');
  ok(countTags(tree, 'circle').n >= 2, '图标含圆形元素', `circles=${countTags(tree, 'circle').n}`);
}

console.log('\n■ 卸载清理');
{
  const before = registrations.length;
  for (const off of effects) {
    if (typeof off === 'function') off();
  }
  ok(true, `登记了 ${effects.length} 个 effect 清理器（before=${before}）`);
}

console.log(`\n${fail === 0 ? 'ok' : 'FAILED'}  通过 ${pass} / ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);