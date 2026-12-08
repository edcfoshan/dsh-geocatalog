/**
 * config.mjs — 插件配置（Standard Schema v1）
 * cordis 的 resolveConfig 读取 runtime.Config['~standard'].validate(raw)。
 */

const DEFAULTS = {
  dataDir: '',
  basePath: '/geocatalog',
  postgis: [],
  limit: 50000,
  reproject: true,
};

export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-geocatalog',
    validate(value) {
      const src = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      const out = { ...DEFAULTS };

      if (typeof src.dataDir === 'string') out.dataDir = src.dataDir;
      else if (src.dataDir !== undefined && src.dataDir !== null) out.dataDir = String(src.dataDir);

      if (typeof src.basePath === 'string' && src.basePath.trim()) {
        out.basePath = src.basePath.trim().startsWith('/') ? src.basePath.trim() : `/${src.basePath.trim()}`;
      }

      if (Array.isArray(src.postgis)) {
        out.postgis = src.postgis
          .filter((c) => c && typeof c === 'object' && c.id && c.dsn)
          .map((c) => ({
            id: String(c.id),
            label: c.label ? String(c.label) : String(c.id),
            dsn: String(c.dsn),
            ssl: c.ssl === true,
          }));
      }

      const limit = Number(src.limit);
      if (Number.isFinite(limit) && limit > 0) out.limit = Math.min(Math.trunc(limit), 500000);

      if (typeof src.reproject === 'boolean') out.reproject = src.reproject;

      return { value: out };
    },
  },
};