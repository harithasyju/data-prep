# Phase 7 verification

See [measurement definitions and disabled feedback design](PRODUCT_ANALYTICS_SETUP.md), [SEO review](SEO_SETUP.md) and the [public case study](public/case-study.html).

Before implementation the existing tests exercised allowlisting, same-origin requests, basic size checks, private metrics, absent preview bindings, five sitemap entries, cleaning, cancellation, portability, comparison and UI accessibility. They did not verify actual aggregate SQL, chunked byte limits, ambiguous delivery failures, blocked download preparation or the full discovery graph. The source privacy text differed from the generated page because the build replaced it. Both now use one disclosure.

## Results

Use Node 24 for the built-in SQLite test. Node 24.22.3 production build passed. All 66 Node tests passed, including the migration and real SQL in ephemeral node:sqlite, transport failures, storage failure redaction, duplicate keys and reference checks across public pages. An isolated Wrangler 4.177.0 local D1 run used the unchanged migration and a temporary local binding. Two synthetic preview events and one approval returned 204 and produced counts of two and one. An unknown name returned 400. These are test fixtures only.

All five Python Playwright suites passed in headless Chromium 156.0.8078.79 on Linux. The launch suite alternated aborted requests and HTTP 503, verified nine fixed event payloads, no Cookie or Referer, cancellation, a simulated object URL failure, successful retry, exported CSV contents and report privacy. Axe-core 4.14.1 reported no violations at ten guide/article checkpoints (1280 and 320 pixels) or the 33 Phase 6 UI checkpoints (1280, 360 and 320). Browser tests intercept analytics and block external assets. Chromium viewport tests cannot establish WCAG conformance or physical-device compatibility. No Firefox, WebKit, branded Chrome, Edge, live provider telemetry, actual traffic, assistive technology or remote D1 testing.

```bash
npm run build
npm test
npm install --prefix /tmp/dataprep-audit axe-core@4.14.1
export AXE_PATH=/tmp/dataprep-audit/node_modules/axe-core/axe.min.js
for s in smoke compare_smoke reliability_smoke ux_smoke launch_smoke; do
  python3 -B scripts/$s.py || exit 1
done
```

## Release risks

Extra increments increase write volume and can exhaust the page cap sooner. Spoofing and intermittent undercount remain possible. Historical totals mix instrumentation versions. The event parser now rejects nonstandard representations including duplicate or escaped event keys. Changing canonical targets can affect discovery during recrawl. Verify production redirects before interpreting search data. Download initiation cannot detect a blocked or abandoned save. Reverting the code needs no migration. Existing aggregate rows remain intact and older clients can continue to send their original event names.
