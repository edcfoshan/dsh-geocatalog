/** Host API 客户端 */

export const BASE = '/geocatalog';

export async function jfetch(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('响应不是 JSON：' + text.slice(0, 120));
  }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const api = {
  health: () => jfetch(`${BASE}/api/health`),

  /** 磁盘浏览 */
  browse: (dirPath) => jfetch(`${BASE}/api/browse?path=${encodeURIComponent(dirPath || '')}`),

  /** 把一个文件展开为可添加的图层 */
  fileLayers: (filePath) => jfetch(`${BASE}/api/file/layers?path=${encodeURIComponent(filePath)}`),

  /** 引用 / 复制导入 */
  importFile: (filePath, mode = 'reference') => jfetch(`${BASE}/api/import`, { method: 'POST', body: { path: filePath, mode } }),

  /** 图层详情（含几何与分析） */
  dataset: (id, { geom = true, limit = 50000, where = '' } = {}) => {
    const qs = new URLSearchParams({ geom: geom ? '1' : '0', limit: String(limit) });
    if (where && where.trim()) qs.set('where', where.trim());
    return jfetch(`${BASE}/api/dataset/${encodeURIComponent(id)}?${qs}`);
  },

  /** 元数据 */
  meta: (id) => jfetch(`${BASE}/api/meta/${encodeURIComponent(id)}`),
  saveMeta: (id, meta) => jfetch(`${BASE}/api/meta/${encodeURIComponent(id)}`, { method: 'PUT', body: { meta } }),

  /** 治理 */
  fix: (id, fixes) => jfetch(`${BASE}/api/fix/${encodeURIComponent(id)}`, { method: 'POST', body: { fixes } }),
  exportAs: (id, format) => jfetch(`${BASE}/api/export/${encodeURIComponent(id)}`, { method: 'POST', body: { format } }),

  /** 项目文件 */
  listProjects: () => jfetch(`${BASE}/api/project/list`),
  loadProject: (name) => jfetch(`${BASE}/api/project/load?name=${encodeURIComponent(name)}`),
  saveProject: (name, project) => jfetch(`${BASE}/api/project/save`, { method: 'POST', body: { name, project } }),
  deleteProject: (name) => jfetch(`${BASE}/api/project/delete`, { method: 'POST', body: { name } }),

  /** 版本化 */
  versioningStatus: (ids) => jfetch(`${BASE}/api/versioning/status`, { method: 'POST', body: { ids } }),
  setVersioned: (id, versioned) => jfetch(`${BASE}/api/versioning/toggle`, { method: 'POST', body: { id, versioned } }),
  versionLog: (id) => jfetch(`${BASE}/api/versioning/log?id=${encodeURIComponent(id)}`),
  restoreVersion: (id, hash) => jfetch(`${BASE}/api/versioning/restore`, { method: 'POST', body: { id, hash } }),
  commitNow: (ids, message) => jfetch(`${BASE}/api/versioning/commit`, { method: 'POST', body: { ids, message } }),

  /** 交给 Agent */
  handoff: (payload) => jfetch(`${BASE}/api/handoff`, { method: 'POST', body: payload }),
};