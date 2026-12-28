# DataPrep Studio 2.0 foundation

## Architecture audit and scope

At f0901c3 the browser loaded a single generated CSV module. The static build copied JS and assets, updated the privacy text and generated SEO markup. The Worker routes analytics requests to D1. Recipe import called the single-step UI handler, which caught exceptions and continued, emitted telemetry and recorded partial edits. Profiling allocated multiple arrays per column and transformations copied rows before mapping them again.

The public entry point remains csv.js. TypeScript modules in src/engine separate the model, parsing, profiling, serialization, operation validation, transformations and recipe replay. The build copies their generated ES modules. Keep these files together when serving the app. No new runtime dependencies, API calls or storage migrations are needed.

Replay stages the data and the last 30 undo states in memory. A failure reports its one-based step before any UI commit. Success renders once and records the same per-operation events as interactive cleaning. Treat recipe snapshots as immutable because they share unchanged rows. Standalone applyOperation still returns independently editable rows. The UI caches one profile and paginates unfiltered data without wrapping each record.

## Compatibility and risks

- Version 1 recipes retain the existing 100-step import limit. Longer manually constructed histories can still be saved but cannot be imported as one recipe. The wildcard for trim and drop-missing still means all columns, even when a literal header is named *.
- Empty records are still skipped and shorter rows padded. Delimiter detection samples four logical records and is heuristic for ambiguous files. Call parseCSV with an explicit separator if needed. Colliding header suffixes now produce unique names. Check older recipes referencing ambiguous names.
- Malformed UTF-8, null bytes, invalid settings and nonfinite computed replacements produce errors. File and recipe uploads are bounded at 15 MiB. Fill and replacement steps reject target columns exceeding 64 Mi UTF-16 code units to constrain expansion. Processing remains synchronous. Wide datasets and long histories can still exhaust memory. Use trusted recipes.
- CSV downloads protect headers and cells against common formula prefixes, including disguised prefixes. Signed decimal numbers remain numeric. The apostrophe can be visible and affects round trips. History offers confirmed raw export, also available through serializeCSV(data, {spreadsheetSafe:false}). Raw output can execute formulas in spreadsheet software. Spreadsheet dialects and re-saving can defeat escaping.
- Deployment configuration, Worker, migrations, telemetry module, SEO assets, source HTML and Google verification are unchanged. Production services were not exercised.

## Validation

Run from the repository root after regenerating JS as described in README. The SEO tests require the build output. The local smoke script needs Python Playwright and /usr/bin/chromium. It serves dist on an ephemeral loopback port, intercepts events and blocks external requests.

```sh
npm run build
npm test
python3 scripts/smoke.py
git show f0901c3:csv.js > /tmp/dataprep-baseline.mjs
node --expose-gc scripts/benchmark.mjs /tmp/dataprep-baseline.mjs
node --expose-gc scripts/benchmark.mjs
```

Linux x64, Node 24.22.3, TypeScript 5.9.3 strict check and static build passed. All 27 Node tests passed with zero skips. Chromium 156 with Playwright 1.62.0 passed sample and file loading, search, column insights, failed and successful recipes, undo/redo, protected and raw downloads, and event payload checks. Other browsers and real spreadsheet applications were not tested.

## Benchmark results

The deterministic five-column fixture contains quoted commas, whitespace, missing numbers and 10% duplicate rows. The recipe trims, deduplicates and fills the mean. The baseline runs those operations sequentially. Each process runs one warmup and five measured iterations per size with GC before timing. Medians in milliseconds are independent, including the total. Times exclude data generation, UI rendering and file I/O.

| Rows | Input bytes | Engine | Parse | Profile | Recipe | Export | Total |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 440,605 | f0901c3 | 8.90 | 14.26 | 8.41 | 6.41 | 37.29 |
| 10,000 | 440,605 | Foundation | 5.87 | 11.20 | 7.18 | 6.86 | 30.02 |
| 100,000 | 4,605,785 | f0901c3 | 68.27 | 132.81 | 73.80 | 42.23 | 317.43 |
| 100,000 | 4,605,785 | Foundation | 43.26 | 99.84 | 60.45 | 42.42 | 245.48 |

These are the final paired runs. Export includes extra formula checks and was slightly slower. Host load matters. A separate foundation run measured 44.02 ms and 272.94 ms total respectively. These measurements do not establish a device-independent speed guarantee.
