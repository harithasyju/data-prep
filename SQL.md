# Local SQL workbench

Open **SQL workbench** from the start screen or sidebar. Name a table before choosing each file. Alternatively, load the current cleaning session explicitly. This replays approved steps against the original File in a separate worker, leaving previews, undo and redo alone. Reopening starts fresh. Use the displayed schema and an example or run your own query with Ctrl/Command + Enter.

For example, load orders with customer_id and amount, and customers with id and region. Check that customer IDs are unique first. Multiple matches multiply rows and an inner join drops unmatched orders.

```sql
SELECT c.region, COUNT(*) AS orders, SUM(CAST(o.amount AS REAL)) AS revenue
FROM orders AS o JOIN customers AS c ON o.customer_id = c.id
WHERE o.amount IS NOT NULL
GROUP BY c.region
ORDER BY revenue DESC, c.region
```

## Interpretation

- Strict UTF-8 CSV, TSV or TXT uses the cleaning parser's delimiter detection, header handling, blank-line skipping and short-row padding. Check the resulting schema. Duplicate names including case collisions get numbered suffixes. Double quote identifiers, doubling embedded quotes. Use single quotes for strings.
- Columns have TEXT affinity to keep IDs, leading zeros and dates intact. Empty fields (even quoted) become SQL NULL. Literal NA stays text. COUNT(column) excludes NULLs. Ordering text is lexical. Check malformed inputs before casting as SQLite can convert invalid numbers to zero or accept numeric prefixes. REAL uses binary floating point. Signed 64-bit INTEGER results are rendered as decimal strings without rounding through JS Number. Arithmetic can overflow or promote to REAL. Dates have no automatic timezone conversion on import.
- Types reflect observed values across retained rows, including NULL, or unknown for no rows. Worker milliseconds cover preparation and fetching, excluding import and rendering. Use an explicit ORDER BY with tie breakers for reproducible subsets.
- Export includes all retained pages only. Limit warnings mean more rows existed. UTF-8 BOM, comma-separated, CRLF, doubled quotes and the existing spreadsheet protection apply to headers and values. Formula-like prefixes receive an apostrophe except signed numbers. NULL and empty strings both export blank. Spreadsheet programs can still reinterpret dates or long numbers. Import sensitive columns explicitly as text.

## Boundaries and recovery

The dialog loads via dynamic import. Adding a table starts a module worker and same-origin SQLite WASM. SQLite suits bounded relational queries with an engine authorizer and small single-threaded distribution. No CDN, remote execution, persistent database or cross-origin isolation requirement. The worker disables optional persistent VFS support, uses an in-memory database and memory temp storage. Files and operation lists cross the worker boundary instead of copying the cleaning grid. Only schema, status, paged results and requested export blobs return. The dialog keeps 15 successful queries in memory. Closing terminates the worker and discards the session. Downloads remain on disk. Existing page analytics and static asset requests remain visible to the host. SQL emits no analytics events. Avoid sensitive queries on devices with untrusted extensions.

Import quotes identifiers and binds values inside transactions. Dynamic content uses DOM text. The editor accepts one SELECT or WITH statement, with semicolons allowed only at the end, even inside literals. Leading comments and placeholders are unsupported. This syntax filter is for usability. SQLite query_only, trusted_schema off, statement read-only inspection and a default-deny SQLite authorizer restrict execution. Only SELECT, reads of imported tables and allowlisted functions (see sql/engine.js) are authorized. Writes, ATTACH, extension loading, arbitrary PRAGMAs and recursive authorizer actions are denied. BLOB outputs are unsupported. Run trusted SQL only. A worker shares the site's origin and cannot protect against engine vulnerabilities or all resource exhaustion.

- Combined maximum of four tables, 15 MiB source bytes, 100,000 rows and two million cells. Each file supports 150 columns and headers up to 256 characters. Parsing and replay can allocate full intermediate grids before the combined cell check.
- SQL up to 16,000 UTF-16 units. SQLite limits include a 128 MiB heap ceiling, 1 MiB length limit including encoded rows, 60 expression depth and 50,000 compiled instructions. These do not bound JS, WASM overhead or runtime work. Sorts and joins may scan far more rows than displayed.
- Fetch stops at 10,000 rows, 100,000 cells or two million text units, whichever comes first. Values over 16,384 units are rejected. Pages contain 25 rows. Narrow your selection or aggregate to reduce memory.
- Cancel, worker failure and timeout discard the worker. Retry to rebuild accepted tables from retained files. Reselect failed additions. The UI gives imports 30 seconds and other tasks 10 seconds including any recovery. Background throttling may delay termination. Smaller inputs may be necessary on phones. Query syntax errors normally allow immediate retry.

## Distribution and verification

The build copies sql/ unchanged. From npm pack @sqlite.org/sqlite-wasm@3.55.0-build1 take the matching dist module, sqlite3.wasm and package LICENSE.md. SQLite is public domain, wrapper Apache 2.0, with additional notices retained in the module. Review changes to the generated initializer export and permissions before updating pins and SHA-256 tests. No runtime npm install. Static build grew from 183,167 to 1,802,516 bytes (32 to 38 files). WASM is 909,466 bytes and module 674,353, each below the 25 MiB Workers static asset limit. Local Wrangler 4.177.0 served application/wasm and text/javascript and Chromium ran the worker. Production was not tested. Restrictive CSPs must allow same-origin module workers and WASM compilation. Requires modern WebAssembly, BigInt, module workers and native dialog support.

Run from the repository root with Python Playwright and system Chromium. Set AXE_PATH to a local axe.min.js for automated accessibility checks.

```sh
npm run build
npm test
python3 -B scripts/sql_smoke.py
python3 -B scripts/benchmark_sql.py
```

Local results on Debian 13, AMD EPYC 9V45, four CPU quota, 32 GiB container, Chromium 156.0.8078.79. All 74 Node tests and launch, UX, cleaning, comparison and reliability browser suites passed. SQL smoke covered lazy loading, cleaned import and undo, joins, malformed input, denied SQL, integer precision, export, cancellation and failed WASM retry at 1280 and 320 CSS pixels. Keyboard checks and axe-core 4.14.1 scans found no violations in tested SQL states. Firefox, Safari, Edge, physical phones and screen readers remain unverified.

Medians across three fresh Chromium launches per size. Synthetic sales with quoted text plus 100 lookup rows. Each query shows wall time / worker time in ms. Gap columns give median maximum main-thread 10 ms timer intervals during import, join and sort including 50 ms observation. Wall times include Playwright controls and polling.

|Total rows|Input bytes|Open + import ms|Grouped join ms|Ordered query ms|Gaps ms|Peak RSS MiB|
|---:|---:|---:|---:|---:|---|---:|
|10,000|254211|454|69 / 11|127 / 87|31 / 24 / 20|698|
|100,000|2755001|1565|116 / 53|221 / 96|221 / 20 / 21|967|

Join counts and ordered result caps are asserted. Startup can still cause visible pauses. Sampled browser process RSS includes browser overhead and can double-count shared memory or miss short peaks. These measurements cover local synthetic data only.
