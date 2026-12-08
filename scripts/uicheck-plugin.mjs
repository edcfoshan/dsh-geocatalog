/**
 * uicheck-plugin.mjs — 在真实 DSH Web GUI 里验证 GeoCatalog 面板
 * 用法： node scripts/uicheck-plugin.mjs [guiUrl] [port]
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GUI = process.argv[2] || 'http://127.0.0.1:61249';
const PORT = Number(process.argv[3] || 9334);
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('未找到 Chrome/Edge');
  process.exit(1);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'geocat-plugin-'));
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`,
    '--window-size=1680,1000',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitVersion() {
  for (let i = 0; i < 80; i++) {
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

await waitVersion();
const listRes = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
let target = listRes.find((t) => t.type === 'page');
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
const send = (method, params = {}) => {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
};
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __error: r.exceptionDetails.exception?.description || r.exceptionDetails.text };
  return r.result.value;
};

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Page.navigate', { url: GUI });
await sleep(6000);

const report = {};
report.title = await evalJs('document.title');
report.sidebarIcons = await evalJs(
  '[...document.querySelectorAll("button, a, [role=button]")].map(e=>e.getAttribute("aria-label")||e.getAttribute("title")||e.textContent||"").filter(t=>t&&t.length<20).slice(0,40)',
);

// 找到并点击 GeoCatalog 入口
const clicked = await evalJs(`(() => {
  const cands = [...document.querySelectorAll('button, [role=button], a')];
  const hit = cands.find(e => {
    const label = (e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent || '').trim();
    return label.includes('地理目录') || label.includes('GeoCatalog') || label.includes('geocatalog');
  });
  if (!hit) return { found: false, sample: cands.slice(0,20).map(e=>(e.getAttribute('aria-label')||e.textContent||'').trim().slice(0,20)) };
  hit.click();
  return { found: true, label: (hit.getAttribute('aria-label') || hit.textContent || '').trim().slice(0, 40) };
})()`);
report.entry = clicked;
await sleep(3500);

report.panelPresent = await evalJs(`!!document.body.innerText.match(/地理数据目录/)`);
report.panelText = await evalJs(`document.body.innerText.replace(/\\s+/g,' ').slice(0, 700)`);
report.tableRows = await evalJs(`document.querySelectorAll('table tbody tr').length`);
report.canvasCount = await evalJs(`document.querySelectorAll('canvas').length`);
report.buttons = await evalJs(`[...document.querySelectorAll('button')].map(b=>b.textContent.trim()).filter(Boolean).slice(0,40)`);

const errs = events
  .filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error'))
  .map((e) => (e.method === 'Runtime.exceptionThrown' ? e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text : e.params.entry.text));
report.errors = errs.slice(0, 8);

const shot = await send('Page.captureScreenshot', { format: 'png' });
const shotPath = path.resolve('shots', 'plugin-panel.png');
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