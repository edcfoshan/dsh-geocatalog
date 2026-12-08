/**
 * uicheck.mjs — 用 CDP 驱动无头 Chrome 做真实渲染校验
 * 运行： node scripts/uicheck.mjs [url]
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const URL_TARGET = process.argv[2] || 'http://127.0.0.1:8791/';
const PORT = 9333;
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((p) => fs.existsSync(p));

if (!CHROME) {
  console.error('未找到 Chrome/Edge');
  process.exit(1);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'geocat-'));
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`,
    '--window-size=1680,1000',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitVersion() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return r.json();
    } catch {
      /* retry */
    }
    await sleep(200);
  }
  throw new Error('Chrome 调试端口未就绪');
}

const info = await waitVersion();
const listRes = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
let target = listRes.find((t) => t.type === 'page');
if (!target) {
  target = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json());
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
let msgId = 0;
const pending = new Map();
const events = [];

ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
    return;
  }
  if (msg.method) events.push(msg);
});

await new Promise((res, rej) => {
  ws.addEventListener('open', res);
  ws.addEventListener('error', rej);
});

function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'evaluate failed');
  return r.result.value;
}

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Page.navigate', { url: URL_TARGET });
await sleep(4500);

const errors = events
  .filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && ['error', 'warning'].includes(e.params.entry.level)))
  .map((e) =>
    e.method === 'Runtime.exceptionThrown'
      ? `EXCEPTION: ${e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text}`
      : `LOG(${e.params.entry.level}): ${e.params.entry.text} ${e.params.entry.url || ''}`,
  );

const report = {};
report.errors = errors;
report.title = await evalJs('document.title');
report.rows = await evalJs('document.querySelectorAll("#contents-body tr").length');
report.firstRow = await evalJs('document.querySelector("#contents-body tr")?.innerText.replace(/\\s+/g," ").slice(0,120) || ""');
report.treeNodes = await evalJs('document.querySelectorAll("#tree .tree-node").length');
report.treeLabels = await evalJs('[...document.querySelectorAll("#tree .tree-node .label")].map(e=>e.textContent).join(" | ")');
report.mapSize = await evalJs('(()=>{const m=document.getElementById("map");const r=m.getBoundingClientRect();return Math.round(r.width)+"x"+Math.round(r.height)})()');
report.leaflet = await evalJs('document.querySelectorAll("#map .leaflet-container, #map.leaflet-container").length + "|paths=" + document.querySelectorAll("#map path.leaflet-interactive").length + "|tiles=" + document.querySelectorAll("#map img.leaflet-tile").length');
report.overlay = await evalJs('document.querySelector("#map-overlay")?.innerText.replace(/\\s+/g," ").slice(0,160) || ""');
report.inspector = await evalJs('document.querySelector("#inspector-body")?.innerText.replace(/\\s+/g," ").slice(0,220) || ""');
report.statusbar = await evalJs('document.querySelector(".statusbar")?.innerText.replace(/\\s+/g," ") || ""');

// 切到治理报告
await evalJs('document.querySelector(\'#tabs .tab[data-tab="gov"]\').click()');
await sleep(500);
report.gov = await evalJs('document.querySelector("#gov-pane")?.innerText.replace(/\\s+/g," ").slice(0,300) || ""');
report.issueCount = await evalJs('document.querySelectorAll("#gov-pane .issue").length');
report.gauge = await evalJs('document.querySelector("#gov-pane .gauge")?.innerText.replace(/\\s+/g," ") || ""');

// 切到元数据
await evalJs('document.querySelector(\'#tabs .tab[data-tab="meta"]\').click()');
await sleep(400);
report.metaFields = await evalJs('document.querySelectorAll("#meta-pane [data-meta]").length');
report.dictRows = await evalJs('document.querySelectorAll("#meta-pane [data-dict]").length');

// 切到表格
await evalJs('document.querySelector(\'#tabs .tab[data-tab="table"]\').click()');
await sleep(400);
report.attrCols = await evalJs('document.querySelectorAll("#attr-table-wrap table.attr thead th").length');
report.attrRows = await evalJs('document.querySelectorAll("#attr-table-wrap table.attr tbody tr").length');

// 点击第二行数据集，验证切换
await evalJs('document.querySelectorAll("#contents-body tr")[1]?.click()');
await sleep(1600);
report.afterClick = await evalJs('document.querySelector("#detail-hint")?.innerText || ""');
report.inspector2 = await evalJs('document.querySelector("#inspector-body .ins-title")?.textContent || ""');

report.summary = await evalJs('document.querySelector("#cat-summary")?.innerText.replace(/\\s+/g," ") || ""');
// 回到地图页签后再测绘制结果（隐藏状态下 Leaflet 画布尺寸为 0）
await evalJs('document.querySelector(\'#tabs .tab[data-tab="map"]\').click()');
await sleep(800);
report.canvas = await evalJs(`(() => {
  const cs = [...document.querySelectorAll('#map canvas')];
  const out = { canvases: cs.length, dims: cs.map(c => c.width + 'x' + c.height), error: null, painted: 0 };
  for (const c of cs) {
    try {
      const ctx = c.getContext('2d');
      if (!ctx || !c.width || !c.height) continue;
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) { n++; if (n > 50) break; }
      if (n > 50) out.painted++;
    } catch (e) { out.error = String(e && e.message || e); }
  }
  const st = window.__geocat;
  out.mapLayers = st && st.mapLayer ? st.mapLayer.getLayers().length : -1;
  return out;
})()`);

// 选中脏数据集，检查问题面板
await evalJs('document.querySelectorAll("#contents-body tr")[4]?.click()');
await sleep(1500);
report.dirtyTitle = await evalJs('document.querySelector("#inspector-body .ins-title")?.textContent || ""');
await evalJs('document.querySelector(\'#tabs .tab[data-tab="gov"]\').click()');
await sleep(300);
report.dirtyIssues = await evalJs('document.querySelectorAll("#gov-pane .issue").length');
report.dirtyScore = await evalJs('document.querySelector("#gov-pane .gauge .val")?.textContent || ""');

// 触发自动修复
await evalJs('document.querySelector("#gov-fix-all")?.click()');
await sleep(2600);
report.fixLog = await evalJs('document.querySelector("#gov-log")?.innerText.replace(/\\s+/g," ").slice(0,220) || ""');
report.toast = await evalJs('document.querySelector(".toast")?.textContent || ""');
report.rowsAfterFix = await evalJs('document.querySelectorAll("#contents-body tr").length');

// 截图
const shot = await send('Page.captureScreenshot', { format: 'png' });
const shotPath = path.resolve('shots', 'ui-check.png');
fs.mkdirSync(path.dirname(shotPath), { recursive: true });
fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
report.screenshot = shotPath;

console.log(JSON.stringify(report, null, 2));

ws.close();
chrome.kill();
try {
  fs.rmSync(profile, { recursive: true, force: true });
} catch {
  /* ignore */
}
process.exit(0);