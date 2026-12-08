# 插件面板是唯一的 QGIS 化目标，独立版保持现状

QGIS 风格界面只做在 `plugin/client.js`（DSH 侧栏面板）。`public/` 的独立版保持现有 ArcCatalog 三栏形态，只跟随做配色与密度上的微调。

原因：`plugin/package.json` 的 `files` 不含 `public/`，插件装到别处时 `publicDir` 为 null；且两套前端无法共享代码——`client.js` 没有打包器、没有 ESM import、没有 JSX，只有 `require('react')` 与 `React.createElement`；`public/app.js` 是命令式 `innerHTML` 风格，用自建 `--bg/--panel/--line` 变量，而 `client.js` 全用 DSH 的 `--dsw-alias-*` token。同时改两套等于工作量翻倍，且必然随时间漂移。

**Considered Options**：两套都 QGIS 化（成本翻倍且无共享代码，弃）；把 QGIS 界面写进 `public/` 再让插件嵌入（`files` 缺 public，装到别处 404，弃）。

**Consequences**：`public/` 会与插件面板在布局上分道扬镳，这是刻意的。任何界面改动先问「这是插件面板还是独立版」，不要假设一处改完两边都变。
