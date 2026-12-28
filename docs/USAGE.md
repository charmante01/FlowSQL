# FlowSQL 2.0 — Usage & Architecture Guide

FlowSQL is a browser-only SQL pipeline IDE, data debugger, and chart studio. No application server, remote query service, analytics tracker, external font, or CDN is required at runtime. Vite bundles both the DuckDB-WASM `eh`/`mvp` workers and binaries alongside locally self-hosted signed Parquet extensions (`public/extensions/v1.4.3/`).

## Quick Start

### DuckDB-WASM Edition (Primary)

Requires Node.js >= 22.13 (24 recommended):

```bash
npm install
npm run dev        # development server
npm run verify     # portable + Vitest + TypeScript + Vite production build
npm run test:e2e   # full Playwright Chromium E2E + WCAG 2.2 AA accessibility suite
npm run preview    # serve dist/ locally
```

Do not open the root `index.html` via `file://`: browser Web Workers and WASM modules require `http://localhost` or `https://`.

### Portable Standalone Edition (Zero Install)

Open [`portable/FlowSQL-Preview.html`](../portable/FlowSQL-Preview.html) directly in any modern browser. It shares the same graph compiler, diagnostics, lineage, auto-layout, exports, and UI controller with a dependency-free in-memory JavaScript engine and SVG chart renderer. It is explicitly labeled **JS preview** and is never used as a silent DuckDB fallback.

## Built-in Debugging Scenarios

Switch scenarios from the project dropdown in the top bar or via Command Palette (`Ctrl/Cmd + K`):

1. **E-Commerce Revenue Bug Hunt** (`revenue`): 1,000 orders (`$100,000` total) enriched with 125 customers and joined to 1,280 promo rows (`280` orders have a stacked second promo). Triggers `+28% fan-out` (`1:N`) on **Left Join** and **Inflated aggregate** downstream (`$128,000`). Use **Deduplicate** or **Pre-Aggregate** and compare results in the **Diff** tab.
2. **SaaS MRR & NULL Key Audit** (`saas`): Subscriptions joined to accounts with legacy `NULL` foreign keys and missing accounts. Demonstrates **NULL join-key** alerts and an **ANTI JOIN** branch isolating orphaned records.
3. **Marketing Funnel Chasm Trap** (`funnel`): Campaigns joined to both `ad_clicks` (`1:N`) and `conversions` (`M:N`). Demonstrates **M:N chasm trap** detection and 1-click **Pre-Aggregate** resolution.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + K` | Open Command Palette (jump to nodes, search columns for lineage, switch scenarios/lenses/theme) |
| `L` | Apply Sugiyama layered LR auto-layout |
| `0` | Fit entire pipeline to viewport |
| `Ctrl/Cmd + Z` / `Ctrl/Cmd + Shift + Z` | Undo / Redo graph edits |
| `Ctrl/Cmd + D` | Duplicate selected node |
| `Shift + Backspace` | Bypass-delete selected node (automatically reconnects upstream to downstream) |
| `Delete` | Delete selected node |
| `Escape` | Close modal/popover, clear active column lineage trace, or close inspector |
| `?` | Show keyboard shortcuts reference |

## Security, Privacy & Sandboxing

- **100% local execution**: Uploaded CSV, Parquet, JSON, and NDJSON files stay strictly in browser memory (up to 150 MiB in DuckDB-WASM, 12 MiB in Portable preview). Zero network requests leave your origin.
- **Sandboxed Custom SQL node**: Enforces a single read-only `SELECT` / `WITH` statement wrapped in `SELECT * FROM (<query>) AS _custom_sql`. Blocks DDL/DML (`DROP`, `CREATE`, `COPY`, `ATTACH`, `PRAGMA`, `CALL`), external readers (`read_csv`, `read_parquet`, `glob`), external URLs (`http://`, `s3://`, `opfs://`), and SQL comments.
- **Shared URL consent & zip-bomb guard**: Share links encode pipeline structure only (never uploaded data bytes) via `CompressionStream('deflate-raw')` in `#flow=1.<base64url>` with a strict 512 KiB streaming decompression cap, schema allowlist validation, and an explicit confirmation dialog before executing shared Custom SQL nodes.
- **OWASP CSV Formula Injection defense**: Node CSV downloads preserve numeric columns untouched while neutralizing spreadsheet-formula triggers (`=`, `+`, `-`, `@`, control chars, and full-width `＝＋－＠`) in text columns via tab-prefixed RFC 4180 quoting.

## Module Architecture

- `src/core.ts` — Pure typed graph semantics, 11-operator SQL compiler, typed filter literals, empirical cardinality, diagnostics, safety validators, and Merkle content hashing.
- `src/lineage.ts` — 4-class Column-Level Lineage (`source`, `passthrough`, `renamed`, `derived`), ancestry tracing, chasm-trap detection, and downstream inflated-aggregate propagation.
- `src/layout.ts` — Zero-dependency Sugiyama layered auto-layout (`LR` & `TB`) with barycenter crossing reduction.
- `src/diff.ts` — Progressive Before/After snapshot capture and row/schema/alert/metric diffing.
- `src/exports.ts` — Friendly DuckDB SQL, dbt Core 1.10.5+/v2 (`data_tests:` + `arguments:`), DuckDB+Polars Python, Markdown Audit Report, and OWASP-safe CSV/JSON exporters.
- `src/share.ts` — Versioned pipeline JSON (`schemaVersion: 2`), strict XSS-safe validation, `localStorage` preferences, and `deflate-raw` URL-hash codec.
- `src/duck.ts` — DuckDB-WASM `1.32.0` (`eh` + `mvp`) persistent session with Merkle `TEMP TABLE` caching, batched `SUMMARIZE` profiling, full join diagnostics, offline JSON/NDJSON + vendored Parquet ingestion, server-side search/sort pagination, and `EXPLAIN`.
- `src/local.ts` — Dependency-free portable JS engine supporting all 11 node kinds, CSV & JSON/NDJSON parsing, search/sort pagination, and full diagnostics.
- `src/charts.ts` & `src/portable-chart.ts` — Tree-shaken Apache ECharts 6.1 Chart Studio (SSR SVG + 2× Retina PNG export) and matching zero-dep SVG renderer.
- `src/canvas.ts`, `src/inspector.ts`, `src/shell.ts`, `src/view.ts`, `src/studio.ts`, `src/style.css` — Dark/Light WCAG 2.2 AA Data-IDE interface shared across both editions.
