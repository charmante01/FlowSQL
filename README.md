# FlowSQL 2.0

[Open the live demo](https://flowsql.netlify.app/) · [Usage & Architecture](docs/USAGE.md) · [Verification Record](VERIFICATION.md)

**Build a SQL pipeline visually, catch join fan-outs and chasm traps in real time, trace column lineage, and export production SQL, dbt, or Polars code — 100% in your browser.**

FlowSQL 2.0 is a zero-backend SQL pipeline IDE, data debugger, and chart studio powered by **DuckDB-WASM (`1.32.0`, `eh` + `mvp`)** and **Apache ECharts 6**. Connect sources and transformations on an interactive DAG canvas, diagnose cardinality bugs (`1:1`, `N:1`, `1:N`, `M:N`), inspect `SUMMARIZE` column profiles, compare Before/After diffs, trace 4-class column lineage, and export idiomatic DuckDB SQL, dbt Core 1.10+/v2 models, DuckDB+Polars Python, Markdown audit reports, or shareable compressed URLs.

![FlowSQL 2.0 dark mode showing the E-Commerce Revenue Bug Hunt with +28% join fan-out, 1:N cardinality badge, inflated aggregate alert, inline column histograms, and minimap](docs/media/flowsql-v2-hero.png)

*Live browser capture of FlowSQL 2.0 running DuckDB-WASM locally (zero external network calls).*

## Try it in 30 seconds

- **Live DuckDB-WASM build:** Open [flowsql.netlify.app](https://flowsql.netlify.app/) (or run `npm run dev` locally).
- **Zero-install standalone preview:** Download [portable/FlowSQL-Preview.html](portable/FlowSQL-Preview.html) and open it directly in Chrome, Edge, Firefox, or Safari.
- In the default **E-Commerce Revenue Bug Hunt**, inspect **Left Join** (`1:N`, `+28% fan-out` expanding 1,000 orders to 1,280 rows and inflating revenue from `$100,000` to `$128,000`).
- Click **Deduplicate** (in-place deterministic dedup) or **Pre-Aggregate** (splices a real right-branch Aggregate node to preserve additive fields), then open the **Diff** tab to inspect exact row and revenue deltas.

![FlowSQL 2.0 after clicking Deduplicate: revenue drops from $128,000 to $100,000 and the Diff tab shows before/after row and metric deltas](docs/media/flowsql-v2-after-diff.png)

## What's New in v2.0

| Area | Capabilities |
| --- | --- |
| **11 SQL Operators** | `Source` (CSV, Parquet, JSON/NDJSON), `Filter` (multi-rule `AND`/`OR`, typed literals, `IN`/`NOT IN`, `starts_with`/`ends_with`), `Join` (`INNER`/`LEFT`/`RIGHT`/`FULL`/`SEMI`/`ANTI`, composite keys), `Deduplicate` (`DISTINCT ON` / `QUALIFY ROW_NUMBER()`), `Aggregate` (multi-group, multi-metric: `SUM`/`AVG`/`COUNT`/`COUNT_DISTINCT`/`MIN`/`MAX`/`MEDIAN`/`STDDEV`/`STRING_AGG`), `Select` (pick/rename/cast/exclude), `Derive`, `Sort & Limit`, `Union` (`UNION [ALL] BY NAME`), sandboxed `Custom SQL`, and `Chart`. |
| **Data Debugging & Traps** | Empirical join cardinality (`1:1`, `N:1`, `1:N`, `M:N`), match-rate breakdown, NULL join-key alerts, top offending duplicate keys, downstream inflated-aggregate warnings, M:N chasm-trap detection, 1-click **Deduplicate** & **Pre-Aggregate** fixes, and 3 built-in scenarios (*Revenue Bug Hunt*, *SaaS MRR & NULL Key Audit*, *Marketing Funnel Chasm Trap*). |
| **Canvas Lenses & Navigation** | 4 switchable Canvas Lenses (`Health`, `Delta %`, `Timing Heatmap`, `Column Lineage`), zero-dependency Sugiyama auto-layout (`L`), edge midpoint `+` splice insert, collapsible interactive Minimap, `Cmd/Ctrl+K` Command Palette, `Shift+Backspace` bypass-delete, and `Ctrl/Cmd+D` duplicate. |
| **5-Tab Data-IDE Inspector** | **Preview** (live search, click-to-sort, inline histograms, right-aligned `tabular-nums`, `NULL` pills, OWASP-safe CSV & JSON export), **Diagnostics** (`SUMMARIZE` `min`/`p50`/`avg`/`max` + clickable Top-K values), **Diff** (Before/After snapshot comparison), **SQL & Plan** (Execution Waterfall + DuckDB `EXPLAIN`), and **Lineage** (4-class `Source`/`Pass-through`/`Renamed`/`Derived` tracing). |
| **ECharts 6 Chart Studio** | Tree-shaken `echarts/core` 6.1, Expanded Chart Studio modal, colorblind-safe **Observable10** & **Okabe-Ito** palettes, CVD decal patterns, `Intl` currency/percent/compact formatting, and publication-grade headless **SVG** & **2× Retina PNG** export with selectable Dark/Light/Transparent backgrounds. |
| **Exports & Zero-Backend Sharing** | Idiomatic Friendly DuckDB SQL (semantic CTE names), **dbt Core 1.10.5+ / dbt v2** project export (modern `data_tests:` + nested `arguments:`), **Python (DuckDB + Polars)** (`con.sql(query).pl()`), **Markdown Audit Report** (with Mermaid DAG), versioned `.flowsql.json` save/load, and `CompressionStream('deflate-raw')` URL-hash sharing (`#flow=1....`). |
| **Incremental DuckDB-WASM Engine** | `eh` + `mvp` bundle auto-selection, Merkle content-hash `TEMP TABLE` caching (visual edits run in `0 ms`), self-hosted signed `parquet.duckdb_extension.wasm` for 100% offline Parquet support, and strict Dark/Light **WCAG 2.2 AA** accessibility. |

![FlowSQL 2.0 Expanded Chart Studio modal with Observable10/Okabe-Ito palettes, formatting controls, and SVG/2x PNG export](docs/media/flowsql-v2-chart-studio.png)

![FlowSQL 2.0 Light Mode showing WCAG 2.2 AA contrast tokens and Diagnostics Column Explorer with SUMMARIZE quantiles](docs/media/flowsql-v2-light-mode.png)

## Local Development & Verification

Requires **Node.js >= 22.13** (Node 24 recommended). All dependencies and DuckDB-WASM assets run 100% locally — no backend or API keys required.

```bash
npm install
npm run verify      # 27 portable Node tests, portable HTML build & smoke, 27 Vitest tests, tsc, Vite build
npm run test:e2e    # Playwright Chromium E2E + @axe-core/playwright WCAG 2.2 AA (Dark & Light) + offline portable
npm run dev         # Start local Vite dev server
```

## Deploy

Deploy the built `dist/` directory to any static host. The included [`netlify.toml`](netlify.toml) sets the build command, strict Content-Security-Policy (`script-src 'self' 'wasm-unsafe-eval'`), `application/wasm` MIME headers for both `/assets/*.wasm` and vendored `/extensions/*`, and immutable asset caching.

## License

[MIT](LICENSE)
