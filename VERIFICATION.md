# Verification record

## GitHub Actions: passed

[CI run #1](https://github.com/charmante01/FlowSQL/actions/runs/49940278881) succeeded on commit `2156278`: portable checks, npm dependency installation, Vitest, and the production build all passed. This supersedes the local build limitation below. CI did not run the interactive Playwright suite; live DuckDB queries, Parquet uploads, and browser image exports still need a browser check.

## Completed locally

- `npm run test:portable`: 18/18 tests passed using Node 24's test runner. The same cases are imported by Vitest.
- `node scripts/portable.mjs`: built the standalone HTML and parsed the complete embedded JavaScript.
- `node scripts/check-standalone.mjs`: passed. Executed the built inline script against a minimal DOM adapter and tested the initial view, correction, undo, diagnostics, pagination, chart creation, chart type changes, SQL and Python modal content. Not a browser or screenshot test.
- Generated scenario: 1,000 orders, 125 customers, 1,280 discount records. The portable engine calculated 1,280 joined rows, +28% fan-out, $128,000 revenue; after removing duplicate right keys: 1,000 rows, zero fan-out, $100,000 revenue. The first bar's SVG height fell on the fixed scale.
- SQL transformation stages for the broken demo independently executed on SQLite-compatible input tables, also returning 1,280 rows / $128,000. This does not validate DuckDB-specific SQL or the embedded VALUES/deduplication syntax.
- Python export parsed with Python's AST; this does not check Python DuckDB execution.
- Six SVG chart types generated data marks. Markup and controller checks are not visual QA.

## Original local verification limitations

- `npm install`: 403 Forbidden at registry.npmjs.org for @duckdb/duckdb-wasm. No node_modules or lockfile included.
- `npm test`: vitest unavailable. `npm run build`: tsc unavailable. Vite, TypeScript checks and actual DuckDB-WASM execution therefore remain unverified.
- Chromium launcher lacked its browser binary and the available rendering environment had no usable display. No real browser screenshots or verification of pointer interactions, PNG/SVG downloads, production runtime, CSV/Parquet uploads or mobile layout were obtained.
- The source reference was available only as a description of the 1,344 × 756 image. Pixel-level fidelity is unverified.

## Reproduce on an npm-enabled machine

From the project directory:

```
npm install
npm test
npm run build
npm run test:portable
npm run build:portable
node scripts/check-standalone.mjs
npx playwright install chromium
python -m pip install duckdb
npm run test:browser
npm run test:browser -- --portable
```

Use python3 where needed. The browser test starts a local Vite server unless BASE_URL is set. To test the production build, first run `npm run preview` in a separate terminal, then set BASE_URL to that address and run `npm run test:browser`. Set CHROMIUM_PATH to a machine-specific Chromium binary only if needed. The test captures test-results-demo.png and test-results-mobile.png, checks the real chart files, a CSV fixture and, for the primary edition, actual DuckDB export replay and a Parquet fixture. Inspect the screenshots, drag new connections between ports and check hover tooltips before release.
