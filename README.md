# FlowSQL

[Open the live demo](https://flowsql.netlify.app/) · [Browser check](https://github.com/charmante01/FlowSQL/actions/runs/49941898331)

**Build a SQL pipeline visually and see where the numbers go wrong.**

FlowSQL is a browser-based SQL pipeline builder, debugger, and chart studio. Connect sources and transformations on a canvas, inspect row counts and warnings at each step, then export the graph as DuckDB SQL or Python. No application server or external data API is required.

![FlowSQL demo: duplicate discount keys inflate synthetic revenue from $100,000 to $128,000](docs/media/FlowSQL-02-Before-After.png)

*Showcase illustration based on the synthetic demo's output, not a screenshot.*

## Try it in 30 seconds

1. Download [the standalone HTML file](portable/FlowSQL-Preview.html) and open it locally in Chrome or Edge. GitHub's file viewer won't run it.
2. In the demo, inspect **Left Join**. Duplicate discount keys turn 1,000 orders into 1,280 joined rows.
3. Click **Deduplicate** to restore 1,000 rows and $100,000 in revenue. Click **Restore** to reproduce the bug.

The standalone preview uses an in-memory JavaScript engine. It is not the DuckDB-WASM build and does not support Parquet or general SQL expressions.

## What you can inspect

| Feature | What it helps you see |
| --- | --- |
| Visual DAG | How sources, filters, joins, aggregates, derived columns, and charts connect |
| Join diagnostics | Extra rows from duplicate keys, dropped rows, and NULL spikes |
| Inspector | Paginated results, column profiles, and compiled SQL |
| Chart studio | The same pipeline output as a bar, line, area, scatter, or donut chart |
| SQL / Python export | How to rerun the same transformations outside the UI |

![FlowSQL synthetic demo data flow from orders and discounts to a revenue chart, with a 28 percent fan-out warning](docs/media/FlowSQL-01-Pipeline.png)

*Pipeline illustration. In real data, keeping one row per key isn't always correct; for legitimate multiple payments or discounts, aggregate at the intended grain before joining.*

## Run the DuckDB-WASM edition

Install Node.js 24, npm, and Python 3 (used by some tests). From the repository root:

```bash
npm install
npm test
npm run build
npm run preview
```

Open the localhost address Vite prints. Run `npm run dev` for development. Don't open the root `index.html` directly: the WASM edition needs HTTP(S) to load its worker and bundled assets.

- [Usage and architecture](docs/USAGE.md)
- [Verification record and browser test instructions](VERIFICATION.md)

## Verification status

The portable edition passed **18 Node tests** and a standalone controller smoke test. Its deterministic fixture reproduced **+28% joined rows** and the expected before/after revenue. [GitHub Actions passed](https://github.com/charmante01/FlowSQL/actions/runs/49940278881) on the source revision, including Vitest and the production DuckDB-WASM build. A browser smoke test on the public Netlify demo confirmed the live DuckDB fan-out and its correction. The broader browser suite, including Parquet uploads and chart downloads, is not yet verified.

## Deploy (optional)

After the production build and browser checks pass, deploy the complete `dist/` directory to a static host. Netlify is one option; the included `netlify.toml` sets the build command and publish directory. No backend, API keys, or environment secrets should be required.

## License

[MIT](LICENSE)
