# Local workflows v1

Open **Workflows** on the start screen or sidebar. Choose a local CSV, TSV or TXT file. The builder starts with import, profile and export. Append a cleaning operation and select the field or case mode. Use Move up, Move down and Remove to adjust the order. Append an existing [DataPrep contract](REPRODUCIBILITY.md) to check the rows at that position. Expand it to inspect rule parameters. Replace a contract by removing it and adding another. Put validation last before export if final output must pass.

**Check and preview** runs the plan on a separate copy. Inspect row counts, rule denominators, warnings and up to two examples per change. Empty checks can pass without testing any values. Review and confirm the changes to enable a protected CSV download. Summary and definition downloads are separate. Editing invalidates the preview. Cancel stops the worker. Retry with the source still selected or select another file. Closing clears the session. There is no write-back to cleaning, including on success.

Try [the sample definition](tests/workflow/plan.json) with [its input](tests/workflow/input.csv). Three rows become two after trimming and exact deduplication. The final gate checks both remaining IDs for uniqueness and labels for missing values. A literal formula-like label gains an apostrophe on export. Compare [the expected summary](tests/workflow/summary.json). Change one repeated label to a different name and replay to see the uniqueness failure block export.

## Portable definition and compatibility

Use Save workflow to keep the plan, then Load workflow v1 and select a matching source to replay. Loading alone runs no transformations. The definition contains field names and contract parameters, which may be sensitive. It excludes files, samples and paths. Review before sharing. Unknown versions, extra keys, repeated JSON keys, unsafe integer bounds and noncanonical JSON numbers are rejected. Use the numeric spelling emitted by JSON.stringify. Definitions and separately loaded contracts must be UTF-8 JSON up to 65,536 bytes each, including the combined saved plan.

The top-level object has exactly kind `dataprep-workflow`, version 1, schema and steps. Schema is an ordered array of unique `{name,inferred}` fields. Each name has 1–256 UTF-16 units with no surrounding whitespace or NUL. A literal star is reserved. The import uses existing CSV delimiter detection, normalized headers, blank-row handling and padding. The profile labels number, date and text describe patterns in nonmissing cells. All-missing fields classify as text. Any change in ordered names or these estimates blocks replay. Check the input before choosing New plan from source. Matching estimates cannot establish semantic compatibility.

Each step has exactly id, after, kind and params. IDs match `^[a-z][a-z0-9_-]{0,31}$` and are unique. The first after is null and every subsequent after names the immediately preceding ID. The editor rewires dependencies when moving stages. No branches, implicit sorting, cycles, expressions or user code. The input and output schema for every interior step is the same ordered array of **string** fields. Inferred labels are preconditions only. The workflow never casts values. A stage that would change headers or column count requires a future version.

|Kind|Parameters|Input → output|
|---|---|---|
|import, first only|{"format":"csv"}|Local delimited UTF-8 bytes → string table|
|profile|{}|Same table plus missing cells and duplicate row counts|
|clean|One supported v1 pipeline operation|Same headers, edited values or filtered rows|
|validate|Complete nonempty dataprep-contract v1|Same table on success, stop at first failed rule otherwise|
|export, last only|{"format":"csv"}|String table → spreadsheet-protected CSV and local run summary|

Clean supports removeDuplicates with type alone, trimWhitespace and dropMissing with column (star includes all fields), and standardizeCase with one named column and mode upper, lower or title. The shared operation engine retains the first exact duplicate. Missing includes blank, NA, N/A, null and undefined text ignoring case. All contract columns must exist. Validation follows browser contract semantics including JS numeric bounds, missing-value skipping and checked denominators. Avoid numeric range checks for precision-sensitive identifiers. Use exact allowed strings when appropriate.

## Boundaries and architecture

- For Excel, JSON, JSONL, Parquet or an approved cleaning snapshot, use [Data formats](INTERCHANGE.md) and **Open in workflows** after reviewing the text conversion. This handoff uses the existing verified CSV bridge. Null, absent and empty collapse to blanks, nested objects become text and numeric tokens stay text. Source sheet selection and flattening are manual and outside the saved plan. Repeat them before replay. Typed exports remain in Data formats.
- SQLite authorizes queries in its own database session. Comparison needs a second source, explicit keys and schema decisions. Neither belongs to a single-table v1 plan. Use those tools independently and review any exported CSV for spreadsheet escaping. The Python CLI and CI Action accept their existing contracts and pipelines only.
- The editor is dynamically imported. Each inspection or preview starts a fresh module worker with a File and optional definition. Preflight checks the definition and source before staging edits. The worker reuses profileData, pipeline validation, stageOperation, describeChange, readContract, validateRules and serializeCSV. It keeps the initial and latest tables with shared unchanged rows. Only a successful run returns a Blob, bounded examples and counts. Cancellation, timeout and worker errors discard intermediate data. A stale worker cannot publish to a newer run. No workflow events, persistence, network execution or new analytics. Static module requests remain visible to the host.
- Limits are 5,000,000 input bytes, 20,000 records, 100 fields, 200,000 cells, 2–24 stages, 100 combined rules, 15,000,000 output bytes and a 30-second UI watchdog per worker. Whole-file parsing and serialization can allocate before shape and output checks. Hashing allocates temporary JSON and encoded bytes. Sorting is unnecessary. Most stages scan the table once, uniqueness uses sets, and each rule can scan its column. Memory scales with source, intermediate rows, unique values and output. Limits are workload guards, not a guaranteed memory bound.
- Run summaries contain IDs, operation and rule kinds, counts, limits and logical SHA-256 fingerprints via Web Crypto when available. Hash UTF-8 JSON.stringify of the recursively key-sorted definition, the ordered {columns,rows} before and after, and the CSV **string serialized as JSON** respectively. These are logical representations, not raw file digests. Array and row order matter. Without subtle crypto the engine returns an unavailable marker. No samples or filenames enter the summary. IDs and hashes can disclose information. Results are self-generated evidence and do not establish real-world correctness.

## Reproduction and measurements

Run npm run build and npm test. Run python3 scripts/workflow_smoke.py with Python Playwright, Chromium and AXE_PATH pointing to a local axe.min.js. Tests cover definition and schema failures, cancellation, replay, preview invalidation, protected downloads, JSON conversion, keyboard controls and cleaning isolation. Automated scans do not establish WCAG compliance. Firefox, Safari, Edge, assistive technology, physical phones and live production remain unverified.

Run node scripts/benchmark_workflows.mjs five times. Node 24.22.3 on Linux Intel Xeon Platinum 8573C, four CPU quota, 32 GiB container. Each process runs 10k then 20k synthetic UTF-8 rows with paired IDs and whitespace variations in accented labels. Timings cover in-memory file decoding, preflight, profile, trim, deduplication, two contract rules, CSV generation and hashing. The script checks final row counts. Module loading, rendering, worker startup and downloads are excluded. RSS is the cumulative process high-water mark including runtime and fixture, not browser heap.

|Rows|Input bytes|Output rows|Median ms|Range ms|Median peak RSS MiB|
|---:|---:|---:|---:|---:|---:|
|10,000|160568|5000|151.8|135.9–257.4|56|
|20,000|325568|10000|236.5|183.3–499.4|83|

Built static files total 2,028,810 bytes across 54 files, up from 2,004,652 over 51. Three lazy workflow modules total 22,847 bytes. No new runtime dependencies.

Local verification passed 87 Node tests and eight Chromium 156.0.8078.79 suites covering launch, UX, cleaning, comparison, reliability, SQL, interchange and workflows. Workflow smoke used 1280 and 320 CSS pixels with axe-core 4.14.1. CLI packaging, cross-language fixtures, installed-wheel tests (12 each on Python 3.12 and 3.13), seven CI Action tests, Ruff and mypy passed.
