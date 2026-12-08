/**
 * versioning.mjs — 数据版本化（Host 侧）
 *
 * 一个数据目录 = 一个 Git 仓库。每个数据源有独立的版本化开关，
 * 默认关闭。提交粒度是「一次操作」，不是「一次写」。
 *
 * 见 docs/adr/0006-data-versioning-with-git.md
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** 超过这个大小的数据源默认不版本化 */
export const DEFAULT_MAX_COMMIT_BYTES = 10 * 1024 * 1024;

const STATE_FILE = '_versioning.json';
const GITIGNORE_MARK = '# geocatalog: 版本化开关关闭的数据源';

/* ------------------------------ Git 探测 ------------------------------ */

let gitCache = null;

/** 检测 git 是否可用；结果缓存 */
export async function detectGit() {
  if (gitCache) return gitCache;
  try {
    const { stdout } = await exec('git', ['--version'], { timeout: 5000 });
    const m = /git version (\S+)/.exec(String(stdout));
    gitCache = { available: true, version: m ? m[1] : 'unknown' };
  } catch {
    gitCache = { available: false, version: null, reason: '未找到 git 可执行文件' };
  }
  return gitCache;
}

/* ------------------------------ 状态文件 ------------------------------ */

function statePath(dataDir) {
  return path.join(dataDir, STATE_FILE);
}

/** 读版本化状态 */
export function readState(dataDir) {
  const file = statePath(dataDir);
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    raw = {};
  }
  return {
    settings: {
      maxCommitBytes: DEFAULT_MAX_COMMIT_BYTES,
      ...(raw.settings || {}),
    },
    sources: raw.sources || {},
  };
}

/** 写版本化状态 */
export function writeState(dataDir, state) {
  fs.writeFileSync(statePath(dataDir), JSON.stringify(state, null, 2), 'utf8');
  return state;
}

/** 某个数据源是否版本化 */
export function isVersioned(dataDir, sourceId) {
  const state = readState(dataDir);
  return state.sources[sourceId] ? state.sources[sourceId].versioned === true : false;
}

/**
 * 设置某个数据源的版本化开关。
 * 关闭时不删除历史，只是后续写操作不再提交。
 */
export function setVersioned(dataDir, sourceId, versioned, meta = {}) {
  const state = readState(dataDir);
  const prev = state.sources[sourceId] || {};
  state.sources[sourceId] = {
    ...prev,
    versioned: versioned === true,
    updatedAt: new Date().toISOString(),
    ...meta,
  };
  writeState(dataDir, state);
  return state.sources[sourceId];
}

/* ------------------------------ 仓库操作 ------------------------------ */

function git(dataDir, args, opts = {}) {
  return exec('git', args, { cwd: dataDir, timeout: opts.timeout || 30000, maxBuffer: 8 * 1024 * 1024 });
}

/** 数据目录是否是 git 仓库 */
export async function isRepo(dataDir) {
  try {
    const { stdout } = await git(dataDir, ['rev-parse', '--is-inside-work-tree']);
    return String(stdout).trim() === 'true';
  } catch {
    return false;
  }
}

/** 初始化仓库（幂等） */
export async function ensureRepo(dataDir) {
  if (await isRepo(dataDir)) return { created: false };
  await git(dataDir, ['init', '-b', 'main']);
  // 让 git 不因缺失 user 配置而失败
  await git(dataDir, ['config', 'user.name', 'GeoCatalog']);
  await git(dataDir, ['config', 'user.email', 'geocatalog@localhost']);
  // 忽略状态文件本身与治理临时目录
  const ignoreFile = path.join(dataDir, '.gitignore');
  const lines = [`${STATE_FILE}`, '_governed/', '_reports/', 'imported/'];
  if (!fs.existsSync(ignoreFile)) fs.writeFileSync(ignoreFile, `${lines.join('\n')}\n`, 'utf8');
  await git(dataDir, ['add', '.gitignore']);
  await git(dataDir, ['commit', '-m', 'chore: 初始化数据仓库', '--allow-empty']);
  return { created: true };
}

/**
 * 提交一次变更。
 * @param {string} dataDir
 * @param {string[]} relPaths 相对 dataDir 的路径
 * @param {string} message
 */
export async function commit(dataDir, relPaths, message) {
  const gitInfo = await detectGit();
  if (!gitInfo.available) return { ok: false, reason: 'git 不可用' };
  await ensureRepo(dataDir);

  const paths = (relPaths || []).filter(Boolean);
  if (!paths.length) return { ok: false, reason: '没有要提交的路径' };

  // 逐路径 add（含删除）
  for (const rel of paths) {
    try {
      await git(dataDir, ['add', '-A', '--', rel]);
    } catch (err) {
      // 单文件失败不阻断整体
    }
  }
  // 检查是否真的有变更
  try {
    const { stdout } = await git(dataDir, ['status', '--porcelain', '--', ...paths]);
    if (!String(stdout).trim()) return { ok: true, committed: false, reason: '无变更' };
  } catch {
    /* 忽略 */
  }

  const safeMessage = String(message || 'data: 更新').replace(/[\r\n]+/g, ' ').slice(0, 200);
  try {
    const { stdout } = await git(dataDir, ['commit', '-m', safeMessage, '--', ...paths]);
    const hash = await headHash(dataDir);
    return { ok: true, committed: true, hash, output: String(stdout).trim() };
  } catch (err) {
    return { ok: false, reason: String(err.message || err).slice(0, 500) };
  }
}

async function headHash(dataDir) {
  try {
    const { stdout } = await git(dataDir, ['rev-parse', '--short', 'HEAD']);
    return String(stdout).trim();
  } catch {
    return null;
  }
}

/**
 * 读某个数据源的历史。
 * @param {string} relPath 相对 dataDir 的路径
 */
export async function log(dataDir, relPath, limit = 50) {
  const gitInfo = await detectGit();
  if (!gitInfo.available) return { ok: false, reason: 'git 不可用', entries: [] };
  if (!(await isRepo(dataDir))) return { ok: true, entries: [] };
  try {
    const { stdout } = await git(
      dataDir,
      ['log', `--max-count=${limit}`, '--pretty=format:%h%x1f%H%x1f%an%x1f%aI%x1f%s', '--', relPath],
    );
    const entries = String(stdout)
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [short, full, author, date, subject] = line.split('\x1f');
        return { short, full, author, date, subject };
      });
    return { ok: true, entries };
  } catch (err) {
    return { ok: false, reason: String(err.message || err).slice(0, 300), entries: [] };
  }
}

/** 某个数据源当前是否与 HEAD 一致（用于界面显示"未提交"） */
export async function isDirty(dataDir, relPath) {
  if (!(await isRepo(dataDir))) return false;
  try {
    const { stdout } = await git(dataDir, ['status', '--porcelain', '--', relPath]);
    return Boolean(String(stdout).trim());
  } catch {
    return false;
  }
}

/** 回滚到某个提交 */
export async function restore(dataDir, relPath, hash) {
  const gitInfo = await detectGit();
  if (!gitInfo.available) return { ok: false, reason: 'git 不可用' };
  if (!hash) return { ok: false, reason: '缺少提交哈希' };
  try {
    await git(dataDir, ['checkout', hash, '--', relPath]);
    return { ok: true, hash };
  } catch (err) {
    return { ok: false, reason: String(err.message || err).slice(0, 300) };
  }
}

/* ------------------------------ 便捷封装 ------------------------------ */

/** 数据源 id → 相对 dataDir 的路径（绝对路径的源不参与版本化） */
export function sourceRelPath(dataDir, sourceId) {
  const id = String(sourceId || '');
  if (id.startsWith('abs:') || id.startsWith('pg:')) return null;
  const base = path.basename(dataDir);
  const prefix = `${base}/`;
  const rel = id.startsWith(prefix) ? id.slice(prefix.length) : id;
  // 去掉 gpkg 的 ::layer 后缀
  const clean = rel.split('::')[0];
  return clean || null;
}

/** 文件大小 */
export function fileSize(dataDir, relPath) {
  try {
    return fs.statSync(path.join(dataDir, relPath)).size;
  } catch {
    return 0;
  }
}

/**
 * 判断某个数据源能否版本化。
 * 返回 { ok, reason }
 */
export function canVersion(dataDir, sourceId, maxBytes) {
  const rel = sourceRelPath(dataDir, sourceId);
  if (!rel) {
    return { ok: false, reason: sourceId.startsWith('pg:') ? '数据库连接不参与版本化' : '外部路径不参与版本化' };
  }
  const size = fileSize(dataDir, rel);
  const limit = maxBytes || readState(dataDir).settings.maxCommitBytes || DEFAULT_MAX_COMMIT_BYTES;
  if (size > limit) {
    const fmt = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.round(n / 1024)}KB`);
    return { ok: false, reason: `文件 ${fmt(size)} 超过阈值 ${fmt(limit)}`, size };
  }
  return { ok: true, size };
}

/**
 * 按一次操作提交所有相关的版本化数据源。
 * @param {string} dataDir
 * @param {string[]} sourceIds
 * @param {string} message
 */
export async function commitSources(dataDir, sourceIds, message) {
  const state = readState(dataDir);
  const paths = [];
  const skipped = [];
  for (const id of sourceIds || []) {
    const rel = sourceRelPath(dataDir, id);
    if (!rel) {
      skipped.push({ id, reason: '非本地文件' });
      continue;
    }
    const entry = state.sources[id];
    if (!entry || entry.versioned !== true) {
      skipped.push({ id, reason: '未开启版本化' });
      continue;
    }
    paths.push(rel);
  }
  if (!paths.length) return { ok: true, committed: false, reason: '没有需要提交的数据源', skipped };
  const res = await commit(dataDir, paths, message);
  return { ...res, skipped, paths };
}