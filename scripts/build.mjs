/**
 * build.mjs — 构建插件面板
 *
 * 源码：plugin/src-ui/（JSX + ESM，多文件）
 * 产物：plugin/client.js（单个 __ModuleLoader__ bundle）
 *
 * 产物形态与手写时代一致，DSH 的加载方式不变。
 * 见 docs/adr/0004-esbuild-for-plugin-client.md
 *
 * 用法：
 *   node scripts/build.mjs           一次性构建
 *   node scripts/build.mjs --watch   监听重建
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ENTRY = path.join(ROOT, 'plugin', 'src-ui', 'index.jsx');
const OUT = path.join(ROOT, 'plugin', 'client.js');

const watch = process.argv.includes('--watch');

let esbuild;
try {
  esbuild = await import('esbuild');
} catch {
  console.error('未找到 esbuild。请运行： pnpm add -D esbuild --registry=https://registry.npmmirror.com');
  process.exit(1);
}

/* ------------------------------ 包装为 ModuleLoader ------------------------------ */

const BANNER = `// 由 scripts/build.mjs 从 plugin/src-ui/ 生成。请勿直接编辑此文件。
// 源码在 plugin/src-ui/，改完运行 npm run build。
`;

/** esbuild 插件：把 IIFE 产物包进 window.__ModuleLoader__.load(...) */
const moduleLoaderWrapper = {
  name: 'dsh-module-loader',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length) return;
      const file = result.outputFiles && result.outputFiles[0];
      if (!file) return;
      const code = file.text;
      // cjs 产物引用 module / exports，需要在 factory 内提供这两个绑定。
      const wrapped = `${BANNER}window.__ModuleLoader__.load({
  id: 'dsh-geocatalog',
  factory(require) {
    const module = { exports: {} };
    const exports = module.exports;
${indent(code, 4)}
    return module.exports;
  },
});
`;
      fs.writeFileSync(OUT, wrapped, 'utf8');
      const kb = (Buffer.byteLength(wrapped) / 1024).toFixed(1);
      console.log(`  ✓ plugin/client.js  ${kb} KB`);
    });
  },
};

function indent(text, spaces) {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line.trim() ? pad + line : line))
    .join('\n');
}

/* ------------------------------ 构建配置 ------------------------------ */

const options = {
  entryPoints: [ENTRY],
  bundle: true,
  // cjs 格式会稳定产出 module.exports，比 iife 更可控：
  // iife 在无 globalName 时可能把导出丢掉。
  format: 'cjs',
  platform: 'browser',
  target: ['es2020'],
  jsx: 'transform',
  jsxFactory: 'h',
  jsxFragment: 'Fragment',
  // React 由 DSH 的模块表提供，不打进产物
  external: ['react'],
  write: false,
  logLevel: 'info',
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  plugins: [moduleLoaderWrapper],
  define: {
    'process.env.NODE_ENV': '"production"',
  },
};

if (!fs.existsSync(ENTRY)) {
  console.error(`入口不存在：${ENTRY}`);
  process.exit(1);
}

console.log(`构建 ${path.relative(ROOT, ENTRY)} → ${path.relative(ROOT, OUT)}`);

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('监听中…（Ctrl+C 退出）');
} else {
  await esbuild.build(options);
}