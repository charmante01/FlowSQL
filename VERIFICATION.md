# Verification Record — FlowSQL 2.0

All checks below were executed cleanly against the FlowSQL v2.0 branch on Node.js 22.23.5, Python 3.12.16, and headless Chromium (Playwright + `@axe-core/playwright`).

## Summary of Automated Verification

| Check | Command | Result | Coverage |
| --- | --- | --- | --- |
| Portable Node tests | `npm run test:portable` | **27 / 27 passed** | All 11 SQL node kinds, typed filter literals, multi-rule `AND`/`OR`, composite + `SEMI`/`ANTI` joins, empirical cardinality, chasm traps, 4-class lineage, Sugiyama layout, Before/After diff, Friendly SQL, dbt v2 `data_tests:`, Polars Python AST, Markdown audit, OWASP CSV formula protection, `deflate-raw` URL sharing, Merkle cache hash stability, XSS/SQL sandbox validation. |
| Standalone bundle & smoke | `npm run build:portable && npm run check:standalone` | **Passed** | Builds single-file `portable/FlowSQL-Preview.html` (~308 KB), validates syntax, and runs full headless VM flow (fix, cardinality, diff, lineage, undo, pagination, chart modes, SQL/dbt/Polars/Markdown/JSON exports). |
| Vitest suite | `npm test` | **27 / 27 passed** | Identical core test suite executed under Vitest. |
| TypeScript + Vite production build | `npm run build` | **Passed (0 errors)** | Strict `tsc --noEmit` across `src/` and `tests/**/*.ts`, plus production `dist/` build with DuckDB-WASM `1.32.0` (`eh` + `mvp`) and tree-shaken ECharts 6.1 (`347 KB` gzip JS, `8.8 KB` gzip CSS). |
| Playwright E2E + WCAG 2.2 AA | `npm run test:e2e` | **5 / 5 passed** | Real headless Chromium against `vite preview` (`dist/`) AND `file://` portable HTML: Revenue Bug Hunt (`+28% fan-out`, `$128,000 → $100,000`), Deduplicate + Pre-Aggregate fixes, Diff tab, `SUMMARIZE` quantiles, `EXPLAIN` + Waterfall, 4-class Lineage, all 3 scenarios, CSV + NDJSON + **real binary Parquet upload with 0 external network requests**, sandboxed Custom SQL, Command Palette (`Ctrl+K`), Edge `+` splice + Auto-Layout, URL-hash sharing round-trip, Expanded Chart Studio + all 6 chart types + real SVG & 2× PNG downloads (verified PNG magic bytes), mobile viewport (`390×844`), and **0 `@axe-core/playwright` WCAG 2.2 AA violations on both Dark and Light themes**. |
| Legacy browser regression + Python DuckDB SQL replay | `npm run test:browser` & `npm run test:browser -- --portable` | **Passed (both)** | Confirms exported Friendly SQL executes directly in native Python DuckDB (`sum == 100000`), verifies zero console errors and zero external network requests. |

## Visual QA

Live 2× retina Playwright screenshots were captured from the production Vite preview build and visually inspected for contrast, alignment, spacing, and responsiveness:

- [`docs/media/flowsql-v2-hero.png`](docs/media/flowsql-v2-hero.png) — Dark mode Revenue Bug Hunt (`+28% fan-out`, `1:N` badge, `$128,000`, inline histograms, minimap).
- [`docs/media/flowsql-v2-after-diff.png`](docs/media/flowsql-v2-after-diff.png) — Post-Deduplicate Diff view (`1,280 → 1,000`, `$128,000 → $100,000`).
- [`docs/media/flowsql-v2-chart-studio.png`](docs/media/flowsql-v2-chart-studio.png) — Expanded Chart Studio modal with Observable10/Okabe-Ito palettes and publication export.
- [`docs/media/flowsql-v2-light-mode.png`](docs/media/flowsql-v2-light-mode.png) — Light mode WCAG 2.2 AA theme + Column Explorer (`SUMMARIZE` quantiles and top-value frequencies).
