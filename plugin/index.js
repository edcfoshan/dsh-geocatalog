/**
 * index.js — GeoCatalog 的 DSH Host 半侧
 *
 * 职责：
 *   1. 在 webServer 上挂载 /geocatalog 前缀的 HTTP 路由（同一份 handler 逻辑）
 *   2. 提供 package-private 的 host.call 通道给 Client 半侧（免 CORS 直接取数据）
 *   3. 注册两个 Agent 工具：geocatalog_list / geocatalog_govern
 */

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Config } from './config.mjs';

export { Config };

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* 允许两种布局：插件目录内自带 src/（发布包），或从仓库根目录引用 src/（开发检出） */
function resolveCore() {
  const candidates = [
    path.join(__dirname, 'src', 'handler.mjs'),
    path.join(__dirname, '..', 'src', 'handler.mjs'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return path.dirname(c);
  throw new Error('未找到 handler.mjs');
}

/* 同上：插件目录自带 vendor/，或回退到仓库根的 public/vendor */
function resolveVendor() {
  const candidates = [path.join(__dirname, 'vendor'), path.join(__dirname, '..', 'public', 'vendor')];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

const CORE_DIR = resolveCore();

let core = null;
async function loadCore() {
  if (core) return core;
  const handler = await import(pathToUrl(path.join(CORE_DIR, 'handler.mjs')));
  const sources = await import(pathToUrl(path.join(CORE_DIR, 'sources.mjs')));
  // 注册可选读取器
  const readers = {};
  const shp = path.join(CORE_DIR, 'shapefile.mjs');
  const gpkg = path.join(CORE_DIR, 'gpkg.mjs');
  if (fs.existsSync(shp)) {
    try {
      const m = await import(pathToUrl(shp));
      readers.shapefile = m.readShapefile;
    } catch (err) {
      console.warn(`[geocatalog] shapefile 读取器不可用: ${err.message}`);
    }
  }
  if (fs.existsSync(gpkg)) {
    try {
      const m = await import(pathToUrl(gpkg));
      readers.gpkg = m.readGpkgLayer;
      readers.listGpkgLayers = m.listGpkgLayers;
    } catch (err) {
      console.warn(`[geocatalog] gpkg 读取器不可用: ${err.message}`);
    }
  }
  if (Object.keys(readers).length) sources.registerReaders(readers);
  core = { createApp: handler.createApp, RULES: handler.RULES, sources };
  return core;
}

function pathToUrl(p) {
  const norm = p.replace(/\\/g, '/');
  return new URL(`file:///${norm.replace(/^\//, '')}`).href;
}

/* ------------------------------ 默认数据目录 ------------------------------ */

function defaultDataDir(config) {
  if (config && config.dataDir) return path.resolve(config.dataDir);
  const home = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh');
  return path.join(home, 'geocatalog', 'data');
}

/* ------------------------------ 插件主体 ------------------------------ */

export const name = 'dsh-geocatalog';
export const inject = ['webServer'];

export function apply(ctx, config = {}) {
  const dataDir = defaultDataDir(config);
  const basePath = (config.basePath || '/geocatalog').replace(/\/$/, '');
  const reproject = config.reproject !== false;
  const publicDir = fs.existsSync(path.join(__dirname, 'public'))
    ? path.join(__dirname, 'public')
    : fs.existsSync(path.join(__dirname, '..', 'public'))
      ? path.join(__dirname, '..', 'public')
      : null;

  let app = null;
  let ready = null;

  const ensureApp = async () => {
    if (app) return app;
    if (!ready) {
      ready = (async () => {
        const { createApp } = await loadCore();
        app = createApp({
          dataDir,
          publicDir,
          basePath,
          reproject,
          connections: Array.isArray(config.postgis) ? config.postgis : [],
          onHandoff: handoffToAgent,
        });
        return app;
      })();
    }
    return ready;
  };

  /* ---- 把图层上下文交给当前会话的 Agent ---- */

  /** 取一个可用的活跃 Agent：优先 agents.list() 的最后一个 */
  function pickAgent() {
    try {
      const svc = ctx.get('agents');
      if (svc && typeof svc.list === 'function') {
        const list = svc.list();
        if (list && list.length) return list[list.length - 1];
      }
    } catch {
      /* 忽略 */
    }
    return null;
  }

  function buildHandoffText({ layers, intent }) {
    const lines = layers.map((l, i) => {
      const bits = [`${i + 1}. **${l.name}**`, `数据源 \`${l.sourceId}\``];
      if (l.layerName) bits.push(`图层 \`${l.layerName}\``);
      if (l.filter) bits.push(`子集表达式 \`${l.filter}\``);
      if (l.score != null) bits.push(`当前评分 ${l.score}`);
      if (l.featureCount != null) bits.push(`${l.featureCount} 要素`);
      return bits.join(' · ');
    });
    return [
      '【来自 GeoCatalog 面板】',
      '请对下列图层执行数据治理（先用 geocatalog_list 确认，再逐个 geocatalog_govern 执行 audit 或 fix）：',
      '',
      ...lines,
      '',
      intent === 'report' ? '完成后把治理报告路径告诉我。' : '完成后汇报每个图层的评分变化与剩余问题。',
    ].join('\n');
  }

  async function handoffToAgent({ layers, intent }) {
    const agent = pickAgent();
    if (!agent) throw new Error('当前没有活跃会话');
    const text = buildHandoffText({ layers, intent });

    if (typeof agent.inject === 'function') {
      agent.inject({ role: 'user', content: [{ type: 'text', text }] });
      if (typeof agent.followup === 'function') {
        try {
          agent.followup();
        } catch {
          /* 已排队即可 */
        }
      }
      return { message: `已把 ${layers.length} 个图层交给 DeepSeek`, text };
    }
    throw new Error('当前 Agent 不支持注入上下文');
  }

  /* ---- 1. HTTP 路由 ---- */

  // 插件自带的静态资源（Leaflet 等）：/geocatalog/vendor/*
  const VENDOR_DIR = resolveVendor();
  if (VENDOR_DIR) {
    ctx.effect(() =>
      ctx.webServer.register({
        kind: 'prefix',
        path: `${basePath}/vendor`,
        handler: async (req, res) => {
          if (!sameOriginOk(req)) {
            res.writeHead(403);
            res.end('forbidden');
            return;
          }
          try {
            const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
            let rel = decodeURIComponent(urlObj.pathname);
            if (rel.startsWith(`${basePath}/vendor`)) rel = rel.slice(`${basePath}/vendor`.length);
            const abs = path.join(VENDOR_DIR, path.normalize(rel).replace(/^([/\\])+/, ''));
            if (!abs.startsWith(VENDOR_DIR) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
              res.writeHead(404);
              res.end('not found');
              return;
            }
            const ext = path.extname(abs).toLowerCase();
            const mime =
              { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' }[ext] ||
              'application/octet-stream';
            const buf = fs.readFileSync(abs);
            res.writeHead(200, { 'content-type': mime, 'content-length': buf.length, 'cache-control': 'public, max-age=86400' });
            res.end(buf);
          } catch (err) {
            res.writeHead(500);
            res.end(String((err && err.message) || err));
          }
        },
      }),
    );
  } else {
    console.warn('[geocatalog] 未找到 Leaflet 静态资源目录，插件内地图将不可用。请运行 npm run sync:plugin');
  }

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'prefix',
      path: basePath,
      handler: async (req, res) => {
        // 只接受同源/回环请求，避免被第三方页面读取本机数据
        if (!sameOriginOk(req)) {
          res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'cross-origin request rejected' }));
          return;
        }
        try {
          const instance = await ensureApp();
          await instance.handle(req, res);
        } catch (err) {
          try {
            res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: String(err && err.message ? err.message : err) }));
          } catch {
            /* ignore */
          }
        }
      },
    }),
  );

  /* ---- 2. package-private RPC 给 Client 半侧 ---- */

  const rpc = {
    async ping() {
      const instance = await ensureApp();
      return { ok: true, dataDir: instance.dataDir, basePath, version: '2.0.0' };
    },
    async catalog() {
      const instance = await ensureApp();
      return callInternal(instance, 'GET', '/api/catalog');
    },
    async dataset(id, opts = {}) {
      const instance = await ensureApp();
      const qs = new URLSearchParams({ geom: opts.geom ? '1' : '0', limit: String(opts.limit || 20000) });
      return callInternal(instance, 'GET', `/api/dataset/${encodeURIComponent(id)}?${qs}`);
    },
    async fix(id, fixes) {
      const instance = await ensureApp();
      return callInternal(instance, 'POST', `/api/fix/${encodeURIComponent(id)}`, { fixes });
    },
    async meta(id, patch) {
      const instance = await ensureApp();
      if (patch === undefined) return callInternal(instance, 'GET', `/api/meta/${encodeURIComponent(id)}`);
      return callInternal(instance, 'PUT', `/api/meta/${encodeURIComponent(id)}`, { meta: patch });
    },
    async exportAs(id, format) {
      const instance = await ensureApp();
      return callInternal(instance, 'POST', `/api/export/${encodeURIComponent(id)}`, { format });
    },
    async batch(action, ids, extra = {}) {
      const instance = await ensureApp();
      return callInternal(instance, 'POST', '/api/batch', { action, ids, ...extra });
    },
    async text(rel) {
      const instance = await ensureApp();
      return callInternal(instance, 'GET', `/api/text?rel=${encodeURIComponent(rel)}`);
    },
    async upload(name, content) {
      const instance = await ensureApp();
      return callInternal(instance, 'POST', '/api/upload', { name, content });
    },
    async reload() {
      const instance = await ensureApp();
      return callInternal(instance, 'POST', '/api/reload', {});
    },
    async postgisLayers(connectionId) {
      const instance = await ensureApp();
      return callInternal(instance, 'POST', '/api/postgis/layers', { connectionId });
    },
    async postgisConfig(connections) {
      const instance = await ensureApp();
      return callInternal(instance, 'POST', '/api/postgis/config', { connections });
    },
    async browse(dirPath) {
      const instance = await ensureApp();
      return callInternal(instance, 'GET', `/api/browse?path=${encodeURIComponent(dirPath || '')}`);
    },
    async fileLayers(filePath) {
      const instance = await ensureApp();
      return callInternal(instance, 'GET', `/api/file/layers?path=${encodeURIComponent(filePath)}`);
    },
    async importFile(filePath, mode) {
      const instance = await ensureApp();
      return callInternal(instance, 'POST', '/api/import', { path: filePath, mode });
    },
  };

  if (typeof ctx.provide === 'function') {
    try {
      ctx.provide('geocatalog', rpc);
    } catch {
      /* 已存在则忽略 */
    }
  }

  /* ---- 3. Agent 工具 ---- */

  ctx.inject(['tools'], (scoped) => {
    scoped.effect(() =>
      scoped.tools.register({
        name: 'geocatalog_list',
        description:
          '列出地理数据目录中的数据源（文件 / Shapefile / GeoPackage / PostGIS 图层），返回要素数、字段数、坐标系、质量评分与问题数。用于在治理前先摸清有哪些数据。',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: '可选：按名称/标签过滤' },
            sortBy: { type: 'string', enum: ['name', 'score', 'features'], description: '排序字段，默认 name' },
          },
          additionalProperties: false,
        },
        output: {
          schema: { type: 'object' },
          render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
        },
        async execute(args = {}) {
          const instance = await ensureApp();
          const cat = await callInternal(instance, 'GET', '/api/catalog');
          let list = (cat.datasets || []).filter((d) => !d.error);
          if (args.query) {
            const q = String(args.query).toLowerCase();
            list = list.filter((d) =>
              [d.id, d.meta?.title, d.meta?.owner, ...(Array.isArray(d.meta?.tags) ? d.meta.tags : [])]
                .filter(Boolean)
                .join(' ')
                .toLowerCase()
                .includes(q),
            );
          }
          if (args.sortBy === 'score') list.sort((a, b) => a.score - b.score);
          else if (args.sortBy === 'features') list.sort((a, b) => b.featureCount - a.featureCount);
          else list.sort((a, b) => String(a.id).localeCompare(String(b.id)));
          return {
            dataDir: cat.dataDir,
            total: list.length,
            datasets: list.map((d) => ({
              id: d.id,
              kind: d.kind,
              title: d.meta?.title || d.name,
              features: d.featureCount,
              fields: d.fieldCount,
              crs: d.crs,
              score: d.score,
              grade: d.grade,
              blockers: d.blockerCount,
              issues: d.issueCount,
            })),
          };
        },
      }),
    );

    scoped.effect(() =>
      scoped.tools.register({
        name: 'geocatalog_govern',
        description:
          '对一个地理数据集执行治理：检查 22 条质量规则，或自动修复可修项（坐标精度、闭合环、占位符、重复要素、字段类型等），结果写入 _governed 目录并返回评分变化。',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: '数据集 id，来自 geocatalog_list' },
            action: {
              type: 'string',
              enum: ['audit', 'fix', 'report'],
              description: 'audit 只检查；fix 自动修复；report 生成治理报告 Markdown',
            },
          },
          required: ['id', 'action'],
          additionalProperties: false,
        },
        output: {
          schema: { type: 'object' },
          render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
        },
        async execute(args) {
          const instance = await ensureApp();
          const id = String(args.id);
          if (args.action === 'fix') {
            const res = await callInternal(instance, 'POST', `/api/fix/${encodeURIComponent(id)}`, { mode: 'auto' });
            return {
              id,
              action: 'fix',
              changed: res.changed,
              outputFile: res.outputFile,
              scoreBefore: res.scoreBefore?.score ?? null,
              scoreAfter: res.scoreAfter?.score ?? null,
              steps: (res.log || []).map((l) => l.note),
              remaining: (res.issues || []).map((i) => ({ rule: i.id, name: i.name, count: i.count, severity: i.severity })),
            };
          }
          if (args.action === 'report') {
            const res = await callInternal(instance, 'POST', `/api/export/${encodeURIComponent(id)}`, { format: 'report' });
            return { id, action: 'report', outputFile: res.outFile, bytes: res.bytes };
          }
          const res = await callInternal(instance, 'GET', `/api/dataset/${encodeURIComponent(id)}`);
          return {
            id,
            action: 'audit',
            score: res.score,
            features: res.dataset?.featureCount,
            fields: res.dataset?.fieldCount,
            issues: (res.issues || []).map((i) => ({
              rule: i.id,
              name: i.name,
              severity: i.severity,
              count: i.count,
              fixable: i.fixable,
              hint: i.hint || undefined,
            })),
          };
        },
      }),
    );
  });

  ctx.effect(() => () => {
    if (app && typeof app.dispose === 'function') app.dispose();
  });
}

/* ------------------------------ 内部调用 ------------------------------ */

/** 用一对假的 req/res 走一遍 handler，拿到 JSON 结果 */
function callInternal(instance, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const req = {
      method,
      url: urlPath,
      headers: { host: '127.0.0.1' },
      socket: { remoteAddress: '127.0.0.1' },
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) chunks.push(Buffer.from(JSON.stringify(body), 'utf8'));
        for (const c of chunks) yield c;
      },
    };
    const res = {
      statusCode: 200,
      headers: {},
      writeHead(code, headers) {
        this.statusCode = code;
        Object.assign(this.headers, headers || {});
        return this;
      },
      end(payload) {
        try {
          const text = typeof payload === 'string' ? payload : Buffer.isBuffer(payload) ? payload.toString('utf8') : '';
          if (this.statusCode >= 400) reject(new Error(text || `HTTP ${this.statusCode}`));
          else resolve(text ? JSON.parse(text) : {});
        } catch (err) {
          reject(err);
        }
      },
      write() {},
    };
    Promise.resolve(instance.handle(req, res)).catch(reject);
  });
}

/** 只放行回环地址与同源请求 */
function sameOriginOk(req) {
  const remote = req.socket && req.socket.remoteAddress ? String(req.socket.remoteAddress) : '';
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1' || remote === '';
  const host = typeof req.headers.host === 'string' ? req.headers.host : '';
  const hostLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  if (!loopback && !hostLocal) {
    const origin = req.headers.origin;
    if (typeof origin !== 'string' || origin === '') return false;
    try {
      if (new URL(origin).host !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}