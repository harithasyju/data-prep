# Phase 3 · Pipelines, contracts and quality reports

## Reuse a workflow

1. Load a dataset and approve cleaning steps as usual. In **History**, select **Save pipeline**. Keep the JSON private because headers and operation parameters (including replacements) can be sensitive.
2. In **Data forensics**, add rules and **Save contract**. Share the contract separately when appropriate. It contains actual headers, allowed values and limits.
3. On the next dataset, **Import contract** in Data forensics. Inspect failures and inactive checks before replacing the current rules. An empty contract clears rules only after approval. Rules are reevaluated on edits and undo/redo. Loading another dataset resets rules.
4. In History, **Import pipeline** and review every step. The pipeline uses the current dataset and current rules, even if earlier steps have already run. Approval appends to history. Cancellation, invalid operations or a stale preview do not commit changes or send transformation events.
5. Select **Download quality report** in History. Both snapshots are assessed under the same current contract. The report follows the active undo/redo timeline. Store the original file, pipeline and contract separately for reproduction.

## Portable JSON formats

A pipeline stores the original parsed headers and all currently approved operations, including earlier manual edits. Example:

```json
{
  "kind": "dataprep-pipeline",
  "version": 1,
  "columns": ["id", "region", "amount"],
  "operations": [
    {"type": "trimWhitespace", "column": "*"},
    {"type": "removeDuplicates"},
    {"type": "renameColumn", "column": "amount", "value": "total"}
  ]
}
```

Header comparison uses exact parsed names after the CSV parser's trimming, blank-name generation and disambiguation. Reordering is allowed and disclosed because operations match names. Missing and extra headers block execution, including wildcard operations. A missing name alongside an unexpected name suggests a possible rename. Verify it and use an explicit rename step before retrying. The app never guesses mappings. A name match cannot establish semantic or type compatibility. Use a contract for those checks. Renaming or dropping a column inside the pipeline affects subsequent steps. Before processing rows, the importer walks the steps in order and reports references to removed or renamed headers with step numbers. Data-dependent checks such as mean fills still run during atomic preview.

Use **Apply recipe** for existing untyped version 1 recipe JSON. Pipelines require **Import pipeline** so that their schema check cannot be accidentally skipped. Pipeline v1 supports the eight existing cleaning operations, 1–100 steps and 1–150 unique input headers. Manual histories can be longer, but cannot be saved as one pipeline beyond that limit. The prior 30-step undo limit remains. Portable files use UTF-8 JSON and a 15 MiB import/export limit. Unsupported versions and unrecognized fields are rejected.

A contract is independent of the pipeline. Example:

```json
{
  "kind": "dataprep-contract",
  "version": 1,
  "rules": [
    {"column": "id", "kind": "present"},
    {"column": "id", "kind": "required"},
    {"column": "id", "kind": "integer"},
    {"column": "id", "kind": "unique"},
    {"column": "region", "kind": "allowed", "values": ["east", "west"]},
    {"column": "amount", "kind": "range", "min": 0, "max": 500}
  ]
}
```

- Up to 1,500 rules. Each rule checks one exact header. Multiple constraints on a column are evaluated independently. Rule violations are advisory and separate from heuristic observations.
- **Required column** (`present`) checks one header even on empty tables. Other checks become inactive when the header is absent. A rename can deactivate a rule or make another one active. Add presence rules for required headers.
- **Required** (`required`) checks non-null values using the existing missing markers, including blanks and case-insensitive NA, N/A, null and undefined. Other cell rules skip these markers. **Unique** counts exact repeats after the first.
- **Allowed values** takes a nonempty JSON array of strings. Comparison is exact. Type checks include `integer`, `number` (decimal), `boolean` (true or false ignoring case), `date` (ISO calendar date) and `email` (simple syntax). Values are checked without implicit trimming or coercion to other CSV types.
- **Numeric range** accepts one or both finite inclusive bounds. It checks decimal syntax before comparing JavaScript numbers. Avoid relying on floating-point limits for high-precision financial values or very large integers.

## Evidence and privacy

The plain-text report is self-generated processing evidence, not independent certification. It omits filenames, raw headers, examples, operation parameters and allowed lists. One-based rule numbers identify rules in the current contract. Column positions are local to each snapshot. Counts can overlap across steps, observations and constraints. Heuristic counts use all cells as the denominator except exact duplicates, which use rows. A lower failure count after deletion does not guarantee improvement.

Where Web Crypto is available, SHA-256 is computed over UTF-8 bytes of compact JavaScript JSON.stringify output without a BOM or final newline. To reproduce the four digests, use the following inputs in order.

1. Original parsed dataset as an object with keys `columns`, then `rows`.
2. Current dataset using the same structure, before spreadsheet export escaping.
3. The normalized contract returned by readContract, including an empty rules array if appropriate. Allowed values are deduplicated in insertion order.
4. The active ordered operations array, as in the exported pipeline. Object key order matters.

These are logical fingerprints. CSV quoting, line endings and discarded blank lines can differ without changing parsed data. A hash cannot authenticate the author. In contexts without Web Crypto, the report explicitly marks hashes unavailable. Counts and fingerprints can still reveal information about small or known datasets. Review before sharing. The application processes the files locally and adds no telemetry fields or backend endpoints.

## Verification and performance

Run after regenerating JS from TypeScript using the README command.

```sh
npm run build
npm test
python3 scripts/smoke.py
node --expose-gc scripts/benchmark-portable.mjs
```

Strict TypeScript, static build, 45 Node tests and Chromium smoke passed. Independent Node crypto and Python hashlib checks verified report digests. Browser tests cover cancelled and approved reuse, mismatched headers, invalid contract versions and reports across undo/redo. Other browser engines were not tested.

Linux x64, Node 24.22.3. Median milliseconds over five timed runs after one warmup, with GC before each run. Five columns, 10% duplicate rows, padded names, missing and out-of-range amounts, six rules. Preview includes header checks, trim, deduplication, change summaries and both forensic scans. Report includes both scans and four hashes. Each column is measured separately. Input generation, parsing, DOM rendering and downloads are excluded.

| Rows | Validate contract | Preview pipeline | Generate report |
| ---: | ---: | ---: | ---: |
| 10,000 | 7.28 | 46.65 | 43.44 |
| 100,000 | 74.42 | 524.38 | 476.46 |

Scans and JSON serialization run on the main thread and can pause the UI. Hashing needs temporary buffers. Wide tables, many rules and long histories can substantially increase latency and memory use.
