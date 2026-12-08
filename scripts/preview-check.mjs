/**
 * preview-check.mjs — 用无头 Chrome 打开静态预览，量取布局几何
 * 验证：菜单栏/工具栏/左 dock/画布/状态栏 是否各就各位
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PAGE = path.join(ROOT, 'preview', 'panel.html');
const PORT = 9337;

const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('未找到 Chrome/Edge');
  process.exit(1);
}
if (!fs.existsSync(PAGE)) {
  console.error('先运行 node scripts/preview.mjs');
  process.exit(1);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'geocat-preview-'));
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
    '--window-size=1480,900',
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
  throw new Error('Chrome 未就绪');
}

await waitVersion();
const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
const target = list.find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
let msgId = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) reject(new Error(m.error.message));
    else resolve(m.result);
  }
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
const evalJs = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __error: r.exceptionDetails.exception?.description || r.exceptionDetails.text };
  return r.result.value;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: `file:///${PAGE.replace(/\\/g, '/')}` });
await sleep(1200);

const report = await evalJs(`(() => {
  const root = document.querySelector('#host > div');
  const kids = [...(root ? root.children : [])];
  const rect = (el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), left: Math.round(r.left) }; };
  const describe = (el, i) => ({
    index: i,
    tag: el.tagName.toLowerCase(),
    h: Math.round(el.getBoundingClientRect().height),
    text: (el.textContent || '').trim().slice(0, 40),
    childCount: el.children.length,
  });
  return {
    totalHeight: root ? Math.round(root.getBoundingClientRect().height) : 0,
    sections: kids.map(describe),
    buttons: document.querySelectorAll('#host button').length,
    svgs: document.querySelectorAll('#host svg').length,
    inputs: document.querySelectorAll('#host input').length,
    hasMenu: !!document.querySelector('#host button'),
    themeVar: getComputedStyle(document.getElementById('host')).getPropertyValue('--dsw-alias-brand-primary').trim(),
  };
})()`);

// 深色主题检查
await evalJs(`setTheme('dark')`);
await sleep(200);
const dark = await evalJs(`getComputedStyle(document.getElementById('host')).getPropertyValue('--dsw-alias-bg-base').trim()`);

const shot = await send('Page.captureScreenshot', { format: 'png' });
const shotPath = path.join(ROOT, 'preview', 'panel-light.png');
fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));

console.log(JSON.stringify({ ...report, darkBg: dark, screenshot: shotPath }, null, 2));

ws.close();
chrome.kill();
try {
  fs.rmSync(profile, { recursive: true, force: true });
} catch {
  /* ignore */
}
process.exit(0);