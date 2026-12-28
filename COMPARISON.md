# Phase 4 · Dataset comparison

Choose **Compare two datasets** on the landing page or **Compare datasets** in the cleaning workspace. Load the previous and current files and select **Inspect headers**. The comparison is separate from the active cleaning session. Closing it terminates the worker and discards its state. It never commits a repair.

## Inputs and matching

- Each file must be UTF-8 CSV, TSV or TXT up to 15 MiB, 100,000 data records and 150 columns. The existing parser detects separators, disambiguates repeated and blank headers, pads short records and skips empty records. Record numbers are one-based after parsing. A header-only table is valid. Empty files, invalid UTF-8, malformed quoting and over-wide rows are rejected.
- Review the parsed headers, especially generated suffixes. Common names align exactly. For removed and added names, a single possible pair or equal spelling after lowercasing and removing spaces, underscores and hyphens produces a suggestion. The default keeps fields separate. Explicitly selecting a destination confirms a one-to-one mapping. Nothing infers identity from cell similarity. Reordered columns compare relative positions of aligned fields only.
- Choose one or more aligned fields. With no common fields, confirm a valid rename first. The engine serializes the ordered array of raw key strings as JSON, avoiding delimiter collisions. All components must be populated. Blank, NA, N/A, null and undefined after trimming and case folding are missing markers, even when intended as literal codes. All other values compare exactly, including whitespace, case and leading zeroes.
- Each side indexes keys to a unique row offset or duplicate sentinel. A missing key or every member of a duplicate group is unresolved. A unique row facing a duplicate group is ambiguous. These rows are listed separately and never counted as additions or removals. Each source record appears once, either singly or in one pair. Only unique keys absent on the other side count as added or removed. Editing a key can therefore produce a removal and addition.
- Matched rows compare aligned strings only. Added or removed fields are schema changes and visible in the detail view. Unchanged means equal on aligned fields, even if the only shared column is the key. A rank change compares positions among unique matches after excluding unmatched rows. Adding an unrelated row does not flag subsequent rows as moved. A swap may flag both participants. Rank changes can coexist with edits and do not identify who moved a row.
- Results follow previous record order and then unpaired current records. Search is case-insensitive substring matching across cell values on either side. Combine it with the status filter. Pages show ten entries, with one-sided rows left unpaired. A dash denotes absence and quoted strings preserve empty values.

## Quality and exports

The optional version 1 contract (15 MiB max) overrides the active workspace rules for this comparison only. Otherwise the landing page starts without rules. Validation uses exact source names on each side, independent of confirmed comparison mappings. A missing header deactivates cell checks and fails a required-column check. See [contract rules](REPRODUCIBILITY.md).

Missing cells use all cells as denominator. Duplicate rows count repeats after the first over all records, using the entire native row. Rules with failures are divided by active rules. Each rule also shows failures over eligible checks. Positive differences in percentage points flag increased rates. Empty denominators have no rate. Confirm schema and population changes before treating an increase as a regression. None of these measures establish data accuracy.

- **Change report** and **JSON summary** cover both full datasets, regardless of filters. They include headers, key settings, confirmed mappings, counts, rule outcomes and fingerprints. They omit filenames, sample values and rule parameters. JSON version 1 uses zero-based field offsets in schema pairs. The edits array follows pair order. Key issue counts follow previous then current order.
- **Filtered CSV** exports all filtered changes and unresolved rows across pages. Modified pairs produce one line per edited aligned field. Other entries use record numbers and status without raw rows. Unchanged pairs with stable rank are skipped. The existing protected serializer prefixes formula-like values and field names. Treat untrusted spreadsheet data cautiously. Limits are 200,000 output records and 32 Mi UTF-16 code units of cell content before escaping. Narrow the filter if either limit is exceeded.
- Keep the inputs and contract separately. SHA-256 covers UTF-8 compact JSON of the parsed columns and rows in that order and the normalized contract, following Phase 3. Web Crypto may be unavailable outside secure contexts. Fingerprints identify logical inputs including ordering. They do not certify correctness. Headers, hashes, counts and CSV edits can be sensitive. Review downloads before sharing.
- No new analytics events, storage or external services. The browser worker receives files locally. It parses, hashes, validates, matches, filters and serializes results. The UI receives schema, summaries, requested record pages and requested exports. Closing stops processing. Modern module workers are required.

## Cost and limitations

For N total records, C maximum columns, K key fields and R rules, expected matching time with hash maps is O(NK + NC) for bounded-size cells. Schema alignment takes O(C²) with at most 150 columns per input. Validation scans up to O(NR) plus allowed-set construction. Exact duplicate checks and fingerprints also read the full inputs. Variable-length text adds serialization, hashing and comparison costs. A search scans up to all cell text. The index and entries take O(NK + N) space plus the input tables, distinct-row strings, validation sets, rule metadata and transient JSON/hash buffers. Diff cells are recomputed on demand. Exports add memory proportional to output. Decoded strings and padded rows can use much more memory than the files. Wide tables and very long fields can still slow rendering or exhaust memory.

## Verification and measured results

After regenerating the engine as described in README, run from the repository root with Node 22+ and Python Playwright with Chromium.

```sh
npm run build
npm test
python3 scripts/smoke.py
python3 scripts/compare_smoke.py
node --expose-gc scripts/benchmark-comparison.mjs
```

Linux x64, Node 24.22.3. Each size has one warmup and five measured iterations with GC before each iteration. The deterministic five-column fixtures use a two-column key, 10% replacements, reversed matched order, edits to one in five matches and two validation rules. Times are independent medians in milliseconds. Comparison includes schema alignment, indexing, field comparisons, order detection, quality checks and SHA-256. File I/O, worker messaging, browser rendering, search and downloads are excluded.

| Rows per file | Previous / current bytes | Parse both | Compare | End to end in Node |
| ---: | ---: | ---: | ---: | ---: |
| 10,000 | 265,616 / 264,266 | 8.70 | 32.55 | 39.99 |
| 100,000 | 2,855,816 / 2,842,426 | 57.70 | 271.54 | 328.15 |

Strict TypeScript, static build, 54 Node tests and both Chromium smoke tests passed. Tests include mixed duplicate cardinalities, missing keys, composite collisions, drift and confirmed renames, order changes, independent fingerprint checks, hostile cell rendering, protected downloads, malformed files, contract regressions, search, pagination, narrow layout and retained cleaning history. Other browser engines and spreadsheet applications were not tested.
