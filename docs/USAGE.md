# FlowSQL

A browser-only SQL graph editor, data debugger and chart studio. No app server, remote query service, analytics, fonts or CDN is needed at runtime. The Vite build serves the DuckDB worker and WASM binary from local assets.

**Verification status:** This source is a candidate build, not a certified production release. The authoring environment denied npm registry access (HTTP 403), so dependencies could not be installed. The actual React/DuckDB application, TypeScript, Vitest, production build and browser export checks are not verified here. See [VERIFICATION.md](../VERIFICATION.md) for precisely what ran. No fabricated outputs or lockfile are included.

### Быстрый просмотр без установки

Откройте **portable/FlowSQL-Preview.html** как обычный локальный файл в современном браузере. Это отдельная интерактивная версия на JavaScript, а не сборка DuckDB. В демо нажмите **Deduplicate**, чтобы увидеть, как число строк уменьшается с 1 280 до 1 000, а сумма выручки со $128 000 до $100 000. **Restore** возвращает ошибку. Кнопка **+ Customers** на orders.csv раскрывает третий источник и предварительное соединение.

### React + DuckDB-WASM

Use Node 22.13+ (24 recommended), npm and Python 3 for the test suite. An npm-enabled network is required only to install dependencies. On Windows run the following from a terminal in the unzipped FlowSQL folder:

```powershell
npm install
npm test
npm run build
npm run preview
```

Open the local address printed by Vite. Use `npm run dev` while developing. If Windows PowerShell blocks npm.ps1, use `npm.cmd` instead of `npm`. Set the PYTHON environment variable to the Python 3 executable if your command differs from python on Windows or python3 on Linux/macOS.

Don't double-click the main index.html: browser workers and WASM need HTTP(S). After a successful build, serve the complete dist/ directory using a static host, including all generated .wasm and worker .js files and an application/wasm content type. The app expects a secure context (HTTPS or localhost) for file handling. No backend is required.

## Revenue Bug Hunt

The built-in data is deterministic, generated demonstration data, not real financial records. The 1,000 orders total $100,000 and are enriched from 125 customers. Every order has one promo; 280 orders have a second promo. Summing amounts after that join gives $128,000. Each affected order is counted twice.

1. The orange edge and banner report the **row-count** increase. In this dataset the revenue increase is also exactly 28%; this is not generally true.
2. Open **Diagnostics** for the top five offending keys and their extra rows. Click **+ Customers** on the orders card to unfold the otherwise compact upstream lookup.
3. **Deduplicate** keeps one right-side record per key, ordered by the right row's columns. For the sample, all bars shrink against a stable scale. **Restore** undoes that correction. In real data choose your business rule deliberately; keeping the first code is not the same as aggregating promotions.
4. Click any card to inspect it. Use Configure to edit the join type, keys, filter, derivation or aggregation. Preview pages have 20 rows. Exact counts, distinct and NULL summaries are separate from the mini-distributions (first 512 rows; 12 equal-width numerical bins or 12 most frequent categories).
5. **Visualize →** creates a connected chart. Select a chart for type, X, numeric Y, grouping, Top N (1–200), sort direction and title. Sort and limit are applied to rows, not groups. Use an Aggregate first if you want totals. Charts are table-producing steps and can feed other nodes. PNG and SVG downloads include the title.
6. Use the project menu to reload the demo or create a fresh graph. Upload CSV/Parquet through Add node, the project menu, or drop a file on the canvas. Add an operation with a selected source to connect it, or drag from the toolbar, then connect an output to an input. Join upper port = left, lower = right. Click an edge badge or double-click a wire to disconnect.
7. Drag a card to move it, the background to pan, wheel to zoom. 0 fits the graph. Ctrl/Cmd+Z undoes; Ctrl/Cmd+Shift+Z redoes. Delete removes the selected node. Escape closes an overlay/inspector. Drag the drawer's top edge to resize.

## Export and privacy

Export SQL/Python compiles one statement per terminal branch. The inspector's SQL tab compiles the selected branch only. Demo values are embedded; user files are never embedded, so save them beside the script with their original filenames and run from that directory. Python export requires `python -m pip install duckdb`; the SQL dialect is DuckDB. Use trusted files and review expressions before running exported code.

Uploaded data and graphs live in browser memory only. Export before refreshing. No service worker or cloud sync is installed. The primary edition currently caps uploads at 150 MiB and builds temporary DuckDB tables for each step. Large fan-outs, exact distinct counts on wide files and many concurrent inputs may still exceed available browser memory. Each logical run uses an isolated connection, closed when superseded. Execution is debounced and stale results discarded.

## Portable preview limits

The self-contained HTML is a second, explicitly labeled implementation using the same graph compiler, UI and controller, with an in-memory JS evaluator and SVG chart renderer. It runs without npm and does **not** fall back silently when DuckDB fails in the primary edition. It handles demo tables, CSV with a header (12 MiB / 50,000 rows), joins (250,000 output cap), filters, aggregates, arithmetic derivations, inspector, charts and exports. General SQL expressions and Parquet need the primary edition. CSV type inference, dates, NULL handling, numeric precision and collations may differ from DuckDB. Treat the export as DuckDB SQL even when generated in preview.

## Structure

- src/core.ts: pure typed graph logic, SQL, diagnostics, chart defaults, histograms, export.
- src/duck.ts: WASM worker, temporary tables, exact profile queries, matched duplicate keys, missing rows and paging.
- src/main.tsx, shell.ts, studio.ts: React shell and framework-independent interaction controller.
- src/canvas.ts, inspector.ts, view.ts, charts.ts: visual graph, drawer, chart options and image export.
- src/demo.ts: deterministic scenario; src/local.ts and portable-chart.ts: explicitly separate preview engine.
- tests/cases.mjs: identical tests registered via Vitest and the Node test runner.
- scripts/browser.mjs: browser regression suite for both editions.
