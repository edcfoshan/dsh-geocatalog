/**
 * server.mjs — 独立运行入口（浏览器访问）
 * 逻辑全部在 src/handler.mjs，插件模式下复用同一份。
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

import { createApp } from './src/handler.mjs';
import { registerReaders } from './src/sources.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = { port: 8787, data: 'data', open: true, host: '127.0.0.1' };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' || a === '-p') args.port = Number(argv[++i]);
    else if (a === '--data' || a === '-d') args.data = argv[++i];
    else if (a === '--host') args.host = argv[++i];
    else if (a === '--no-open') args.open = false;
    else if (a === '--help' || a === '-h') args.help = true;
  }
  return args;
}

const ARGS = parseArgs(process.argv);
if (ARGS.help) {
  console.log('地理数据目录浏览器\n  node server.mjs [--port 8787] [--data data] [--host 127.0.0.1] [--no-open]');
  process.exit(0);
}

/* ---------------------------- 注册可选读取器 ---------------------------- */

const optional = [
  ['./src/shapefile.mjs', 'shapefile', 'readShapefile'],
  ['./src/gpkg.mjs', 'gpkg', 'readGpkgLayer'],
];

for (const [mod, key, fn] of optional) {
  const abs = path.join(__dirname, mod);
  if (!fs.existsSync(abs)) continue;
  try {
    const m = await import(pathToFileUrl(abs));
    if (key === 'shapefile') registerReaders({ shapefile: m.readShapefile });
    else if (key === 'gpkg') registerReaders({ gpkg: m.readGpkgLayer, listGpkgLayers: m.listGpkgLayers });
  } catch (err) {
    console.warn(`  ! ${mod} 加载失败：${err.message}`);
  }
}

function pathToFileUrl(p) {
  return new URL(`file:///${p.replace(/\\/g, '/').replace(/^\//, '')}`).href;
}

/* ------------------------------ 启动 ------------------------------ */

const DATA_DIR = path.resolve(__dirname, ARGS.data);
const PUBLIC_DIR = path.join(__dirname, 'public');

const app = createApp({ dataDir: DATA_DIR, publicDir: PUBLIC_DIR, basePath: '' });

const server = http.createServer((req, res) => {
  app.handle(req, res).catch((err) => {
    try {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(err && err.stack ? err.stack : err) }));
    } catch {
      /* ignore */
    }
  });
});

function findPort(start) {
  return new Promise((resolve) => {
    const tryPort = (port, attempt = 0) => {
      const probe = http.createServer();
      probe.once('error', () => {
        probe.close();
        if (attempt > 20) return resolve(start);
        tryPort(port + 1, attempt + 1);
      });
      probe.once('listening', () => probe.close(() => resolve(port)));
      probe.listen(port, ARGS.host);
    };
    tryPort(start);
  });
}

const port = await findPort(ARGS.port);
server.listen(port, ARGS.host, () => {
  const link = `http://${ARGS.host}:${port}/`;
  console.log('\n  地理数据目录浏览器 · GéoCatalog');
  console.log(`  数据目录 : ${DATA_DIR}`);
  console.log(`  打开地址 : ${link}\n`);
  if (ARGS.open) openBrowser(link);
});

function openBrowser(target) {
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', target], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* ignore */
  }
}