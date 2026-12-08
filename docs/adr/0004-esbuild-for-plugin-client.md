# 引入 esbuild 构建插件面板，产物仍是单个 ModuleLoader bundle

`plugin/client.js` 目前是单文件、无 JSX、无打包器，只能手写 `React.createElement`。要做到与 QGIS 逻辑等价的 Browser + Layers，代码量会从 1400 行涨到 4000–6000 行，单文件手写在可维护性上会崩。因此引入 esbuild：源码用 JSX + 多文件模块，构建产物**仍然是单个 `window.__ModuleLoader__.load({...})` bundle**，DSH 的加载方式与插件安装流程零改动。

**Considered Options**：继续单文件 `createElement`（代码量下不可维护）；拆成多个 `__ModuleLoader__` 文件（依赖 DSH loader 支持多模块，未验证，风险高于收益）。

**Consequences**：仓库多一个构建步骤，`npm run build` 成为发布前提，CI 要加一步构建后再跑 `test-client.mjs`（该测试读的是构建产物）。`plugin/client.js` 从"手写源码"变成"构建产物"，不再直接编辑——这条要写进文件头注释，否则下一个人会改错文件。开发时可加 `--watch`。