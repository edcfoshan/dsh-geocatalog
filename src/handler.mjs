/**
 * handler.mjs — GeoCatalog 的请求处理器（可嵌入）
 *
 * 同一份逻辑被三种入口复用：
 *   · 独立服务 server.mjs           —— basePath ''
 *   · DSH Host 插件 webServer 路由   —— basePath '/geocatalog'
 *   · 测试
 *
 * 数据源：file / shp / gpkg / postgis，统一经 sources.mjs 读成 FeatureCollection。
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { runAudit, applyFixes, FIXERS, RULES } from './rules.mjs';
import { toCSV, toNDJSON, toMarkdownReport } from './exporters.mjs';
import { readMeta, writeMeta, metaCompleteness, META_SCHEMA } from './catalog.mjs';
import { scanLocal, readSource, parseId, safeResolve, connectionsOf } from './sources.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
};

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > 64 * 1024 * 1024) throw new Error('请求体过大');
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { _raw: raw };
  }
}

function sanitizeName(s) {
  return (
    String(s)
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 120) || 'dataset'
  );
}

function stripHeavy(issues) {
  return issues.map((i) => ({ ...i, samples: (i.samples || []).slice(0, 25) }));
}

function idBaseOf(dataDir) {
  return path.dirname(dataDir);
}

/**
 * @param {object} options
 * @param {string} options.dataDir        数据根目录（其父目录是 id 的基准）
 * @param {string} [options.publicDir]    静态资源目录
 * @param {string} [options.basePath]     路由前缀，如 '/geocatalog'
 * @param {Array}  [options.connections]  PostGIS 连接描述 [{id,dsn,ssl}]
 */
export function createApp(options) {
  const dataDir = path.resolve(options.dataDir);
  const publicDir = options.publicDir ? path.resolve(options.publicDir) : null;
  const basePath = (options.basePath || '').replace(/\/$/, '');
  const connections = () => connectionsOf(dataDir, options.connections || []);
  const idBase = idBaseOf(dataDir);

  const cache = new Map(); // id -> entry
  let pgPool = new Map();

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, '_governed'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, '_reports'), { recursive: true });

  /* ---------------------------- PostGIS ---------------------------- */

  async function pgSession(connectionId) {
    if (pgPool.has(connectionId)) return pgPool.get(connectionId);
    const conn = connections().find((c) => c.id === connectionId);
    if (!conn) throw new Error(`未找到连接 ${connectionId}`);
    const mod = await import('./postgis.mjs');
    const conf = String(conn.dsn).includes('://') ? mod.parseConnString(conn.dsn) : { ...conn, ...(conn.config || {}) };
    const session = await mod.connect({ ssl: conn.ssl, ...conf });
    pgPool.set(connectionId, session);
    return session;
  }

  async function readPostgis(parsed) {
    const mod = await import('./postgis.mjs');
    const session = await pgSession(parsed.connectionId);
    const layers = await mod.listPostgisLayers(session);
    const hit = layers.find((l) => l.schema === parsed.schema && l.name === parsed.name);
    if (!hit) throw new Error(`未找到空间表 ${parsed.schema}.${parsed.name}`);
    const res = await mod.readPostgisLayer(session, hit, { limit: 50000 });
    const fc = { type: 'FeatureCollection', features: res.features || [], _truncated: res.truncated };
    if (res.crs) fc.crs = res.crs;
    return { fc, kind: 'postgis', warnings: res.warnings || [] };
  }

  /* ---------------------------- 装载 ---------------------------- */

  async function entryOf(id) {
    const cached = cache.get(id);
    if (cached) return cached;
    const parsed = parseId(id);
    const res = parsed.kind === 'postgis' ? await readPostgis(parsed) : await readSource(idBase, id, { connections: connections(), reproject: options.reproject !== false });
    return finishEntry(id, res);
  }

  function finishEntry(id, res) {
    const cached = cache.get(id);
    if (cached) return cached;
    const { fc, kind, warnings, encoding, layer } = res;
    fc.features = (fc.features || []).filter(Boolean).map((f) => {
      if (!f || typeof f !== 'object') return { type: 'Feature', properties: {}, geometry: null };
      if (f.type !== 'Feature') {
        return f.type && f.coordinates
          ? { type: 'Feature', properties: {}, geometry: f }
          : { type: 'Feature', properties: {}, geometry: null };
      }
      if (!f.properties) f.properties = {};
      return f;
    });
    const parsed = parseId(id);
    const metaFileBase = parsed.absolute
      ? path.join(dataDir, '_meta', sanitizeName(`${parsed.path}`.replace(/[:\\/]/g, '_')))
      : parsed.path
        ? safeResolve(idBase, parsed.path)
        : path.join(dataDir, '_meta', sanitizeName(id.replace(/[:]/g, '_')));
    const meta = readMeta(metaFileBase).meta;
    const entry = {
      id,
      kind,
      layer,
      warnings: warnings || [],
      encoding,
      sourceCrs: res.sourceCrs || null,
      reprojected: res.reprojected === true,
      fc,
      metaFileBase,
      meta: { ...meta, file: id, ext: path.extname(parsed.path || '').toLowerCase() },
    };
    cache.set(id, entry);
    return entry;
  }

  async function auditOf(id) {
    const e = await entryOf(id);
    if (e.audit) return e.audit;
    e.audit = runAudit(e.fc, e.meta, {});
    return e.audit;
  }

  function statOf(id) {
    const parsed = parseId(id);
    if (!parsed.path) return { size: 0, mtime: 0 };
    try {
      const abs = parsed.absolute ? path.resolve(parsed.path) : safeResolve(idBase, parsed.path);
      const st = fs.statSync(abs);
      return { size: st.size, mtime: st.mtimeMs };
    } catch {
      return { size: 0, mtime: 0 };
    }
  }

  async function summarize(id) {
    const e = await entryOf(id);
    const a = await auditOf(id);
    const st = statOf(id);
    const parsed = parseId(id);
    const baseName = path.basename(parsed.path || id);
    return {
      id,
      name: e.meta.title || (parsed.kind === 'gpkg' ? `${baseName} / ${parsed.layer}` : parsed.kind === 'postgis' ? `${parsed.schema}.${parsed.name}` : baseName),
      kind: e.kind,
      layer: parsed.layer || (parsed.kind === 'postgis' ? `${parsed.schema}.${parsed.name}` : null),
      ext: e.meta.ext,
      size: st.size,
      mtime: st.mtime,
      meta: e.meta,
      featureCount: e.fc.features.length,
      geometryTypes: a.dataset.geometryTypes,
      fieldCount: a.dataset.fieldCount,
      score: a.score.score,
      grade: a.score.grade,
      blockerCount: a.issues.filter((i) => i.severity === 'blocker').length,
      highCount: a.issues.filter((i) => i.severity === 'high').length,
      issueCount: a.issues.length,
      crs: e.meta.crs || (e.fc.crs && e.fc.crs.properties && e.fc.crs.properties.name) || 'WGS84(默认)',
      completeness: metaCompleteness(e.meta),
      warnings: e.warnings,
    };
  }

  /* ---------------------------- 修复 / 导出 ---------------------------- */

  async function fixOne(id) {
    const e = await entryOf(id);
    const before = await auditOf(id);
    const fixes = [...new Set(before.issues.filter((i) => i.fixable).map((i) => i.id))];
    if (!fixes.length) {
      return { id, ok: true, changed: 0, log: [], scoreBefore: before.score, scoreAfter: before.score };
    }
    const { fc, log } = applyFixes(e.fc, fixes);
    const after = runAudit(fc, e.meta, {});
    const changed = log.reduce((a, b) => a + (b.changed || 0), 0);
    let outFile = null;
    if (changed > 0) {
      const outDir = path.join(dataDir, '_governed');
      fs.mkdirSync(outDir, { recursive: true });
      const base = sanitizeName(path.basename(parseId(id).path || id, path.extname(parseId(id).path || '')));
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
      const outPath = path.join(outDir, `${base}.fixed.${stamp}.geojson`);
      fs.writeFileSync(
        outPath,
        JSON.stringify({ ...fc, __governance: { source: id, fixes, log, generatedAt: new Date().toISOString() } }, null, 0),
        'utf8',
      );
      outFile = path.relative(idBase, outPath).replace(/\\/g, '/');
    }
    return { id, ok: true, changed, log, outputFile: outFile, scoreBefore: before.score, scoreAfter: after.score, issues: stripHeavy(after.issues) };
  }

  async function exportOne(id, format) {
    const e = await entryOf(id);
    const a = await auditOf(id);
    const base = sanitizeName(path.basename(parseId(id).path || id, path.extname(parseId(id).path || '')));
    const outDir = path.join(dataDir, format === 'report' ? '_reports' : '_governed');
    fs.mkdirSync(outDir, { recursive: true });
    let outFile;
    let content;
    if (format === 'csv') {
      outFile = path.join(outDir, `${base}.csv`);
      content = toCSV(e.fc);
    } else if (format === 'ndjson') {
      outFile = path.join(outDir, `${base}.ndjson`);
      content = toNDJSON(e.fc);
    } else if (format === 'report') {
      outFile = path.join(outDir, `${base}.governance.md`);
      content = toMarkdownReport(e.fc, e.meta, a, RULES);
    } else {
      outFile = path.join(outDir, `${base}.export.geojson`);
      content = JSON.stringify({ type: 'FeatureCollection', features: e.fc.features }, null, 1);
    }
    fs.writeFileSync(outFile, content, 'utf8');
    const rel = path.relative(idBase, outFile).replace(/\\/g, '/');
    return { ok: true, format, outFile: rel, bytes: Buffer.byteLength(content), downloadUrl: `${basePath}/api/download?rel=${encodeURIComponent(rel)}` };
  }

  /* ------------------------------ 路由 ------------------------------ */

  async function handle(req, res) {
    const host = req.headers.host || '127.0.0.1';
    const url = new URL(req.url || '/', `http://${host}`);
    let p = decodeURIComponent(url.pathname);
    if (basePath) {
      if (p === basePath) p = '/';
      else if (p.startsWith(`${basePath}/`)) p = p.slice(basePath.length);
      else return sendJSON(res, 404, { error: 'not found', basePath });
    }
    const q = url.searchParams;

    if (p === '/api/health') {
      return sendJSON(res, 200, {
        ok: true,
        dataDir,
        basePath,
        rules: RULES.length,
        version: '2.0.0',
        sources: ['file', 'shp', 'gpkg', 'postgis'],
      });
    }

    if (p === '/api/rules') {
      return sendJSON(res, 200, RULES.map((r) => ({ id: r.id, name: r.name, category: r.category, severity: r.severity, desc: r.desc, fixable: r.fixable, fixLabel: r.fixLabel || null })));
    }

    if (p === '/api/schema') {
      return sendJSON(res, 200, { meta: META_SCHEMA, classification: ['公开', '内部', '敏感', '机密'] });
    }

    if (p === '/api/catalog') {
      const scanned = scanLocal(dataDir);
      const local = scanned.filter((d) => !d.error);
      const broken = scanned.filter((d) => d.error);
      const datasets = [];
      for (const d of local) {
        try {
          datasets.push(await summarize(d.id));
        } catch (err) {
          datasets.push({ id: d.id, name: d.name, kind: d.kind, error: String((err && err.message) || err) });
        }
      }
      return sendJSON(res, 200, {
        dataDir,
        datasets,
        broken,
        connections: connections().map((c) => ({ id: c.id, label: c.label || c.id })),
        rules: RULES.length,
        generatedAt: new Date().toISOString(),
      });
    }

    if (p === '/api/sources') {
      return sendJSON(res, 200, {
        connections: connections().map((c) => ({ id: c.id, label: c.label || c.id, configured: true })),
        file: fs.existsSync(path.join(dataDir, '_connections.json')),
      });
    }

    /* ---- 项目文件 ---- */
    if (p === '/api/project/list') {
      const dir = path.join(dataDir, '..', 'projects');
      const items = [];
      try {
        for (const name of fs.readdirSync(dir)) {
          if (!name.endsWith('.geocat.json')) continue;
          const full = path.join(dir, name);
          const st = fs.statSync(full);
          items.push({ name: name.replace(/\.geocat\.json$/, ''), file: name, size: st.size, mtime: st.mtimeMs });
        }
      } catch {
        /* 目录不存在 */
      }
      items.sort((a, b) => b.mtime - a.mtime);
      return sendJSON(res, 200, { dir, projects: items });
    }

    if (p === '/api/project/load') {
      const name = String(q.get('name') || '');
      const file = path.join(dataDir, '..', 'projects', `${sanitizeName(name)}.geocat.json`);
      if (!fs.existsSync(file)) return sendJSON(res, 404, { error: `项目不存在：${name}` });
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        return sendJSON(res, 200, { ok: true, name, project: raw, warnings: [] });
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p === '/api/project/save' && req.method === 'POST') {
      const body = await readBody(req);
      const name = sanitizeName(body.name || '未命名项目');
      try {
        const dir = path.join(dataDir, '..', 'projects');
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `${name}.geocat.json`);
        fs.writeFileSync(file, JSON.stringify(body.project, null, 2), 'utf8');
        return sendJSON(res, 200, { ok: true, name, file: `${name}.geocat.json` });
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p === '/api/project/delete' && req.method === 'POST') {
      const body = await readBody(req);
      const name = sanitizeName(body.name || '');
      try {
        const file = path.join(dataDir, '..', 'projects', `${name}.geocat.json`);
        if (fs.existsSync(file)) fs.rmSync(file);
        return sendJSON(res, 200, { ok: true });
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    /* ---- 版本化 ---- */
    if (p === '/api/versioning/status' && req.method === 'POST') {
      const body = await readBody(req);
      const ids = Array.isArray(body.ids) ? body.ids : [];
      try {
        const v = await import('./versioning.mjs');
        const git = await v.detectGit();
        const state = v.readState(dataDir);
        const status = {};
        for (const id of ids) {
          const entry = state.sources[id] || {};
          status[id] = {
            versioned: entry.versioned === true,
            canVersion: v.canVersion(dataDir, id, state.settings.maxCommitBytes),
            dirty: entry.versioned ? await v.isDirty(dataDir, v.sourceRelPath(dataDir, id) || '') : false,
          };
        }
        return sendJSON(res, 200, { git, maxCommitBytes: state.settings.maxCommitBytes, status });
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p === '/api/versioning/toggle' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const v = await import('./versioning.mjs');
        const check = v.canVersion(dataDir, body.id);
        if (body.versioned && !check.ok) return sendJSON(res, 400, { error: check.reason });
        if (body.versioned) await v.ensureRepo(dataDir);
        const entry = v.setVersioned(dataDir, body.id, body.versioned === true, { size: check.size });
        return sendJSON(res, 200, { ok: true, entry });
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p === '/api/versioning/log') {
      const id = String(q.get('id') || '');
      try {
        const v = await import('./versioning.mjs');
        const rel = v.sourceRelPath(dataDir, id);
        if (!rel) return sendJSON(res, 400, { error: '该数据源不参与版本化' });
        return sendJSON(res, 200, await v.log(dataDir, rel));
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p === '/api/versioning/restore' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const v = await import('./versioning.mjs');
        const rel = v.sourceRelPath(dataDir, body.id);
        if (!rel) return sendJSON(res, 400, { error: '该数据源不参与版本化' });
        const res2 = await v.restore(dataDir, rel, body.hash);
        if (res2.ok) cache.clear();
        return sendJSON(res, 200, res2);
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p === '/api/versioning/commit' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const v = await import('./versioning.mjs');
        const res2 = await v.commitSources(dataDir, body.ids || [], body.message || 'data: 变更');
        return sendJSON(res, 200, res2);
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    /* ---- 交给 Agent ----
     Host 侧收到请求后，通过 handoff 钩子把上下文交给 Agent。
     未注册钩子时返回"待接入"状态，不报错。 */
    if (p === '/api/handoff' && req.method === 'POST') {
      const body = await readBody(req);
      const layers = Array.isArray(body.layers) ? body.layers : [];
      if (!layers.length) return sendJSON(res, 400, { error: '没有要交接的图层' });
      if (typeof options.onHandoff !== 'function') {
        return sendJSON(res, 200, {
          ok: false,
          pending: true,
          message: `已准备 ${layers.length} 个图层的上下文（Agent 通道未接入）`,
          payload: { layers, intent: body.intent || 'govern' },
        });
      }
      try {
        const result = await options.onHandoff({ layers, intent: body.intent || 'govern' });
        return sendJSON(res, 200, { ok: true, message: result && result.message ? result.message : '已交给 DeepSeek', result });
      } catch (err) {
        // Agent 不可用时不报 500，退回 pending，让界面提示可复制
        return sendJSON(res, 200, {
          ok: false,
          pending: true,
          message: `已准备 ${layers.length} 个图层的上下文：${String((err && err.message) || err)}`,
          payload: { layers, intent: body.intent || 'govern' },
        });
      }
    }

    /* ---- QGIS Browser：磁盘浏览 ---- */
    if (p === '/api/browse') {
      const target = q.get('path') || '';
      try {
        const mod = await import('./browser.mjs');
        return sendJSON(res, 200, mod.browseDir(target));
      } catch (err) {
        return sendJSON(res, 400, { error: String((err && err.message) || err), path: target });
      }
    }

    /* ---- 把一个磁盘路径展开成可添加的图层 ---- */
    if (p === '/api/file/layers') {
      const target = q.get('path') || '';
      try {
        if (!target) return sendJSON(res, 400, { error: '缺少 path' });
        const abs = path.resolve(target);
        const ext = path.extname(abs).toLowerCase();
        const parsed = { kind: ext === '.gpkg' ? 'gpkg' : ext === '.shp' ? 'shp' : 'file', path: abs, absolute: true };
        const id = `abs:${abs.replace(/\\/g, '/')}`;
        if (parsed.kind === 'gpkg') {
          const g = await import('./gpkg.mjs');
          const layers = g.listGpkgLayers(abs);
          return sendJSON(res, 200, {
            path: abs,
            layers: layers.map((l) => ({
              id: `${id}::${l.name}`,
              name: `${path.basename(abs)} / ${l.identifier || l.name}`,
              layer: l.name,
              geometryType: l.geometryType,
              featureCount: l.featureCount,
              srid: l.srsId,
            })),
          });
        }
        return sendJSON(res, 200, {
          path: abs,
          layers: [{ id, name: path.basename(abs), geometryType: null, featureCount: null }],
        });
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    /* ---- 引用或复制导入 ---- */
    if (p === '/api/import' && req.method === 'POST') {
      const body = await readBody(req);
      const src = String(body.path || '');
      const mode = body.mode === 'copy' ? 'copy' : 'reference';
      try {
        if (!src) return sendJSON(res, 400, { error: '缺少 path' });
        const abs = path.resolve(src);
        if (!fs.existsSync(abs)) return sendJSON(res, 404, { error: `文件不存在：${abs}` });
        if (mode === 'reference') {
          return sendJSON(res, 200, { ok: true, mode, path: abs, id: `abs:${abs.replace(/\\/g, '/')}` });
        }
        // copy：连同 shapefile 附属文件一起复制进 dataDir/imported/<日期>/
        const stamp = new Date().toISOString().slice(0, 10);
        const destDir = path.join(dataDir, 'imported', stamp);
        fs.mkdirSync(destDir, { recursive: true });
        const ext = path.extname(abs).toLowerCase();
        const base = path.basename(abs, ext);
        const copied = [];
        const siblings = ext === '.shp' ? ['.shp', '.dbf', '.shx', '.prj', '.cpg'] : [ext];
        for (const suffix of siblings) {
          const candidate = path.join(path.dirname(abs), `${base}${suffix}`);
          if (!fs.existsSync(candidate)) continue;
          const target = path.join(destDir, `${base}${suffix}`);
          fs.copyFileSync(candidate, target);
          copied.push(path.basename(target));
        }
        if (!copied.length) return sendJSON(res, 500, { error: '没有可复制的文件' });
        cache.clear();
        const dest = path.join(destDir, `${base}${ext}`);
        return sendJSON(res, 200, {
          ok: true,
          mode,
          path: dest,
          id: path.relative(idBase, dest).replace(/\\/g, '/'),
          copied,
        });
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p === '/api/postgis/layers' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const mod = await import('./postgis.mjs');
        const session = await pgSession(body.connectionId);
        const layers = await mod.listPostgisLayers(session);
        return sendJSON(res, 200, {
          ok: true,
          layers: layers.map((l) => ({ ...l, id: `pg:${body.connectionId}::${l.schema}.${l.name}` })),
        });
      } catch (err) {
        return sendJSON(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    }

    if (p === '/api/postgis/config' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const file = path.join(dataDir, '_connections.json');
        const list = Array.isArray(body.connections) ? body.connections : [];
        fs.writeFileSync(file, JSON.stringify({ connections: list }, null, 2), 'utf8');
        for (const s of pgPool.values()) {
          try {
            await s.close();
          } catch {
            /* ignore */
          }
        }
        pgPool = new Map();
        cache.clear();
        return sendJSON(res, 200, { ok: true, count: list.length });
      } catch (err) {
        return sendJSON(res, 500, { ok: false, error: String((err && err.message) || err) });
      }
    }

    if (p.startsWith('/api/dataset/')) {
      const id = p.slice('/api/dataset/'.length).replace(/\/$/, '');
      try {
        const e = await entryOf(id);
        const a = await auditOf(id);
        const wantGeom = q.get('geom') === '1';
        const limit = Math.min(Number(q.get('limit') || 20000), 200000);
        const where = q.get('where') || '';
        const body = {
          id,
          kind: e.kind,
          warnings: e.warnings,
          sourceCrs: e.sourceCrs ? { id: e.sourceCrs.id, name: e.sourceCrs.name, kind: e.sourceCrs.kind } : null,
          reprojected: e.reprojected,
          meta: e.meta,
          metaInfo: { exists: readMeta(e.metaFileBase).exists, completeness: metaCompleteness(e.meta), schema: META_SCHEMA },
          dataset: a.dataset,
          score: a.score,
          issues: stripHeavy(a.issues),
          rules: RULES.map((r) => ({ id: r.id, name: r.name, category: r.category, severity: r.severity, fixable: r.fixable, fixLabel: r.fixLabel || null })),
          elapsedMs: a.elapsedMs,
          generatedAt: a.generatedAt,
          fixers: Object.entries(FIXERS).map(([k, v]) => ({ id: k, label: v.label })),
        };
        if (wantGeom) {
          let features = e.fc.features;
          let filterInfo = null;
          if (where.trim()) {
            const { filterFeatures } = await import('./expression.mjs');
            const res = filterFeatures(features, where, a.dataset.fields);
            features = res.features;
            filterInfo = { expression: res.expression, matched: res.matched, total: res.total, missing: res.missing };
          }
          body.filter = filterInfo;
          body.geojson = {
            type: 'FeatureCollection',
            features: features.slice(0, limit),
            truncated: features.length > limit,
            total: features.length,
          };
        }
        return sendJSON(res, 200, body);
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p.startsWith('/api/geojson/')) {
      const id = p.slice('/api/geojson/'.length).replace(/\/$/, '');
      try {
        const e = await entryOf(id);
        return sendJSON(res, 200, { type: 'FeatureCollection', features: e.fc.features, total: e.fc.features.length });
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p.startsWith('/api/meta/')) {
      const id = p.slice('/api/meta/'.length).replace(/\/$/, '');
      try {
        const e = await entryOf(id);
        if (req.method === 'GET') {
          const { meta, exists } = readMeta(e.metaFileBase);
          return sendJSON(res, 200, { id, meta, exists, schema: META_SCHEMA, completeness: metaCompleteness(meta) });
        }
        if (req.method === 'PUT' || req.method === 'POST') {
          const body = await readBody(req);
          fs.mkdirSync(path.dirname(e.metaFileBase), { recursive: true });
          const next = writeMeta(e.metaFileBase, body.meta || body);
          cache.delete(id);
          return sendJSON(res, 200, { ok: true, meta: next, completeness: metaCompleteness(next) });
        }
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
      return sendJSON(res, 405, { error: '方法不支持' });
    }

    if (p.startsWith('/api/fix/') && req.method === 'POST') {
      const id = p.slice('/api/fix/'.length).replace(/\/$/, '');
      try {
        const res2 = await fixOne(id);
        cache.delete(id);
        return sendJSON(res, 200, res2);
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p === '/api/batch' && req.method === 'POST') {
      const body = await readBody(req);
      const ids = Array.isArray(body.ids) ? body.ids : [];
      const action = body.action || 'audit';
      const results = [];
      for (const id of ids) {
        try {
          if (action === 'audit') {
            const s = await summarize(id);
            results.push({ id, ok: true, score: s.score, grade: s.grade, issueCount: s.issueCount });
          } else if (action === 'fix') {
            results.push(await fixOne(id));
          } else if (action === 'meta') {
            const e = await entryOf(id);
            fs.mkdirSync(path.dirname(e.metaFileBase), { recursive: true });
            const next = writeMeta(e.metaFileBase, body.meta || {});
            cache.delete(id);
            results.push({ id, ok: true, completeness: metaCompleteness(next) });
          }
        } catch (err) {
          results.push({ id, ok: false, error: String((err && err.message) || err) });
        }
      }
      return sendJSON(res, 200, { ok: true, action, results });
    }

    if (p.startsWith('/api/export/') && req.method === 'POST') {
      const id = p.slice('/api/export/'.length).replace(/\/$/, '');
      const body = await readBody(req);
      try {
        return sendJSON(res, 200, await exportOne(id, body.format || 'geojson'));
      } catch (err) {
        return sendJSON(res, 500, { error: String((err && err.message) || err) });
      }
    }

    if (p === '/api/download') {
      const rel = String(q.get('rel') || '');
      let abs;
      try {
        abs = safeResolve(idBase, rel);
      } catch {
        return sendJSON(res, 403, { error: '越界路径' });
      }
      if (!fs.existsSync(abs)) return sendJSON(res, 404, { error: '文件不存在' });
      const ext = path.extname(abs).toLowerCase();
      const buf = fs.readFileSync(abs);
      res.writeHead(200, {
        'content-type': MIME[ext] || 'application/octet-stream',
        'content-disposition': `attachment; filename="${path.basename(abs)}"`,
        'content-length': buf.length,
      });
      return res.end(buf);
    }

    if (p === '/api/text') {
      const rel = String(q.get('rel') || '');
      let abs;
      try {
        abs = safeResolve(idBase, rel);
      } catch {
        return sendJSON(res, 403, { error: '越界路径' });
      }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return sendJSON(res, 404, { error: '文件不存在' });
      const ext = path.extname(abs).toLowerCase();
      if (!['.md', '.csv', '.json', '.geojson', '.txt', '.ndjson'].includes(ext)) return sendJSON(res, 400, { error: '不支持的预览类型' });
      if (fs.statSync(abs).size > 5 * 1024 * 1024) return sendJSON(res, 400, { error: '文件过大' });
      return sendJSON(res, 200, { rel, content: fs.readFileSync(abs, 'utf8') });
    }

    if (p === '/api/upload' && req.method === 'POST') {
      const body = await readBody(req);
      const name = sanitizeName(body.name || `upload_${Date.now()}.geojson`);
      const content = String(body.content || '');
      if (!content) return sendJSON(res, 400, { error: '缺少 content' });
      const target = path.join(dataDir, name);
      fs.writeFileSync(target, content, 'utf8');
      cache.clear();
      return sendJSON(res, 200, { ok: true, id: path.relative(idBase, target).replace(/\\/g, '/'), name });
    }

    if (p === '/api/reload' && req.method === 'POST') {
      cache.clear();
      return sendJSON(res, 200, { ok: true });
    }

    if (publicDir) {
      const rel = p === '/' ? '/index.html' : p;
      const abs = path.join(publicDir, path.normalize(rel).replace(/^([/\\])+/, ''));
      if (!abs.startsWith(publicDir) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        return sendJSON(res, 404, { error: 'not found', path: p });
      }
      const buf = await fsp.readFile(abs);
      const ext = path.extname(abs).toLowerCase();
      res.writeHead(200, {
        'content-type': MIME[ext] || 'application/octet-stream',
        'cache-control': ext === '.html' ? 'no-store' : 'no-cache',
        'content-length': buf.length,
      });
      return res.end(buf);
    }

    return sendJSON(res, 404, { error: 'not found', path: p });
  }

  return {
    handle,
    dataDir,
    basePath,
    invalidate: () => cache.clear(),
    dispose: async () => {
      for (const s of pgPool.values()) {
        try {
          await s.close();
        } catch {
          /* ignore */
        }
      }
      pgPool = new Map();
    },
  };
}