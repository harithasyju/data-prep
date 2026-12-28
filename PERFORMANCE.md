# Performance and reliability

## Profiling before changes

On main at da15bf3, cleaning ran synchronously in the page. Comparison already had a browser worker. Node 24.22.3 medians in milliseconds from the existing synthetic fixtures (one warmup, five measured runs with exposed GC) helped prioritize what to move. Each script uses its own fixture and measurement boundaries. Do not sum across scripts.

| Script and operation | 10k | 100k |
|---|---:|---:|
| benchmark / parse |5.91|46.38|
| profile |13.44|100.16|
| trim, deduplicate and fill mean |7.17|62.62|
| serialize |6.56|44.35|
| benchmark-forensics / scan |20.42|177.65|
| repair preview |41.30|390.72|
| benchmark-portable / validate |8.85|72.99|
| pipeline preview |49.95|508.06|
| report |45.06|500.55|
| benchmark-comparison / parse both |6.24|62.62|
| compare |34.53|285.72|

## Execution and recovery

The page retains the local File, revision descriptors, approved operations, audit metadata and up to 30 undo checkpoints. A dedicated module worker keeps the parsed original and latest working grid. The UI requests a profile and eight sample rows or a page of 30 records. Search, validation, forensics, staging, reports and CSV generation run in that worker. Downloads use Blobs. Comparison stays in its own worker. Neither path needs a network data service.

Staging projects history into counts and audit entries. Sparse edits can share immutable rows. The standalone operation API still isolates its output. Preview quality uses the same counting logic as comparison without generating unused heuristic examples. Only approval advances the page's committed revision. A worker can hold a speculative result until the next request.

Jobs are single-flight. Supersession, cancellation or a worker fault discards the worker and stale replies cannot publish results. Retry an action to rebuild from the file and replay approved steps. A revision mismatch such as undo also needs replay. This trades CPU for lower retained history memory. Recovery requires the original file to remain readable in the open tab. Comparison cancellation requires running the comparison again. Progress shows stages and recipe steps, with a short delay for fast actions.

Large metadata messages, DOM updates and parsing imported JSON can still use page time. Replay cost grows with recipe length. Counting duplicates and keys needs space proportional to distinct entries. Dense transforms may temporarily require multiple full grids and serializing a download still costs space proportional to output. Concurrent comparison and cleaning can increase peak memory.

## Paired browser measurements

Debian 13 x86_64 cloud container, AMD EPYC 9V45 host, four CPU quota and 32 GiB memory limit. Headless system Chromium 156.0.8078.79, Python Playwright 1.62.0 and psutil 7.2.2. Three fresh launches per size and version, no warmup. Same harness on both builds. Five columns with quoted commas, spacing, missing amounts and 10% duplicate rows (410606 and 4305786 bytes).

Each pair gives median elapsed ms / median worst page timer gap in ms. A 10 ms interval measures gaps during each action with 50 ms extra observation. These include scheduling noise. Elapsed measurements include Playwright actions, frame polling, rendering and applicable downloads. They measure observed interaction latency, not pure CPU time.

| Version | Load | Scan | Preview | Report | CSV | Compare | Peak RSS MiB |
|---|---|---|---|---|---|---|---:|
| main 10k |120/93|68/30|42/35|73/50|34/20|102/24|668|
| Phase 5 10k |144/39|70/20|37/10|56/17|41/20|86/22|667|
| main 100k |431/401|132/98|359/346|304/273|101/69|473/21|971|
| Phase 5 100k |432/57|199/19|328/12|274/21|107/17|419/23|974|

Load ends at overview. Scan opens Forensics. Preview trims and deduplicates through the approval prompt. The harness approves before downloading the report and CSV. Comparison uses the same input on both sides keyed by id, measuring through first results after parsing. Responsiveness improved most for large previews and loading. Startup and messaging have costs. The 100k scan took 67 ms longer overall. Small differences across three trials may be noise.

Ordinary peak memory was essentially unchanged. A separate 100k history workload alternating 30 approved name case changes measured 945 MiB on main and 898 MiB here. RSS is the median of run maxima sampled roughly every 25 ms across Chromium descendants. Shared pages can count multiple times and transient peaks can be missed. This includes browser overhead and does not isolate JS heap.

## Limits and stress probe

Keep the existing per-file limits of 15 MiB, 100,000 rows and 150 columns. File size is checked before reading and parser limits still apply. Even five columns approached 1 GiB of aggregate RSS. Wide inputs and low-memory devices may run out earlier. The maximum width and size together were not stress tested.

Three fresh launches per size tested a repeated two-column CSV in Chromium. Median parse time was 29.2 ms at 100k. The million-row input was rejected at row 100001 in 21.5 ms. This measures early exit. A separate isolated profile within those sessions used a synthetic five-column grid built directly in memory, excluding generation from timing. Median page-thread profiling took 291 ms at 100k and 12203.1 ms at 1M, with sampled session peaks of 645.4 and 956.9 MiB respectively. Million-row uploads remain unsupported. Running full workflows at that size would require bypassing safeguards.

## Reproduction and coverage

Use the versions above and /usr/bin/chromium. Python dependencies are only for testing and measurement. Run from repository root.

```bash
npm run build
npm test
for s in benchmark benchmark-forensics benchmark-portable benchmark-comparison; do node --expose-gc scripts/$s.mjs; done
for s in smoke compare_smoke reliability_smoke benchmark_browser benchmark_history benchmark-limit; do python3 -B scripts/$s.py; done
base=$(mktemp -d)
git archive da15bf3 | tar -x -C "$base"
cp scripts/benchmark_{browser,history}.py "$base/scripts/"
(cd "$base" && npm run build && python3 -B scripts/benchmark_browser.py && python3 -B scripts/benchmark_history.py)
```

Production build, 61 Node tests and all three Chromium smoke suites passed. Coverage includes replacement races, cancellation during an 80-step preview at 100k, byte-identical reports after restart, undo/redo, formula protection, oversized row rejection, comparison cancellation and retry, and telemetry payload checks. The smoke scripts accept DATAPREP_BROWSER set to chromium, chrome, firefox or msedge. Branded Chrome, Edge and Firefox were absent. Playwright Firefox download returned HTTP 403. Only Chromium was verified.
