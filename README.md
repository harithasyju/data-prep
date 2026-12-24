# DataPrep Studio

A **free, private, zero-backend CSV cleaning workspace**. Parse CSV/TSV, understand data quality, apply transformations, undo/redo, export CSV, and reuse cleaning recipes in a polished responsive interface.

![Status](https://img.shields.io/badge/status-v1%20MVP-5267e5)

## What works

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
npm test
npm run build
# ./dist is the publishable static website
```

The maintained source for the CSV engine is `src/csv.ts` (TypeScript). To regenerate `csv.js` after editing:

```bash
tsc --target ES2022 --module ES2022 --moduleResolution bundler --outDir . src/csv.ts
```

## Deploy for free

**Cloudflare Pages** (static hosting): push this repository to GitHub, then create a Pages project with Git integration. Set **build command** to `npm run build` and **output directory** to `dist`. No secrets, database, or paid plan are needed for this application. Alternatively drag the contents of `dist` into a static host's uploader.

**GitHub Pages:** GitHub repository → Settings → Pages → Source: GitHub Actions and use `.github/workflows/deploy.yml`. This workflow is included. (If choosing GitHub Pages, the relative `./` asset references work with a repository subdirectory.)

No production URL is included: the site only becomes public once deployed from an account you control.

## Measure real user engagement

This code **does not report global visits**. The browser records a **local-only** counter of file loads, transformations, and exports in localStorage for product QA. It cannot prove usage by different people. Do not quote it as audience-wide metrics.

For site-wide, privacy-conscious page statistics, connect the deployed URL to Cloudflare Web Analytics via your account (or another provider of your choice) and follow its data-collection and disclosure rules. For operation-level metrics, add an **explicitly opt-in, aggregate event endpoint** after a privacy/security review; do not send file contents, file names, column names, form values, or row samples. Use Google Search Console to verify organic search impressions and clicks. None of those numbers exist until the app is actually deployed and visited.

Suggested portfolio metrics: verified organic users, engagement events from real people (only with suitable consent), tool completion rate, export success rate, and measured parser performance on disclosed test datasets.

## Limitations / roadmap

- Browser main-thread parsing; very large files can be slow. Next: Web Worker and streaming parser.
- Numeric inference is conservative. Values such as localized currencies and scientific notation are treated as text.
- All operations are local. The 30 undo snapshots may use significant memory on large files.
- Recipe JSON is user-supplied; use only trusted recipes. The importer allowlists operations, but this is not a comprehensive untrusted-input schema validator.
- No cloud account, persistent datasets, XLSX import, charting, or AI predictions in v1.
- A browser smoke test, accessibility audit, and cross-browser checks should be performed before advertising this as fully production-validated.

## Security & privacy

File contents are processed in memory in the browser and never submitted to a server. Do not include sensitive information in screenshots when reporting bugs. Exported CSV may be interpreted as formulas by spreadsheet software if cells start with `=`, `+`, `-`, or `@`; open untrusted exports cautiously. Security hardening against CSV formula injection is an important follow-up before enterprise usage.

## License

MIT — see LICENSE.
