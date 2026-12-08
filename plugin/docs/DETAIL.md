# GeoCatalog

Browse, preview and govern geospatial data without leaving Harness.

## What it does

Adds a **GeoCatalog** entry to the left panel list. The panel is a three-column catalog browser:

- **Left** — every dataset in the data root, with kind badge, feature count and a quality dot.
- **Center** — the selected dataset: an interactive map, a paged attribute table, the metadata form and the governance report.
- **Header** — quality score, one-click repair and export.

## Data sources

| Kind | How it is recognized |
| --- | --- |
| File | `.geojson` `.json` `.geojsonl` `.ndjson` `.csv` `.tsv` |
| Shapefile | `.shp` together with `.dbf` (and optional `.prj` / `.cpg`) |
| GeoPackage | `.gpkg`; every vector layer becomes its own dataset |
| PostGIS | connections listed in `_connections.json` or the plugin config |

CSV files get a point geometry when they contain longitude/latitude columns (`lon`/`lng`/`longitude`/`经度` and `lat`/`latitude`/`纬度`); otherwise they stay an attribute-only table.

## Governance

22 rules across geometry, attribute and metadata, scored 0–100 (A–E). Repair writes a new file under `_governed/`; the source is never modified. Reports are written to `_reports/`.

Both capabilities are also exposed as agent tools:

- `geocatalog_list` — inventory with score and issue counts.
- `geocatalog_govern` — `audit` / `fix` / `report` for one dataset.

## Configuration

| Key | Meaning |
| --- | --- |
| `dataDir` | Data root. Empty uses `$DSH_HOME/geocatalog/data`. |
| `basePath` | HTTP route prefix, default `/geocatalog`. |
| `postgis` | `[{ id, label, dsn, ssl }]` connection list. |

## Limitations

- No reprojection: geometries are shown in their stored coordinates, and a non-WGS84 CRS produces a warning rather than a transform.
- PostGIS reading uses the extended-free simple query path; very large layers are read up to the configured limit.
- The map is a lightweight canvas renderer with no raster basemap.