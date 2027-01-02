# Local interchange design

Cleaning, comparison, contracts and SQL currently consume rectangular strings. Profiling infers likely types without changing stored values. CSV normalizes headers, skips filler records and pads short rows. SQL uses TEXT and maps empty cells to NULL. These cannot encode the difference between absent properties, nulls and empty strings. Existing recipes must continue to replay against their original file.

A separate disposable module worker owns a table with ordered unique columns, rectangular rows and optional Parquet schema. Primitive cells use string, boolean, finite number, bigint, null and undefined (absent). Tagged cells hold exact JSON number tokens or nested JSON. Adapters expose read(bytes, options) and write(table) returning a table and UTF-8 or binary bytes respectively. Workbook discovery precedes read. A registry dynamically imports only requested formats. The UI receives a bounded typed sample and schema summary. Conversions into the old engine require explicit approval, serialize an internal CSV and verify it by parsing it back before handing off a new File. Direct exports use the typed table. Export from cleaning replays approved operations in isolation and has only strings.

## Workflow and conversion policy

Choose **Excel, JSON & Parquet** on the landing page or **Data formats** in the sidebar. Select the flattening option before choosing JSON. Choose a sheet explicitly for Excel. Review the first six rows (up to 100 characters per cell) and column types. Download a copy directly to retain supported types. To convert a CSV, open it normally, approve any repairs and use **Preview cleaned copy**. Changing the source replaces the preview. Closing, cancelling or timing out discards worker state.

**Use as text** requires checking the conversion notice. Numbers and booleans become text, nested values become compact JSON and missing, null and empty all become blank. The internal file deliberately preserves literal formula prefixes so they cannot alter values or keys. It is never a download. The existing spreadsheet protection still applies to public CSV exports. Rejecting a conversion or refusing the cleaning replacement prompt leaves history alone. Accepting a successful cleaning import starts a fresh dataset and clears history. SQL opens a separate session with data1, applying its normal header rules and blank-to-NULL mapping. Compare converted datasets via reviewed CSV exports, accounting for spreadsheet protection and text conversion. There is no new contract type inference or typed SQL binding.

### Supported subsets

- **JSON and JSONL** use strict UTF-8 with optional BOM. Supply an array of objects or one object per nonblank line. Duplicate decoded keys, invalid numbers, unpaired surrogates and excessive nesting fail. A Map stores keys as data. Column order follows first appearance. The parser retains numeric lexemes, including exponent, signed zero, large integers and decimals. JSON exports omit absent properties and retain explicit nulls, empty strings, arrays and objects. Key order, escaping and spacing can change. Other consumers may round numbers. ISO dates and offsets stay strings. Optional flattening walks nonempty objects using JSON Pointer paths with ~0 and ~1 escaping. Arrays and empty objects remain nested. Flat exports keep path keys and do not rebuild objects.
- **Excel** accepts classic ZIP .xlsx with ordinary worksheet relationships, UTF-8 XML, shared or inline text, booleans and stored numbers. Use consecutive rows from row 1, distinct text headers and explicit cell coordinates. Missing cells become null. Check selected sheets carefully, including hidden rows. Styles and date systems are ignored, so date-formatted numbers remain serials and explicit date text stays text. Numbers may already be rounded by Excel. Selected sheets containing formulas or merged cells fail. No formula calculation, macro interpreter, link following or cached formula fallback. Reject DTDs, recognized active parts and macro-enabled workbooks. Checksums cover consumed XML. This is a restricted reader, not a malware scanner. Export creates one new Data sheet. Only booleans are native typed cells besides text and blanks. Numeric and nested values become literal text to protect digits and avoid formula execution. Null and absent collapse to blank. Styles, macros, metadata, other sheets, formulas and comments are discarded.
- **Parquet** supports flat REQUIRED or OPTIONAL BOOLEAN, INT32, INT64 (BigInt), FLOAT, DOUBLE and UTF8/STRING byte arrays. Reads uncompressed or Snappy pages. Reuses supported schema on direct re-export. Compression, metadata, dictionary layout and row groups may change. Binary floats have their existing precision. Signed zeros can normalize in text. Reject nested/repeated, external, raw binary, nonfinite, decimal, timestamp, date and other logical annotations rather than guessing scale, units or timezone. Simple names exclude dots and prototype-related keys. New Parquet columns require consistent scalar types and no absent fields. All-null columns need an existing schema. JSON and workbook numeric tokens must fit signed INT64 integer syntax. Use JSON for exact decimal tokens. Cleaned CSV values remain strings.
- **Resource boundaries** are 5,000,000 input bytes, 20,000 records, 100 fields, 200,000 cells, 256 UTF-16 units per header, 32,767 per cell, eight million total cell text units and 15 MB output. No empty tables. Excel allows 500 entries, 100 sheets and 16 MB declared expansion. Parquet allows 24 MB declared uncompressed chunks. Output may exceed reimport limits. The 20-second UI watchdog terminates the worker. Whole-file parsing, metadata, compressed inputs, operation replay and serialization may allocate before validation. These are workload guards, not a browser memory ceiling. Use trusted sources and smaller subsets on constrained devices.

## Dependencies and verification

No runtime CDN or server conversion. The app dynamically loads formats/ui.js. Local file bytes, names, worksheet names, schema and contents stay outside telemetry. The existing page analytics, generic cleaning actions and static asset requests remain. Asset requests can reveal adapter use. Existing CSV parsing and engine modules are unchanged. Production build copies the vendored modules. Static size increased from 1,802,516 to 2,004,652 bytes across 51 files. Excel and Parquet bundles are 42,441 and 121,946 bytes respectively. Browser tests check that sample cleaning loads neither.

To rebuild the two generated modules in a disposable directory, use the following commands and compare the outputs with formats/vendor. Keep the MIT notices for fflate, xmlchars and both hyparquet packages, and the ISC notice from saxes v6.0.0 alongside the bundles.

```sh
npm install --ignore-scripts --save-exact esbuild@0.28.2 fflate@0.8.4 saxes@6.0.0 xmlchars@2.2.0 hyparquet@1.35.4 hyparquet-writer@0.18.13
echo 'export {zipSync,unzipSync} from "fflate";export {SaxesParser} from "saxes"' | node_modules/.bin/esbuild --bundle --format=esm --minify --outfile=excel.js
echo 'export {parquetMetadata,parquetReadObjects} from "hyparquet";export {parquetWriteBuffer} from "hyparquet-writer"' | node_modules/.bin/esbuild --bundle --format=esm --minify --outfile=parquet.js
sha256sum excel.js parquet.js
```

- excel.js `4e1817da666ccf0595baba246c463643cea80d0463f69e73f5e217b0d27a8111`
- parquet.js `e6c18b6260a05dfd758a0c056730f79023e5b0b4f84904503183f14e0bf3ecb6`

From the repository root run npm run build, npm test and node scripts/benchmark_formats.mjs. Run python3 scripts/formats_smoke.py with Playwright, Chromium and AXE_PATH pointing at axe.min.js. Local Chromium at 1280 and 320 CSS pixels exercised lazy loading, invalid input recovery, downloads, sheet selection, typed preview, both conversion paths, protected CSV, privacy and axe. A separate openpyxl 3.1.5 check opened a two-sheet sample and read the exported text cells. No native Excel, independent Parquet reader, Firefox, Safari, screen reader or live production verification. Requires modern module workers, BigInt and String.isWellFormed.

### Local adapter benchmarks

Node 24.22.3 on Linux Intel Xeon Platinum 8573C, four CPU quota and 32 GiB container. Median of three fresh processes per format, each writing then reading 10,000 rows of string IDs, multilingual labels, booleans and nullable amount strings. Row equality checked each time. Includes worksheet discovery, excludes module startup, UI, file picker and disk I/O. Peak RSS covers the whole process through both operations including fixture and runtime. These are synthetic adapter results, not browser latency guarantees.

|Format|Bytes|Write ms|Read ms|Peak RSS MiB|
|---|---:|---:|---:|---:|
|JSON|698791|77|100|63|
|JSONL|698790|43|83|63|
|XLSX|202240|148|340|74|
|Parquet|126559|66|44|65|
