# DataPrep Studio

A **free, private, zero-backend CSV cleaning workspace**. Parse CSV/TSV, understand data quality, apply transformations, undo/redo, export CSV, and reuse cleaning recipes in a polished responsive interface.

![Status](https://img.shields.io/badge/status-v1%20MVP-5267e5)

## What works
- [Compare two datasets](COMPARISON.md) locally with explicit keys, schema review, quality changes and downloadable reports.
- [Reusable pipelines, portable data contracts and downloadable quality reports](REPRODUCIBILITY.md)

- [Data forensics and repair previews](FORENSICS.md) with configurable column rules, local examples and approval before applying edits.

- Drag-and-drop / file picker; .csv, .tsv and .txt files, max **15 MB** and **100,000 rows** (client-side guardrails; actual device performance varies)
- UTF-8 CSV quoted fields, escaped quotes, multiline cells, BOM, delimiter detection, duplicate headers, malformed-file rejection
- Dashboard: row/column counts, missing cells, duplicate rows, column completeness and type inference
- Data explorer with cell search and pagination
- Column insights: inferred numeric/date/text type, missing/unique values and examples
- Remove exact duplicates, trim whitespace, drop rows containing missing data, drop a column, standardize case, fill missing with text/mean/median, rename columns, find/replace
- Undo/redo (up to 30 undo snapshots), export cleaned CSV, export/import reusable JSON transformation recipe
- No file upload, account, server, or paid API

## Run locally

The app is deliberately dependency-free at runtime and uses native browser ES modules. **Do not open `index.html` directly as a `file://` URL**; run it via HTTP:

```bash
python3 -m http.server 5173
# Then open http://localhost:5173
```

Or use any static HTTP server. Node.js 22+ is required only for tests/build:

```bash
npm run build
npm test
# ./dist is the publishable static website
```

The TypeScript entry point is `src/csv.ts`. Edit modules under `src/engine/`, then regenerate and commit both `csv.js` and `engine/*.js` using TypeScript 5.9.3. See [foundation checks and measurements](FOUNDATION.md).

```bash
tsc --target ES2022 --module ES2022 --moduleResolution bundler --outDir . src/csv.ts
```

## Deploy for free

**Cloudflare Pages** (static hosting): push this repository to GitHub, then create a Pages project with Git integration. Set **build command** to `npm run build` and **output directory** to `dist`. No secrets, database, or paid plan are needed for this application. Alternatively drag the contents of `dist` into a static host's uploader.

**GitHub Pages:** GitHub repository → Settings → Pages → Source: GitHub Actions and use `.github/workflows/deploy.yml`. This workflow is included. (If choosing GitHub Pages, the relative `./` asset references work with a repository subdirectory.)

No production URL is included: the site only becomes public once deployed from an account you control.

## Measure real user engagement

The browser keeps local usage counters and sends allowlisted event names to the Cloudflare Worker for daily aggregate counts in D1. Cloudflare Web Analytics tracks visits separately. See [product analytics setup](PRODUCT_ANALYTICS_SETUP.md). Counts cannot establish unique users.

## Limitations / roadmap

- Browser main-thread parsing; very large files can be slow. Next: Web Worker and streaming parser.
- Numeric inference is conservative. Values such as localized currencies and scientific notation are treated as text.
- All operations are local. The 30 undo snapshots may use significant memory on large files.
- Recipe JSON is user-supplied; use only trusted recipes. The importer allowlists operations, but this is not a comprehensive untrusted-input schema validator.
- No cloud account, persistent datasets, XLSX import, charting, or AI predictions in v1.
- An accessibility audit and broader cross-browser checks should be performed before advertising this as fully production-validated.

## Security & privacy

File contents are processed in memory in the browser and never submitted to a server. Do not include sensitive information in screenshots when reporting bugs. Export CSV prefixes formula-like cells and headers with an apostrophe. For exact values, choose **History → Export raw CSV** only for trusted data. Spreadsheet interpretation varies. Import untrusted CSV as text and avoid enabling formulas.

## License

MIT — see LICENSE.

See [Performance and reliability](PERFORMANCE.md) for browser benchmarks, cancellation, recovery and resource limits.

See the [UX and accessibility review](UX.md) for onboarding tasks, UI states and browser coverage.

See [launch verification](LAUNCH.md) for the measurement model, public case study, SEO audit and test coverage.
