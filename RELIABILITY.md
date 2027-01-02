# Expansion 6 release evidence

Baseline b52729b (merged PR #14). This report supplements [the earlier audit](RELEASE_AUDIT.md). The tests use synthetic data on loopback. They do not test the live website, dashboard policies, traffic, D1 delivery, production limits or analytics ingestion.

## Ranked findings

**High, fixed — duplicate configuration keys could silently disable checks.** On baseline, import a contract containing `{"kind":"dataprep-contract","version":1,"rules":[{"kind":"required","column":"id"}],"rules":[]}`. Native JSON.parse kept only the empty list. The browser reader returned zero rules while the CLI rejected it. The same ambiguity applied to recipe, pipeline and comparison contract files. The new lazy parser uses the existing interchange tokenizer to reject duplicate decoded keys before any application, including escaped spellings. Browser numeric semantics remain unchanged. Configurations now share its Unicode, nesting (32) and node (300,000) bounds. Very large or malformed historical definitions may need editing. No parser changes to ordinary CSV data. See tests/release.test.js and scripts/release_smoke.py.

**High, requires owner action — checks are advisory until enforced.** The GitHub branches API reported main unprotected. Previously only CLI cross-language, Action and Workers checks were present. After green runs, open repository Settings → Rules → Rulesets → New branch ruleset. Target the default branch, require a PR and require status checks from GitHub Actions named build, browser (chromium), browser (firefox), browser (webkit), gate and conformance (3.11), (3.12), (3.13). Select each exact name from recent runs. Require branches to be current if appropriate and activate the ruleset. Review the existing Workers Builds check separately for preview access. Do not mark a failing job optional to promote a release. No settings changed here.

**Important, bounded — archive and parser resources.** Malformed CSV, overwide rows, invalid UTF-8, duplicate JSON fields, deep structures, unsupported Parquet logical types, malformed metadata, workbook macros, formulas, DTDs, corrupt checksums and duplicate headers have rejection fixtures. New tests also simulate 501 ZIP entries and declared expansion above 16 MB. Parquet permits local flat Snappy or plain chunks with 24 MB declared expansion. These checks do not guarantee safety against every crafted page, false metadata, memory pressure or transient allocations before limits. Use trusted sources. No macro execution or external conversion service.

**Important, residual — trust boundaries.** SQLite uses imported-table and function allowlists, query-only mode, statement checks, an in-memory connection and worker termination. SQL prefix filtering alone is insufficient. Resource exhaustion and engine bugs remain possible. Test denied operations with tests/sql.test.js and scripts/sql_smoke.py. Reviewed conversion drops type information before SQL and workflows. Workflow definitions restrict stage IDs, dependencies and operations and reject unknown versions. Run summaries are self-generated. Protected CSV prefixes formula-like values including disguised leading controls. Explicit raw export still requires user caution. Browser tests intercept events locally and check sentinel isolation. They cannot establish what third-party browser extensions or a deployed page do.

**Important, residual — CI checkout trust.** The Action checks bounded literal paths, links, manifest fields and duplicate keys, isolates its interpreter and emits fixed annotations and ordinal reports. The seven Action tests and gate exercise failing validation as well as positive paths. Consumers should pin a reviewed full SHA outside the untrusted checkout, use read-only pull_request jobs with no secrets, and avoid concurrent modification of the workspace. Path checks cannot defend against a malicious concurrent process. This repository's PR tests deliberately exercise candidate code on ephemeral runners.

**Medium, mitigated — oversized recipes.** Baseline exported an entire 101-step history that the 100-step importer refuses. Import and approve 100 trim steps, apply another action and save. The exporter now warns before allowing an archive beyond the replay limits of 100 steps or 15 MiB. It does not truncate history or raise limits.

## Cross-tool evidence

The release journey uses an actual JSON file input with an integer above 2^53, an XLSX download, sheet selection, explicit conversion, cleaning approval, quality report, SQLite cleaned-copy query, reviewed cleaned-copy handoff to workflow v1, two contract rules, separate protected export and keyed comparison. Comparison uses the exported artifact and a separately supplied baseline. SQL and comparison remain independent of the workflow specification. Keyboard opening and both 1280 and 320 CSS pixel layouts are exercised. The recovery suite imports 100,000 rows, cancels a pending recipe and comparison, verifies undo and redo, and rejects a million-row input. Browser automation does not represent physical devices or certify accessibility.

## Dependency review

No new application package dependencies. In a temporary directory installed exact packages with npm install --ignore-scripts --save-exact using the [interchange pins](INTERCHANGE.md), esbuild 0.28.2 and @sqlite.org/sqlite-wasm 3.55.0-build1. Rebuilding the format bundles with the documented commands and comparing with cmp matched both. The package dist WASM, initializer and LICENSE.md also matched byte-for-byte. MIT covers hyparquet, hyparquet-writer, xmlchars and fflate. Saxes uses ISC. SQLite is public domain with Apache 2.0 wrapper and upstream notices. Preserve the vendored notices on updates.

npm audit --json reported zero known vulnerabilities for that temporary install. GitHub's npm advisory query for each pinned runtime package returned zero matches. This is a registry snapshot, not proof of safety or a native SQLite CVE review. Node checks now verify built format bundle SHA-256 alongside existing SQLite hashes. Review upstream release notes, licenses, regenerated code and hash changes together. CI actions are SHA-pinned. Test-only package downloads still rely on registry and runner trust.

## Browser benchmark

Three fresh local Chromium launches per size, median per metric. Repeat with the same script against each build, then reverse the order. Synthetic CSV has five fields, spaces, repeated IDs, missing amounts and quoted commas. Steps include upload, forensics, trim and deduplication preview, approval, report, export and self-comparison. Times are wall ms including Playwright overhead. Gap is the largest of the six median maximum 10 ms timer intervals. CPU sums sampled user and system deltas across Chromium child processes over the journey. RSS sums simultaneous process samples every ~25 ms. Sampling misses short-lived processes and peaks and shared pages can be counted twice. Linux, Xeon Platinum 8573C, four CPU quota, 32 GiB, system Chromium 156.0.8078.79. Measurements used ab9b091 before the mobile-only spacing adjustment.

|Build|Rows|Load|Scan|Preview|Report|Export|Compare|Gap ms|CPU ms|RSS MiB|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|base|10000|323|102|74|90|77|171|96|3600|669|
|base|100000|870|326|502|465|201|782|102|6870|975|
|head|10000|368|90|82|94|77|109|129|3610|669|
|head|100000|959|333|524|482|183|824|110|7100|973|
|head2|10000|358|103|79|95|73|143|90|3800|669|
|head2|100000|938|322|516|452|216|867|102|7110|971|
|base2|10000|363|83|70|117|71|128|82|3570|668|
|base2|100000|932|372|480|467|178|841|106|7190|967|

The 100k load difference shrank from 89 to 6 ms with reversed order. CPU and memory ranges overlap at 100k. Preview took 8–9 ms longer at 10k and 22–36 ms longer at 100k. First recipe use now imports the duplicate-aware parser. These timings include module loading, scheduling and rendering, so they cannot isolate parsing cost. Retained lazy loading to keep that overhead off normal CSV import. No throughput optimization is justified by these samples. A timer gap above 100 ms remains a responsiveness risk. The static build grew from 54 files / 2,028,810 bytes to 55 files / 2,030,272 bytes including the mobile spacing fix.

## Reproduce

Use Node 24, Python 3.12, Playwright 1.62.0 and psutil. Install Playwright browser builds with python -m playwright install --with-deps chromium firefox webkit. Set AXE_PATH to a local axe-core 4.14.1 axe.min.js. Omit DATAPREP_BUNDLED for system Chromium.

```sh
npm run build && npm test
export DATAPREP_BUNDLED=1
for browser in chromium firefox webkit; do
  DATAPREP_BROWSER="$browser" python scripts/check_browser.py release_smoke workflow_smoke reliability_smoke || exit 1
done
python scripts/check_browser.py smoke ux_smoke launch_smoke compare_smoke formats_smoke sql_smoke
python scripts/benchmark_browser.py
```

For baseline measurements run the same absolute script path with the working directory set to a separately built b52729b checkout. The benchmark launches /usr/bin/chromium directly. See .github/workflows/cli.yml for the installed wheel and golden tests and .github/workflows/data-quality.yml for positive and deliberately failing Action fixtures. Browser gate annotations expose failing test locations. The scripts are designed only for local synthetic fixtures.

## Verification results and residual limits

- Local production build, 91 Node tests, wheel builds, Ruff, mypy, cross-language fixtures, 13 installed CLI tests each on Python 3.12 and 3.13, and seven Action tests passed. Local Chromium 156.0.8078.79 ran all nine smoke scripts, including axe-core 4.14.1 on selected states. Browser and CLI report goldens are independent because their schemas differ. Existing pipeline, contract and workflow fixtures now also exercise unknown-version rejection.
- [Hosted run 53261417427](https://github.com/harithasyju/data-prep/actions/runs/53261417427) passed the integrated journey, workflow replay and large-input recovery in all three Playwright engines on GitHub ubuntu-latest. Playwright 1.62.0 distribution targets Chromium 151.0.7922.34, Firefox 153.0 and WebKit 26.5. Hosted Chromium additionally ran the independent tool, public guide and axe suites. Python 3.11, 3.12 and 3.13 conformance, Action gate and automatic Cloudflare preview checks passed on that revision. The cloud workspace itself received CDN 403 responses installing Firefox and WebKit. No branded Safari, Edge, real mobile device or screen reader claims.
- **Medium, fixed — test harness blocked WebKit.** With all requests intercepted, three synthetic local blob reads returned NotReadableError and the probe counted three blocked blob URLs. With no routing, all four probe checks passed. The earlier run failed on JSON, sample and CSV import. Restricting interception to HTTP(S) preserves outbound checks and allows local blob transport. The same WebKit suites then passed. Reproduce with scripts/worker_probe.py. Its deliberately overbroad route is a diagnostic control only.
- **Medium, fixed — mobile sample discoverability.** Hosted Chromium failed the existing sample viewport assertion. Each wrapped launcher had its own top margin. The narrow layout now uses a two-column grid with one block margin. The unchanged visibility assertion passed at 1280, 360 and 320 CSS pixels with 800-pixel height. Smaller heights may still require scrolling.
