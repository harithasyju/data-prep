# DataPrep Studio

A **browser-local CSV cleaning workspace**. Parse CSV/TSV, understand data quality, apply transformations, undo/redo, export CSV, and reuse cleaning recipes in a polished responsive interface.

[Release audit, reproduction steps and remaining risks](RELEASE_AUDIT.md)
[Reliability review, compatibility checks and release gates](RELIABILITY.md)

## What works
- [Build and replay local workflows](WORKFLOWS.md) with ordered cleaning steps, contract checks and protected exports.
- [Convert Excel, JSON, JSONL and Parquet locally](INTERCHANGE.md) or preview a cleaned copy before exporting.
- [Query local CSVs in the SQL workbench](SQL.md) with joins, summaries and spreadsheet-protected exports.
- [Compare two datasets](COMPARISON.md) locally with explicit keys, schema review, quality changes and downloadable reports.
- [Reusable pipelines, portable data contracts and downloadable quality reports](REPRODUCIBILITY.md)

- [Data forensics and repair previews](FORENSICS.md) with configurable column rules, local examples and approval before applying edits.

- Drag-and-drop / file picker; .csv, .tsv and .txt files, max **15 MiB**, **150 columns** and **100,000 rows** (client-side guardrails; actual device performance varies)
- UTF-8 CSV quoted fields, escaped quotes, multiline cells, BOM, delimiter detection, duplicate headers, malformed-file rejection
- Dashboard: row/column counts, missing cells, duplicate rows, column completeness and type inference
- Data explorer with cell search and pagination
- Column insights: inferred numeric/date/text type, missing/unique values and examples
- Remove exact duplicates, trim whitespace, drop rows containing missing data, drop a column, standardize case, fill missing with text/mean/median, rename columns, find/replace
- Undo/redo (up to 30 undo snapshots), export cleaned CSV, export/import reusable JSON transformation recipe
- Cleaning needs no account or file transfer to a server. Aggregate product measurement uses a Cloudflare Worker and D1.

## Run locally

Use Node 24 for the build and tests, including the built-in SQLite integration test. Serve the generated site over HTTP so browser module workers can load.

```bash
npm run build
npm test
python3 -m http.server 5173 --bind 127.0.0.1 --directory dist
```

Open http://127.0.0.1:5173. The static server does not implement Worker APIs or extensionless redirects. See the audit for local Worker checks.

The TypeScript entry point is `src/csv.ts`. Edit modules under `src/engine/`, then regenerate and commit both `csv.js` and `engine/*.js` using TypeScript 5.9.3. See [foundation checks and measurements](FOUNDATION.md).

```bash
tsc --target ES2022 --module ES2022 --moduleResolution bundler --outDir . src/csv.ts
```

## Hosting and aggregate measurement

The configured public origin is https://data-prep.dataprep-tools.workers.dev/. Cloudflare serves built assets and routes /api/* to worker/index.js. Static hosting alone lacks the event and metrics APIs. Public links assume a site root. See [SEO setup](SEO_SETUP.md).

The browser keeps local usage counters and sends allowlisted event names to the Cloudflare Worker for daily aggregate counts in D1. Cloudflare Web Analytics tracks visits separately. See [product analytics setup](PRODUCT_ANALYTICS_SETUP.md). Counts cannot establish unique users.

## Limitations / roadmap

- Workers parse whole files in memory. Wide inputs can exhaust browser resources.
- Numeric inference is conservative. Values such as localized currencies and scientific notation are treated as text.
- Undo keeps up to 30 checkpoints. Recovery replays approved operations and requires access to the original file.
- Recipe JSON is user-supplied; use only trusted recipes. The importer allowlists operations, but this is not a comprehensive untrusted-input schema validator.
- No cloud account, persistent datasets, XLSX import, charting, or AI predictions.
- An accessibility audit and broader cross-browser checks should be performed before advertising this as fully production-validated.

## Security & privacy

File contents are processed in memory in the browser and never submitted to a server. Do not include sensitive information in screenshots when reporting bugs. Export CSV prefixes formula-like cells and headers with an apostrophe. For exact values, choose **History → Export raw CSV** only for trusted data. Spreadsheet interpretation varies. Import untrusted CSV as text and avoid enabling formulas.

## License

MIT — see LICENSE.

See [Performance and reliability](PERFORMANCE.md) for browser benchmarks, cancellation, recovery and resource limits.

See the [UX and accessibility review](UX.md) for onboarding tasks, UI states and browser coverage.

See [launch verification](LAUNCH.md) for the measurement model, public case study, SEO audit and test coverage.

## Python CLI

[Install the offline CLI](packages/dataprep-cli/README.md) to validate CSVs, preview pipeline results in a quality report and apply supported v1 pipelines to a separate output file.

## Data quality CI

[Run the DataPrep quality gate](actions/data-quality/README.md) to validate CSVs against v1 contracts and produce aggregate Markdown, JSON and JUnit reports.
