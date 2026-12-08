/**
 * preview.mjs — 把插件面板渲染成静态 HTML 快照，供人眼查看布局
 *
 * 假 React + 极简渲染器，把 client.js 的 React 树转成 HTML 字符串。
 * 地图区域会渲染成占位块（Leaflet 需要真实 DOM 与 useEffect）。
 *
 * 用法： node scripts/preview.mjs [out.html]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLIENT = path.join(ROOT, 'plugin', 'client.js');
const OUT = process.argv[2] || path.join(ROOT, 'preview', 'panel.html');

/* ---------------------------- 假 React ---------------------------- */

function createElement(type, props, ...children) {
  return { type, props: props || {}, children: children.flat(Infinity) };
}

const ReactStub = {
  createElement,
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useRef: (v) => ({ current: v }),
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
};

/* ---------------------------- 假环境 ---------------------------- */

const registered = [];
const ctxStub = {
  slots: {
    register(options, component) {
      registered.push({ options, component });
      return () => {};
    },
    inject(key, cb) {
      cb();
      return () => {};
    },
  },
  get: () => undefined,
  effect: (cb) => {
    cb();
    return () => {};
  },
  on: () => () => {},
  provide: () => () => {},
};

globalThis.window = {
  __ModuleLoader__: {
    load(def) {
      globalThis.__loaded = def;
    },
  },
  devicePixelRatio: 1,
  addEventListener: () => {},
  removeEventListener: () => {},
  L: null,
};

/* ---------------------------- 加载 client.js ---------------------------- */

const src = fs.readFileSync(CLIENT, 'utf8');
new Function('window', 'require', 'console', src)(globalThis.window, (name) => {
  if (name === 'react') return ReactStub;
  throw new Error('未知模块: ' + name);
}, console);

const plugin = globalThis.__loaded.factory((name) => {
  if (name === 'react') return ReactStub;
  throw new Error('未知模块: ' + name);
});
plugin.apply(ctxStub);

/* ---------------------------- 渲染成 HTML ---------------------------- */

const VOID = new Set(['input', 'img', 'br', 'hr', 'meta', 'link']);

/** React 会给数值型样式自动补 px（除下列无单位属性外），静态渲染器要模拟这一点 */
const UNITLESS = new Set([
  'flex',
  'flexGrow',
  'flexShrink',
  'opacity',
  'zIndex',
  'fontWeight',
  'lineHeight',
  'order',
  'zoom',
  'gridColumn',
  'gridRow',
]);

function styleToString(style) {
  if (!style || typeof style !== 'object') return '';
  return Object.entries(style)
    .filter(([, v]) => v !== undefined && v !== null && v !== false)
    .map(([k, v]) => {
      const css = k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
      const value = typeof v === 'number' && !UNITLESS.has(k) ? `${v}px` : String(v);
      return `${css}:${value}`;
    })
    .join(';');
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

function renderHtml(el, depth = 0) {
  if (el === null || el === undefined || el === false || el === true) return '';
  if (typeof el === 'string' || typeof el === 'number') return esc(el);
  if (Array.isArray(el)) return el.map((x) => renderHtml(x, depth + 1)).join('');
  if (typeof el.type === 'function') {
    if (depth > 80) return '';
    try {
      return renderHtml(el.type(el.props || {}), depth + 1);
    } catch (e) {
      return `<!-- 渲染失败: ${esc(e.message)} -->`;
    }
  }

  const tag = el.type;
  const props = el.props || {};
  const attrs = [];
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'children' || v === undefined || v === null || typeof v === 'function' || typeof v === 'object') continue;
    if (k === 'className') attrs.push(`class="${esc(v)}"`);
    else if (k === 'htmlFor') attrs.push(`for="${esc(v)}"`);
    else if (k.startsWith('on')) continue;
    else if (v === true) attrs.push(k);
    else if (v === false) continue;
    else attrs.push(`${k}="${esc(v)}"`);
  }
  const styleAttr = props.style ? ` style="${esc(styleToString(props.style))}"` : '';
  const kids = renderHtml(el.children || [], depth + 1);

  if (VOID.has(tag)) return `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}${styleAttr}>`;
  return `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}${styleAttr}>${kids}</${tag}>`;
}

const main = registered.find((r) => r.options.name === 'main');
const side = registered.find((r) => r.options.name === 'sidebar.panellist');

const panelHtml = renderHtml(main.component({}));
const iconHtml = renderHtml(side.component({ size: 18, active: true }));

/* ---------------------------- 组装页面 ---------------------------- */

const DSH_TOKENS_LIGHT = `
  --dsw-alias-bg-base:#ffffff;
  --dsw-alias-bg-layer-1:#f7f8fa;
  --dsw-alias-bg-layer-2:#eef0f3;
  --dsw-alias-bg-overlay:#ffffff;
  --dsw-alias-border-l1:#d8dde4;
  --dsw-alias-border-l2:#c2c9d2;
  --dsw-alias-label-primary:#1c2530;
  --dsw-alias-label-secondary:#4a5563;
  --dsw-alias-label-tertiary:#7c8794;
  --dsw-alias-brand-primary:#2f6fa8;
  --dsw-alias-state-error-primary:#c62828;
  --dsw-alias-state-success-primary:#2e7d32;
  --dsw-alias-state-warn-primary:#c17900;
`;
const DSH_TOKENS_DARK = `
  --dsw-alias-bg-base:#1b2027;
  --dsw-alias-bg-layer-1:#232a33;
  --dsw-alias-bg-layer-2:#2b333d;
  --dsw-alias-bg-overlay:#2b333d;
  --dsw-alias-border-l1:#39424e;
  --dsw-alias-border-l2:#4a5460;
  --dsw-alias-label-primary:#e6ebf1;
  --dsw-alias-label-secondary:#aab4c0;
  --dsw-alias-label-tertiary:#7f8a97;
  --dsw-alias-brand-primary:#5aa3dd;
  --dsw-alias-state-error-primary:#e06c6c;
  --dsw-alias-state-success-primary:#63b36b;
  --dsw-alias-state-warn-primary:#d9a441;
`;

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>GeoCatalog 面板预览</title>
<style>
  html,body{margin:0;height:100%;font-family:'Segoe UI','Microsoft YaHei UI',system-ui,sans-serif;}
  .stage{height:100%;display:flex;flex-direction:column;}
  .tabs{display:flex;gap:2px;padding:4px 8px;background:#2d3742;color:#dbe4ec;font-size:12px;align-items:center;}
  .tabs button{border:0;background:transparent;color:inherit;font-size:12px;padding:3px 10px;border-radius:3px;cursor:pointer;}
  .tabs button.on{background:rgba(255,255,255,.16);}
  .host{flex:1;min-height:0;display:flex;}
  .host>div{flex:1;min-width:0;}
  .light{${DSH_TOKENS_LIGHT}}
  .dark{${DSH_TOKENS_DARK}}
  .note{padding:6px 10px;background:#fdf3d8;color:#7a5b00;font-size:11.5px;border-bottom:1px solid #e8d9a8;}
</style>
</head>
<body>
<div class="stage">
  <div class="tabs">
    <button class="on" onclick="setTheme('light')">浅色主题</button>
    <button onclick="setTheme('dark')">深色主题</button>
    <span style="margin-left:12px;opacity:.7">侧栏图标：</span>
    <span style="display:inline-flex;width:26px;height:26px;align-items:center;justify-content:center;background:rgba(255,255,255,.14);border-radius:4px;color:#dbe4ec">${iconHtml}</span>
    <span style="margin-left:auto;opacity:.7">静态快照 · 地图区域为占位</span>
  </div>
  <div class="note">这是 <code>plugin/client.js</code> 渲染出的布局快照（假 React 渲染，无 useEffect）。地图与数据为占位，交互不可用。真实效果请打开 DSH 侧栏「地理目录」。</div>
  <div class="host light" id="host">${panelHtml}</div>
</div>
<script>
  function setTheme(name){
    const host=document.getElementById('host');
    host.className='host '+name;
    document.querySelectorAll('.tabs button').forEach((b,i)=>b.classList.toggle('on', (name==='light'&&i===0)||(name==='dark'&&i===1)));
  }
</script>
</body>
</html>`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
console.log(`已生成预览：${OUT}`);
console.log(`  面板节点数：${(panelHtml.match(/</g) || []).length} 个标签`);
console.log(`  侧栏图标：${iconHtml.length} 字节`);
console.log(`\n用浏览器打开即可查看浅色/深色两套。`);