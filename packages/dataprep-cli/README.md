# DataPrep Studio CLI

An independent Python 3.11+ command-line tool for DataPrep Studio contracts and pipelines. CSV processing is local. The runtime uses only the Python standard library. There is no network client, browser dependency, analytics, database or upload step.

## Install and try

From the repository root, in a POSIX shell, install into a fresh environment.

```sh
cd packages/dataprep-cli
python3 -m venv .venv
. .venv/bin/activate
python -m pip install .
dataprep --help
```

Use the synthetic fixture to test a real workflow. Validation intentionally exits 1 because the example includes duplicates, an invalid date and an absent required column.

```sh
dataprep validate fixtures/example.csv --contract fixtures/contract.json
dataprep report fixtures/example.csv --contract fixtures/contract.json \
  --pipeline fixtures/pipeline.json -o review.json
cat review.json
dataprep apply fixtures/example.csv --pipeline fixtures/pipeline.json -o cleaned.csv
dataprep report cleaned.csv
```

For your own files, export a contract from Validation and a pipeline from History in DataPrep Studio. Use `--delimiter tab` for TSV, or choose `comma` (default), `pipe` or `semicolon`. Check the header and counts first. There is no delimiter guessing.

* `validate INPUT --contract CONTRACT [-o JSON]` evaluates rules on the input. Inspect each rule's active flag and checked count. A contract without a present rule can leave a missing column unchecked.
* `report INPUT [--contract CONTRACT] [--pipeline PLAN] [-o JSON]` produces aggregate evidence. With a pipeline it simulates each step and compares before and after under the same rules. It never writes a CSV.
* `apply INPUT --pipeline PLAN -o OUTPUT` runs the plan and requests publication of a separate, spreadsheet-protected CSV. This command is explicit approval. Review first and keep inputs unchanged between invocations. This tool does not lock inputs or provide interactive undo.
* JSON goes to stdout unless `-o` is given. Use `-o` instead of shell redirection for safe publication. Shell redirection can truncate a file before the program starts. Existing outputs require `--force`. Inputs cannot be output targets.

| Exit | Meaning |
|---|---|
| 0 | Completed. For validate, no checked rule failed. Reports can contain failures. |
| 1 | Validation completed with failures. The requested JSON is still produced. |
| 2 | Usage, input, schema, limit, unsupported operation or target conflict |
| 3 | Filesystem or publication error |
| 130 | Interrupted with Ctrl+C |

## Compatibility

**Configuration.** Use UTF-8 JSON with integer version 1 and kind `dataprep-contract` or `dataprep-pipeline`. The fixtures show the complete envelopes. Unknown fields, duplicate JSON keys, invalid types, nonfinite bounds and future versions fail closed. Bare recipe JSON lacks an input schema and is rejected. Up to 1,500 rules or 1–100 pipeline steps. Configuration strings must be valid Unicode without NUL. Each configuration file and CSV input must be a regular file up to 15 MiB.

**Contracts.** All ten v1 rules are supported. The present rule checks the header once. Other rules for absent columns are inactive. Required checks every cell. Other value checks skip blanks, NA, N/A, null and undefined after ECMAScript trimming and case folding. Unique counts exact repeats after the first populated value. Allowed compares exact strings. Email uses the browser's simple syntax check. Date requires a calendar-valid YYYY-MM-DD. Boolean accepts true/false ignoring case. Integer and number use signed ASCII decimal syntax without exponents or padding. Range uses inclusive finite IEEE-754 binary64 comparisons like JavaScript. For example 9007199254740993 compares equal to 9007199254740992 as a number. No numeric conversion occurs in CSV serialization or exact matching. Do not use range for exact large identifiers or financial rounding.

**Pipelines.** The expected header set must match exactly. Reordering is accepted. Steps resolve names against the evolving schema, including renames and deletions. No inferred renames. Supported operations are removeDuplicates (first exact row survives), trimWhitespace, dropMissing, renameColumn, dropColumn, literal findReplace, fillMissing with strategy custom, and standardizeCase with lower, upper or title on ASCII values. Missing markers are left alone by case changes. Version 1 reserves * for all columns in trimWhitespace and dropMissing, even if a header is literally *. Mean and median fills, non-ASCII case changes and unknown operations are rejected. This avoids unverified JavaScript rounding or Unicode case differences.

**CSV.** Strict UTF-8 with optional BOM, double-quoted fields, doubled quotes and embedded line endings. The first record is the header. Names are trimmed, generated for blanks and disambiguated by suffix. Empty or whitespace-only single unquoted headers are rejected. Short rows are padded, overwide rows and malformed quotes fail. Blank lines and unquoted delimiter-only filler rows are skipped. Explicit quoted empty records survive. At most 150 columns and 100,000 retained data rows. The additional CLI record cap is 1,048,576 Unicode characters including physical line endings and quoting. Output is always comma-separated UTF-8 with BOM, CRLF records and protected headers and values. The exporter quotes alternate delimiters in headers and the first field of entirely empty rows. Formula-like prefixes including certain controls and full-width characters receive a leading apostrophe. Signed decimal numbers remain numeric. There is no raw mode. Spreadsheet import behavior varies. Open untrusted inputs as text.

**Report.** The independent dataprep-cli-quality v1 JSON format intentionally differs from the browser text report. Rules use one-based positions in the supplied contract. Each snapshot reports row, column and cell totals, missing cells, exact repeats, rule denominators and a SHA-256 over compact UTF-8 JSON of the parsed columns and rows in order. Pipeline step counts include entered, kept and affected records. The after snapshot precedes spreadsheet protection. A reopened protected export can therefore have a different fingerprint. Reports omit filenames, headers, values and rule arguments, heuristic findings and browser session history. Hashes can enable linking or guessing known datasets. Treat evidence as potentially sensitive and self-generated.

## Architecture and safety limits

* files.py frames one logical CSV record at a time. config.py validates closed JSON schemas. pipeline.py compiles schema changes before output and streams each row through ordered steps. quality.py incrementally hashes snapshots and accumulates rule counts. cli.py orchestrates the three commands.
* Row-local application uses space proportional to the record, schema, configuration and plan. Exact deduplication retains distinct tuples per deduplication step. Reports and validation store distinct tuples and per-column uniqueness sets. Simulated repairs can require two such accumulators plus pipeline state. Runtime grows with records, steps, rules and cell lengths. No external sorting or spill database.
* Fail-closed budgets are work estimates, not process RSS limits. Deduplication shares 64 × 1024² units across steps, charged cell length plus 16 per field seen. Each quality snapshot has the same budget plus a charge of 32 per unique-rule column per record against that budget. The cost is charged even for repeats. Replacement and custom fill each cap the selected column output at 64 × 1024² UTF-16 units per step. Expanded rows and serialized records must stay within the record cap. CSV output is limited to 15 MiB. Very wide data can hit these limits earlier. JSON configuration is materialized and Python objects require additional memory.
* A private temporary sibling is flushed, synced and closed before publication. New paths use a hard link for no-clobber creation. Forced replacement uses os.replace. Unsupported filesystems fail without an unsafe fallback. Existing symlinks, special files and aliases of any input are refused. Use trusted directories and stable inputs. No concurrent writer protection with --force, directory fsync or power-loss guarantee. Ctrl+C before publication removes the temporary file. A hard kill can leave a temporary file. An interrupt after publication can leave a complete output. No source file is opened for writing.

## Build and conformance

```sh
python -m pip install build mypy==2.5.0 ruff==0.17.8
python -m build
python -m pip install --force-reinstall dist/*.whl
ruff check src tests
ruff format --check src tests
mypy src tests
node tests/browser.mjs
python -m unittest discover -s tests -v
```

Run these in the package directory in a repository checkout with Node 24. The Node runner imports the shipped browser engine modules. Both implementations check the committed cases and golden results independently. Compare `node tests/browser.mjs --print` to fixtures/golden.json when reviewing intentional compatibility changes. The tests never refresh expected values automatically. Passing fixtures establish agreement on those inputs only. The CI job builds and installs the wheel with read-only repository permissions. There is no publication step.
