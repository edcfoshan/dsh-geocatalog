# 地理数据目录 GeoCatalog

在 Harness 里浏览、预览与治理地理数据，不用另开浏览器。

## 功能

左侧面板列表新增 **GeoCatalog** 入口，面板是三栏目录浏览器：

- **左栏** — 数据根目录下的全部数据集，带类型徽标、要素数与质量色点。
- **中栏** — 选中数据集的地图 / 属性表 / 元数据表单 / 治理报告四个页签。
- **顶栏** — 质量评分、一键自动修复、导出。

## 支持的数据源

| 类型 | 识别方式 |
| --- | --- |
| 文件 | `.geojson` `.json` `.geojsonl` `.ndjson` `.csv` `.tsv` |
| Shapefile | `.shp` 与同名 `.dbf`（可选 `.prj` / `.cpg`） |
| GeoPackage | `.gpkg`，每个矢量图层单独成为一个数据集 |
| PostGIS | `_connections.json` 或插件配置里的连接 |

CSV 若含经纬度列（`lon`/`lng`/`longitude`/`经度` 与 `lat`/`latitude`/`纬度`）会自动生成点几何；否则按纯属性表做字段治理。

## 治理

几何、属性、元数据三组共 22 条规则，0–100 分（A–E）。修复结果写入 `_governed/`，源文件不动；报告写入 `_reports/`。

两项能力同时暴露为 Agent 工具：

- `geocatalog_list` — 数据资产清单，含评分与问题数。
- `geocatalog_govern` — 对单个数据集执行 `audit` / `fix` / `report`。

## 配置

| 键 | 含义 |
| --- | --- |
| `dataDir` | 数据根目录；留空用 `$DSH_HOME/geocatalog/data` |
| `basePath` | HTTP 路由前缀，默认 `/geocatalog` |
| `postgis` | `[{ id, label, dsn, ssl }]` 连接列表 |

## 限制

- 不做重投影：按存储坐标显示，非 WGS84 只给告警。
- PostGIS 走简单查询路径，超大图层按配置上限截断。
- 地图是轻量 Canvas 渲染，无栅格底图。