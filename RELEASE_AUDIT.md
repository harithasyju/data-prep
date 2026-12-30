# Phase 7 release-readiness audit

**Decision — hold release approval for e5d52a3.** The merged tree includes Phase 7 commit 4a50ff2. GitHub reported success for Workers Builds on main. Local tests reproduced silent data loss on the merged tree. The fixes below passed local verification. Recheck actual production routing and the edge abuse controls before sign-off.

## Severity and reproduction

### High — data integrity blockers fixed on this branch

1. **Record loss after a repair.** Import `id,v\nx,\ny,2` (replace each literal `\n` with a newline), delete id and approve. The preview retained two rows. Export and reopen. Main returned one row because the first was serialized as a blank line. Even an explicit quoted empty string was discarded. Export now quotes the first field of all-empty records and parsing retains explicit quoted empties. Blank lines and unquoted delimiter-only filler within the header width are still ignored for compatibility. This means an external file containing a line of only commas can still omit an intended record. Use quoted empties for such rows. Overwide empty rows such as `id,v\n1,A\n,,\n2,B` now fail as other extra fields do.
2. **Column corruption on reopen.** Import `"category;type;group",id\n"x;y;z",1`, export and reopen. Main stripped header quotes and autodetection returned three columns instead of two. CSV export now quotes headers containing semicolons, tabs or pipes. Raw mode still preserves exact field values. This addresses our own output. Ambiguous third-party dialects still require visual inspection.
3. **Wrong scope for destructive action.** Import `*,other\nA,\nB,x`. Select the literal star column and choose “Drop rows missing this column”. Neither star value is missing. Main nevertheless proposed 2 → 1 because version 1 recipes reserve the star for all columns. Approval was still required. The selected-column action now stops with an announced rename instruction. The explicit all-column action and stored wildcard recipes retain their semantics.

Three focused Node regressions failed on the original engine and passed after the change. Chromium reproduced the wrong-scope preview on main. Updated ux_smoke.py checks refusal, deliberate all-column preview, cancellation and actual download/reimport on all three widths.

### Important — remaining launch risks

* **Live origin unverified.** HEAD and a retried GET to https://data-prep.dataprep-tools.workers.dev/ failed at the environment proxy with CONNECT 403 before an origin response. No production telemetry writes or authenticated requests were made. A passing build cannot confirm actual public content, origin headers, deployed version, Search Console ownership/indexing, Web Analytics ingestion, D1 availability, quotas or dashboard security settings. From an authorized network, fetch /robots.txt and /sitemap.xml, then follow each listed URL and compare the final URL and canonical. Verify the verification tag against Search Console and the existing beacon against the configured Web Analytics site. Review dashboard health without submitting test files or generating synthetic production events.
* **No server rate limit in repository code.** Inspect worker/index.js for /api/events and /api/metrics and compare with the 200-attempt per-document cap in telemetry.js. Origin checks and a finite vocabulary constrain input but cannot establish human traffic or bound total writes. Existing edge controls are unknown. Review the deployed hostname's Cloudflare security rules and Worker limits for both routes, monitor 429/5xx and D1 write volume, and establish an owner-approved quota before promotion. No load test or policy change was made.
* **Recipes can outgrow the importer.** Apply a valid 100-step recipe, approve one more edit, then save a recipe and try importing it. app.js serializes the full operations list while stageWithHistory rejects over 100 steps. This is a code-review finding. Pipeline export already checks the limit. Warn before relying on a long history as a reusable recipe. Keep the import bound.
* **Accessibility scope.** A bad selection produces a polite status and no commit. Errors share a transient toast which hides after eight seconds or the next interaction. Try dropping an unsupported file, then pressing Tab. Capture persistent guidance near invalid fields in future work. Keyboard tests and automated scans cannot establish screen-reader timing, WCAG conformance, physical device or cross-browser behavior.

### Minor — documentation and discovery

* Main's README described a zero-backend app, main-thread parsing, a bundled Pages workflow and no production URL. Worker/D1 code, module workers, absent .github/workflows and hardcoded canonical origin contradict these statements. The README now describes the actual split, 15 MiB limit and tested Node version.
* Static guide and case-study links use .html aliases. Local Wrangler follows these to extensionless canonical pages. This adds a redirect but preserves plain static-host navigation. The metrics shell is intentionally crawlable for noindex. It exposes no counters without authorization. Robots disallows /api/ and offers no access control.
* LAUNCH.md and the article accurately describe historical tests and benchmarks. The article's 346 → 12 ms preview figures refer to Phase 4/5 timer gaps, not end-to-end speed or current measurements. Its sample 10 → 9 task still works. Production figures remain explicitly pending. No evidence supports unique users, conversions, successful disk saves or search ranking claims.

## Evidence and limitations

* Clean build on merged main, 66/66 Node tests, then 69/69 on this branch. All five Chromium suites passed on both. The smoke suite exercises sample, search, forensics, approval, undo/redo, schema checks, rules, contracts, reports and safe/raw downloads. Node tests cover malformed quoting and binary input, formula-like headers and cells, atomic failure, checksums, rule denominators, escaped markup and deterministic matching. Protected CSV prefixes formula-like values. Raw export requires confirmation. Actual spreadsheet applications were not tested.
* Comparison smoke covers ambiguous keys, explicit rename mapping, filters, escaped values and export. Reliability smoke cancels an 80-step preview at 100k rows, checks identical reports after worker recovery, rejects a million-row import, and cancels and retries comparison. UX smoke covers keyboard focus, Escape, drag/drop, reduced motion and overflow at 1280, 360 and 320 CSS pixels. Axe 4.14.1 reported zero violations across 33 workspace and 10 public page checkpoints. Browser was Linux headless Chromium 156.0.8078.79. No other browsers, assistive technology or physical devices tested.
* In isolated local Wrangler 4.177.0 all six sitemap URLs returned 200 with matching canonical tags. The four guides, article and metrics aliases resolved. Home included Google verification and the Cloudflare snippet. Local metrics GET returned 401 without a token or with the wrong one and 200 with the test token. GET events returned 405, unexpected fields 400, one synthetic valid POST 204. The local database contained just UTC day, event and total. Node tests exercise malformed streams, duplicate keys, cross-origin rejection, 128-byte limits and storage failure redaction.
* The browser outage test alternated aborts and 503s. All nine observed requests contained just a fixed event name, without Cookie or Referer. The CSV and report workflow recovered even after a simulated download failure. The browser suites block external requests. This evidence covers first-party code and fixtures only. It cannot attest to third-party script behavior, provider logs or all future inputs.
* Successful loads distinguish sample from file. Later sample and test actions can inflate the same counts as ordinary work. A displayed repair, explicit dismissal, committed batch and each approved step have distinct names. An approved no-op can count. Stopping a worker before preview is different from cancelling an open dialog. Report and CSV counters require a download handoff. Keepalive is best effort, a lost acknowledgement can hide a write, and no automatic retry avoids duplicate increments. See PRODUCT_ANALYTICS_SETUP.md for all 18 names, retention and blind spots.

## Benchmarks on merged main

Debian Linux x86-64, AMD EPYC 9V45 host, four CPU quota, 32 GiB cgroup, Node 24.22.3. Synthetic fixtures differ by script. Node numbers are median milliseconds after one warmup and five measured iterations with exposed GC. Columns below follow the named operations in order.

| Script and measures | 10k rows | 100k rows |
|---|---|---|
| benchmark — parse / profile / recipe / serialize / total |7.01 / 18.80 / 8.74 / 29.51 / 69.68|49.03 / 140.02 / 73.41 / 59.16 / 325.41|
| forensics — scan / preview |23.92 / 48.85|196.31 / 433.97|
| portable — validate / preview / report |9.41 / 57.01 / 50.63|87.94 / 557.10 / 507.72|
| comparison — parse pair / compare / total |6.77 / 34.28 / 41.68|87.95 / 385.97 / 469.77|

Browser medians over three fresh launches. Each pair is elapsed ms / worst 10 ms timer gap in ms. Five-column input includes quoted commas, missing amounts and 10% repeated rows. Interactions include browser automation overhead.

| Rows | Load | Scan | Preview | Report | Export | Compare | Peak RSS MiB |
|---|---|---|---|---|---|---|---|
|10k|194/51|74/24|45/10|86/22|64/19|111/21|669|
|100k|586/70|269/26|411/21|297/20|98/19|447/17|964|

The 30-step history test measured 899 MiB. The limit probe parsed 100k rows in 27.1 ms and rejected 1M early in 32.6 ms. Separate in-memory profiling measured 280.2 and 16775.4 ms respectively with session peaks of 646.9 and 965.1 MiB. This does not establish support for million-row files. RSS samples every ~25 ms sum Chromium processes and can double-count shared pages or miss spikes. Shared host activity and a separate local UI probe during stress testing limit comparisons. These measurements are baseline results only. See PERFORMANCE.md for fixture details.

## Reproduce locally

Use a disposable checkout of e5d52a3 for baseline measurements or the audit branch for regression verification. Install Python Playwright and psutil with system Chromium at /usr/bin/chromium.

```bash
npm run build
npm test
npm install --prefix /tmp/dataprep-audit axe-core@4.14.1 wrangler@4.177.0
export AXE_PATH=/tmp/dataprep-audit/node_modules/axe-core/axe.min.js
for s in launch_smoke ux_smoke smoke compare_smoke reliability_smoke; do python3 -B scripts/$s.py || exit 1; done
for s in benchmark benchmark-forensics benchmark-portable benchmark-comparison; do node --expose-gc scripts/$s.mjs; done
for s in benchmark_browser benchmark_history benchmark-limit; do python3 -B scripts/$s.py; done
```

For the Worker check copy dist, worker, telemetry.js and migrations to a fresh temporary directory. Use only the following temporary wrangler.toml there, with no account credentials.

```toml
name="test-local"
main="worker/index.js"
compatibility_date="2026-12-17"
[assets]
directory="./dist"
binding="ASSETS"
run_worker_first=["/api/*"]
[[d1_databases]]
binding="DB"
database_name="local-test"
database_id="local-test"
```

From that directory run the following using the temporary Wrangler installation. The token is an invented local fixture.

```bash
w=/tmp/dataprep-audit/node_modules/.bin/wrangler
"$w" d1 execute DB --local --file migrations/0001_daily_events.sql
"$w" dev --local --port 8838 --var METRICS_ADMIN_TOKEN:fixture-only
```

In another terminal use only localhost.

```bash
u=http://localhost:8838
curl -i "$u/robots.txt"
curl -i "$u/sitemap.xml"
for p in / /case-study /tools/{csv-cleaner,csv-missing-values,trim-csv-whitespace,remove-duplicate-csv-rows} /metrics.html; do curl -sSL -w '%{http_code} %{url_effective}\n' "$u$p" -o /dev/null; done
curl -i "$u/api/metrics"
curl -i -H 'Authorization: Bearer wrong' "$u/api/metrics"
curl -i "$u/api/events"
for body in '{"event":"csv_opened","extra":1}' '{"event":"csv_opened"}'; do curl -i -H "Origin: $u" -H 'Content-Type: application/json' -d "$body" "$u/api/events"; done
curl -i -H 'Authorization: Bearer fixture-only' "$u/api/metrics"
```
