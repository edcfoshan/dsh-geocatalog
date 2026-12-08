# GéoCatalog · 地理数据目录

[![CI](https://github.com/edcfoshan/dsh-geocatalog/actions/workflows/ci.yml/badge.svg)](https://github.com/edcfoshan/dsh-geocatalog/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

QGIS 风格的地理数据「观看 + 治理」工作台，同时提供两种使用方式：

- **DSH 侧栏插件** —— 装进 DeepSeek Harness，在左侧面板列表点「地理目录」直接打开，不用另开浏览器
- **独立网页服务** —— `node server.mjs`，浏览器访问，ArcCatalog 式三栏

零第三方运行时依赖（只用 `node:` 内置模块 + 本地内置 Leaflet），离线可用。

![GeoCatalog 面板](preview/panel-light.png)

> 术语见 [GLOSSARY.md](GLOSSARY.md)：**数据源** / **图层** / **项目** / **交给 Agent** / **版本** 严格区分。
> 架构决策见 [docs/adr/](docs/adr/)：QGIS 化只做插件面板、逻辑等价而非像素等价、只读语义、项目落盘、esbuild 构建、浏览优先 + Agent 治理、Git 版本化。

**定位**：浏览优先——把数据看清楚、把意图表达清楚；治理动作交给 DeepSeek 的 Agent 执行。数据每次修改可按数据源开关产生 Git 版本。

**环境要求**：Node ≥ 22.5（GeoPackage 用到 `node:sqlite`）。低版本仍可用 GeoJSON / Shapefile / PostGIS。

**开发**：

```bat
npm install          :: 只装 esbuild（构建插件面板用）
npm run build        :: 从 plugin/src-ui/ 构建 plugin/client.js
npm run build:watch  :: 监听重建
npm run sync:plugin  :: 把 src/ 与 public/vendor 同步进插件包
npm test             :: 11 个测试套件
```

---

## 一、DSH 插件面板（QGIS 风格）

按 QGIS 桌面版的五部件组织：

```
┌──────────────────────────── 菜单栏：项目 视图 图层 帮助 ────────────────────────────┐
│ 工具栏：添加图层 · 缩放至图层 · 全图 · 过滤 · 治理                                    │
├──────────────┬──────────────────────────────────────────────────────────────────┤
│ Browser      │                                                                  │
│  主目录      │                        地图画布（Leaflet）                        │
│  C: D: E: F: │                     比例尺 · 缩放控件 · 要素弹窗                   │
│  ├ data      │                                                                  │
│  │  ├ *.shp  ├──────────────────────────────────────────────────────────────────┤
│  │  └ *.gpkg │ 属性表 | 元数据 | 治理                        ▾ 可拖动改变高度      │
│ Layers       │                                                                  │
│  ☑ 图层A     │                                                                  │
│  ☐ 图层B     │                                                                  │
├──────────────┴──────────────────────────────────────────────────────────────────┤
│ 114.30550, 30.59280 │ 比例尺 1:50000 │ EPSG:4326 │ 3 图层 │ 就绪                    │
└─────────────────────────────────────────────────────────────────────────────────┘
```

| 部件 | 实现 |
| --- | --- |
| 菜单栏 | 项目（刷新/移除全部）· 视图（开关三个面板）· 图层（缩放/过滤/自动修复）· 帮助 |
| 工具栏 | 自绘 16 个图标，含添加图层、缩放至图层、全图、过滤、治理 |
| Browser | 磁盘树，固定根为主目录 + 各盘符；双击地理文件添加为图层，右键可「复制到数据目录并添加」 |
| Layers | 可见性复选框、质量色点、子集表达式标记、上移/下移/移除、缩放至图层、过滤 |
| 地图画布 | Leaflet，Z 序遵循「列表越靠上画得越靠上」 |
| 状态栏 | 坐标 · 比例尺（1:N，非 zoom level）· EPSG · 图层数 · 消息 |

面板可折叠、宽度可拖动、底部 dock 高度可拖动。

**首次使用**：点「添加图层」→ 在 Browser 里展开盘符找到你的数据 → 双击添加。

---

## 二、本地导入

两条路径，对应 QGIS 的两种心智：

| 方式 | 行为 | 适用 |
| --- | --- | --- |
| **引用**（默认） | 图层 id 为 `abs:<绝对路径>`，直接读原文件，不复制 | 数据在本地已有位置，几千个 shp 不想复制 |
| **复制** | 连同 Shapefile 附属文件（`.dbf/.shx/.prj/.cpg`）一起复制到 `data/imported/<日期>/` | 想收纳进项目数据目录 |

入口：Browser 里双击 = 引用；右键「复制到数据目录并添加」= 复制。

支持的扩展名：`.geojson` `.json` `.geojsonl` `.ndjson` `.topojson` `.csv` `.tsv` `.shp` `.gpkg` `.kml` `.gpx`。

`.gpkg` 会展开成每个矢量图层一条；`.shp` 的附属文件不会单独成行。

---

## 三、独立网页服务

```bat
start.cmd                       :: 双击启动，默认 8787
node server.mjs --port 8787     :: 或命令行
node server.mjs --data D:\gis --port 8800
```

浏览器打开 <http://127.0.0.1:8787/>。这是 ArcCatalog 三栏形态（目录树 / 内容列表 / 检查器），不是 QGIS 风格——两套前端技术栈不同、无法共享代码，见 ADR。

---

## 四、数据源

| 类型 | 识别方式 | 实现 |
| --- | --- | --- |
| 文件 | `.geojson` `.json` `.geojsonl` `.ndjson` `.csv` `.tsv` | [`src/geo.mjs`](src/geo.mjs) |
| Shapefile | `.shp` + 同名 `.dbf`（可选 `.prj` `.cpg`） | [`src/shapefile.mjs`](src/shapefile.mjs) |
| GeoPackage | `.gpkg`，每个矢量图层独立成图层 | [`src/gpkg.mjs`](src/gpkg.mjs) |
| PostGIS | `_connections.json` 或插件配置 | [`src/postgis.mjs`](src/postgis.mjs) |
| 磁盘浏览 | 任意绝对路径 | [`src/browser.mjs`](src/browser.mjs) |

**Shapefile**：完整支持 shapeType 0/1/3/5/8/11/13/15/18/21/23/25/28，Z/M 尾部按 contentLength 正确跳过；Polygon 用有符号面积判外环/洞并用射线法把洞归入正确外环；DBF 支持 C/N/F/L/D/M/I/B/Y/T，编码链 `cpg → UTF-8 → GBK → GB18030 → latin1`。

**GeoPackage**：`node:sqlite` 只读打开；GPKG 几何头 flags 的 envelope 指示位 0/1/2/3/4 严格跳过；WKB 支持 1–7 全类型递归 + ISO Z/M/ZM + EWKB。

**PostGIS**：零依赖手写 PG v3 协议，含 StartupMessage、Cleartext/MD5/SCRAM-SHA-256 认证、Simple Query、ErrorResponse 解析；用 `ST_AsGeoJSON` 取几何。

### 坐标系

[`src/crs.mjs`](src/crs.mjs) 按 QGIS 的「先识别 CRS、再选变换器」思路实现：

- 识别 `EPSG:4326` / `3857` / `4490` / `326xx` `327xx`（UTM）/ `4547-4554`（CGCS2000 3 度带）/ `4501-4512`（6 度带），支持 WKT1、WKT2、Esri 无引号 `AUTHORITY["EPSG",3857]`、URN 形式
- 变换：Web Mercator 解析式、Transverse Mercator 正反算（Snyder / EPSG GN7-2）
- 读到投影坐标时自动重投影到 WGS84，并在 warnings 里记录
- **守卫**：声明为投影坐标但坐标量级像经纬度（`.prj` 与实际不符）时不做变换，只报警

### 子集表达式

[`src/expression.mjs`](src/expression.mjs) 是 QGIS `QgsExpression` 的常用子集，递归下降解析、不用 `eval`：

```
"pop" > 1000000
"type" = '区' AND "area" < 100
"name" LIKE '武%'
"type" IN ('街道', 'station')
"pop" BETWEEN 40000 AND 50000
"note" IS NULL
NOT (...)  /  AND  /  OR
```

在 Layers 面板选中图层后点「过滤」输入，回车应用。

---

## 五、治理

### 22 条规则

| 组 | 编号 | 规则 | 严重度 | 可自动修复 |
|---|---|---|---|---|
| 几何 | G001 | 缺失或空几何 | 阻断 | — |
| 几何 | G002 | 坐标超出经纬度范围 | 阻断 | — |
| 几何 | G003 | 经纬度疑似颠倒 | 高 | ✔ 交换 x/y |
| 几何 | G004 | 坐标精度过高或全部为整数度 | 低/中 | ✔ 归一 6 位 |
| 几何 | G005 | 面环未闭合或顶点不足 4 个 | 高 | ✔ 闭合环 |
| 几何 | G006 | 零面积 / 零长度退化几何 | 中 | — |
| 几何 | G007 | 相邻重复顶点 | 低 | ✔ 去重 |
| 几何 | G008 | 面要素自相交 | 高 | — |
| 几何 | G009 | 疑似投影坐标未转换 | 阻断 | — |
| 属性 | A001 | 完全重复要素 | 中 | ✔ 去重 |
| 属性 | A002 | 主键重复 | 高 | — |
| 属性 | A003 | 字段命名不规范 | 低 | ✔ 规范化 |
| 属性 | A004 | 字段缺失率过高（>30%） | 中/高 | — |
| 属性 | A005 | 占位符代替空值 | 中 | ✔ 转 null |
| 属性 | A006 | 字段类型不一致 | 高 | ✔ 数值化清洗 |
| 属性 | A007 | 首尾空格与不可见字符 | 低 | ✔ trim |
| 属性 | A008 | 数值异常值（>5σ / 非负字段出现负值） | 中 | — |
| 属性 | A009 | 日期格式不统一 | 中 | — |
| 属性 | A010 | 枚举值写法不一致 | 中 | ✔ 归一 |
| 元数据 | M001 | 缺少坐标系声明 | 低 | ✔ 补 WGS84 |
| 元数据 | M002 | 缺少图层元数据 | 低 | — |
| 元数据 | M003 | 要素无属性 | 中 | — |

编号字段（`id`/`code`/`编号`/`编码` 等）不参与数值化与离群判定，避免破坏前导零与语义。

### 评分

```
score = round(100 × exp(−Σpenalty / 60))      A≥90  B≥78  C≥62  D≥45  E<45
```

严重度权重：阻断 12 / 高 6 / 中 3 / 低 1，乘命中率阻尼。单条阻断但只命中 1/5000 不会判死刑，半数要素坐标越界会迅速掉分。

### 产物

- 修复永远在副本上执行，源文件不动 → `data/_governed/<name>.fixed.<时间戳>.geojson`
- 报告 → `data/_reports/<name>.governance.md`
- 导出 GeoJSON / CSV / NDJSON 同样落在 `_governed` 并自动下载

---

## 六、HTTP API

`id` 形如 `data/yangtze_cities.geojson`、`data/urban_facilities.gpkg::facilities`、`data/roads.shp`、`abs:C:/data/roads.shp`、`pg:local::public.parcels`。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查，返回数据目录、规则数、支持的数据源 |
| GET | `/api/catalog` | 数据根目录下的图层摘要 |
| GET | `/api/browse?path=` | **磁盘浏览**（QGIS Browser）。空路径返回固定根 |
| GET | `/api/file/layers?path=` | **把一个磁盘文件展开为可添加的图层**（`.gpkg` 返回多图层） |
| POST | `/api/import` | `{path, mode:'reference'|'copy'}` 引用或复制导入 |
| GET | `/api/dataset/{id}?geom=1&where=<expr>` | 单图层完整分析 + 几何 + 表达式筛选 |
| GET | `/api/geojson/{id}` | 原始要素集合 |
| POST | `/api/fix/{id}` | `{"mode":"auto"}` 或 `{"fixes":["A005","G004"]}` |
| POST | `/api/batch` | `{"action":"audit\|fix\|meta","ids":[...]}` |
| GET/PUT | `/api/meta/{id}` | 读写 `.meta.json` |
| POST | `/api/export/{id}` | `{"format":"geojson\|csv\|ndjson\|report"}` |
| POST | `/api/upload` | `{"name","content"}`（仅文本） |
| POST | `/api/postgis/config` | 保存连接 `{"connections":[{id,dsn,ssl}]}` |
| POST | `/api/postgis/layers` | `{"connectionId"}` 列出空间表 |
| GET | `/api/rules` | 规则清单 |
| GET | `/api/text?rel={id}` | 读取文本文件 |

插件模式下所有路径加 `/geocatalog` 前缀，例如 `http://127.0.0.1:61249/geocatalog/api/catalog`。Leaflet 静态资源在 `/geocatalog/vendor/leaflet/`。

---

## 七、测试

```bat
npm test            :: 全部 8 个测试套件
npm run selftest    :: 规则引擎跑示例数据
npm run uicheck     :: 无头 Chrome 验证独立版页面
npm run preview     :: 生成插件面板静态预览（浅色/深色）
npm run sync:plugin :: 把 src/ 同步进 plugin/src/
```

| 套件 | 覆盖 |
| --- | --- |
| `test-crs.mjs` | 33 项：CRS 解析、Web Mercator/UTM/CGCS2000 往返、reprojectFC |
| `test-expression.mjs` | 23 项：表达式求值、字段缺失、非法输入拒绝、类型宽松比较 |
| `test-sources.mjs` | 14 项：目录扫描、多类型读取、id 解析 |
| `test-shapefile.mjs` | 94 项：PointZ/PolygonZ/多部件、环组装、GBK、prj 各形态、错误处理 |
| `test-gpkg.mjs` | 89 项：GPKG 头/envelope/WKB 全类型/EWKB、图层发现、只读性 |
| `test-postgis.mjs` | 32 项：假服务端验证握手、SCRAM、Simple Query、图层读取 |
| `test-client.mjs` | 26 项：插件注册、QGIS 五部件渲染、卸载清理 |
| `test-browser-api.mjs` | 29 项：磁盘浏览、文件展开、引用/复制导入、绝对路径读取 |

PostGIS 真实数据库未验证（本机无 PostgreSQL），全部结论来自协议级假服务端联调。DSH GUI 有 launch token 认证，无头浏览器无法进入，插件面板的渲染验证靠 `test-client.mjs`（Node 模拟 ModuleLoader + React）+ `preview.mjs`（静态快照）+ `cordis_inspect_query`（槽位真实挂载）三者交叉确认。

---

## 八、目录结构

```
dsh-geocatalog/
├─ GLOSSARY.md             术语表（数据源 / 图层 / 项目 …）
├─ docs/adr/               架构决策记录
├─ server.mjs              独立服务入口
├─ start.cmd               一键启动
├─ src/
│  ├─ handler.mjs          请求处理器（三种入口共用）
│  ├─ sources.mjs          数据源抽象 + CRS 收尾
│  ├─ browser.mjs          磁盘浏览（QGIS Browser 语义）
│  ├─ crs.mjs              坐标系识别与变换
│  ├─ expression.mjs       QGIS 风格子集表达式
│  ├─ rules.mjs            22 条规则 + 评分 + 11 个修复器
│  ├─ geo.mjs              格式解析、字段画像
│  ├─ catalog.mjs          目录树 + .meta.json
│  ├─ exporters.mjs        CSV / NDJSON / 报告
│  ├─ shapefile.mjs        Shapefile + DBF
│  ├─ gpkg.mjs             GeoPackage
│  └─ postgis.mjs          PostgreSQL 协议客户端
├─ public/                 独立版前端（ArcCatalog 三栏，Leaflet）
├─ plugin/                 DSH 插件包（自包含）
│  ├─ index.js             Host 半侧（HTTP 路由 + Agent 工具）
│  ├─ client.js            Client 半侧（QGIS 风格面板）
│  ├─ config.mjs           Standard Schema
│  ├─ cordis.patch.yml
│  ├─ locale/  docs/  icon.svg
│  ├─ vendor/leaflet/      随插件打包
│  └─ src/                 由 npm run sync:plugin 生成
├─ preview/                面板静态预览（panel.html + 截图）
├─ data/                   数据目录
└─ scripts/                示例数据生成 + 测试 + 预览
```

---

## 九、限制

- **不做任意投影**：只支持上文列出的投影族，其它按未知处理、给 warning 不强行变换；导出恒为 WGS84
- **不持久化项目**：图层列表与顺序在面板关闭后消失（见 GLOSSARY 的「项目」定义）
- **不做 dock 拖动重排**：面板可折叠、可调宽、可调高，但不能像 QGIS 桌面那样把面板拖到任意位置
- **图标自绘**：QGIS 默认图标主题是 CC BY-SA 3.0（署名 + 相同方式共享），为避免许可传染，全部图标为自绘
- **状态栏无放大倍率**：QGIS 的 Magnification 是桌面 DPI 语义，Web 端省略
- Shapefile 不读 `.shx`、不保留 Z/M 值、不支持 Multipatch
- GeoPackage 不支持 CircularString 等曲线类型；只读打开，WAL 未合并时会失败
- PostGIS 用 Simple Query（参数内联转义），不支持 COPY / LISTEN、无连接池
- 磁盘浏览只在本机回环/同源请求下可用；`/api/upload` 仍只接受文本 JSON
