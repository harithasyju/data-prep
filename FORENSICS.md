# Phase 2 · Data forensics and repair previews

Open a file or sample and choose **Data forensics**. Add or remove rules for a column. Use the cleaning tools or import a version 1 recipe under History. Review the proposed changes, then choose **Approve and apply**, Cancel or Escape. Review also covers a single operation. Undo and redo still work per approved step.

## Interpreting the report

- Populated percentage is 100 times populated cells divided by all cells. An empty table has no percentage. After trimming, blanks and case-insensitive NA, N/A, null and undefined count as missing. Literal codes can match this convention.
- Exact duplicates count repeats after the first matching row across all fields, preserving case and spacing. Distinct rows equal total rows minus those repeats. Repetition can be legitimate.
- Info highlights markers and whitespace, including non-breaking spaces and certain invisible formatting characters. These can be meaningful. Trim only removes outer JavaScript whitespace.
- Review highlights patterns worth inspecting. Mixed types count all populated cells in columns containing multiple categories (signed decimal, numeric date shape, other text). Mixed dates count all date-shaped entries when separators or four-digit year positions differ. No locale, day/month order or intended schema is inferred. Impossible ISO calendar dates are flagged separately. The simple email check uses email-like headers or values containing @. It can miss errors or flag unusual valid addresses.
- Rule violations reflect user-selected constraints. Required uses the missing markers above. Other rules skip missing cells and check raw values. Unique counts exact repeats after the first. Decimal requires digits, optional sign and optional fractional digits. ISO requires a valid YYYY-MM-DD date. Simple email checks syntax with a dotted domain, without network lookups. Counts overlap. Neither passing checks nor high completeness establishes accuracy.
- Rules are advisory and scoped to the current dataset. They use exact header names, become inactive if that header disappears and reactivate if it returns. They are separate from recipe JSON and undo history. Loading another dataset clears them.

## Safety and limits

The local engine stages the whole recipe before showing a modal. Approval commits that staged result only if data and rules are still current. A failed step, cancellation or stale preview commits nothing. No new telemetry is emitted. Existing operation counters fire after approval. No files, values, rule settings or examples are sent by the review code.

Record numbers start at one after parsing, relative to each step. Affected counts are per step, so a record may appear more than once across steps. Renaming affects the header for all records. Filter comparisons depend on retained row identity and order. Findings show up to three examples and previews show up to five edits per step, with long values shortened. Review totals cover all records. Deleting records can lower failure counts without correcting underlying values. History retains at most 30 undo steps. Keep the source file.

Processing is synchronous. Large or wide files and long recipes can use substantial memory and pause the UI. The preview includes before and after scans. No performance guarantee is implied.

## Reproduction and results

Run the TypeScript regeneration command in README after source edits. Then run from the repository root.

```sh
npm run build
npm test
python3 scripts/smoke.py
node --expose-gc scripts/benchmark-forensics.mjs
node --expose-gc scripts/benchmark.mjs
```

Strict TypeScript and production build passed. All 35 Node tests passed with no skips. Chromium smoke passed, including cancellation, an imported recipe, approval, undo/redo, event interception and a 390 × 844 deletion dialog check. Other browser engines were not tested.

Linux x64, Node 24.22.3. Medians in milliseconds from five measured iterations after one warmup, GC before timing. The five-column deterministic fixture has 10% duplicate rows, padded names, missing amounts, email anomalies and two date formats. Three rules check ID uniqueness, email syntax and required amounts. Preview includes trimming, deduplication, diffing and both scans. Input generation, DOM rendering and I/O are excluded.

| Rows | Scan | Two-step preview |
| ---: | ---: | ---: |
| 10,000 | 20.21 | 44.25 |
| 100,000 | 168.18 | 385.69 |

The separate foundation benchmark (different fixture and operations, no review UI) measured 26.89 ms and 239.56 ms total respectively. Host load affects both measurements.
