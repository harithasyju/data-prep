# Product measurement and launch runbook

## Existing architecture

The home page retains its Cloudflare Web Analytics beacon. Page traffic and performance signals are separate from product counters. A visit cannot be joined to a product event. The guides and engineering article do not add a beacon. The existing browser-local usage totals remain on the device and are never read to construct requests.

The application calls POST /api/events with exactly one fixed name, for example `{"event":"csv_opened"}`. No file data, sizes, inputs, names, exception strings, stack traces, URLs, cookies or identifiers are added to the payload. Same-origin fetch omits credentials and referrer and rejects redirects. The network provider necessarily handles connection metadata such as the source IP. This application does not log requests or save that metadata in D1. Platform logging policies were not inspected. Never enable body or Authorization header logging.

The Worker checks method, binding, Origin, Fetch Site when present, media type, byte limit (128 even without Content-Length), UTF-8, single-field JSON and the finite allowlist. It increments daily_events by server UTC day and event. A 204 follows a successful D1 result. No schema, secret or dashboard change is required for this update. Keep DB out of previews.

## Counting rules

| Name | When one increment is attempted |
|---|---|
| csv_opened | A local CSV, TSV or TXT finished loading into the cleaning workspace. Reopening counts again. |
| sample_opened | The bundled example finished loading instead. |
| import_failed | A cleaning load passed extension and size checks then failed during processing or setup. Includes sample loads. Excludes aborts, declined replacements and picker cancellation. |
| repair_previewed | A nonempty cleaning, recipe or pipeline preview opened after staging and revision checks. |
| repair_cancelled | An open repair preview closed without the approve action, including Escape. Excludes stopping a running worker and closing the page. |
| repair_applied | An approved nonempty operation batch committed to workspace state. One per batch, including no-op changes. |
| clean_remove_duplicates, clean_trim_whitespace, clean_drop_missing, clean_standardize_case | One per corresponding committed step, including steps inside batches. |
| clean_fill_missing, clean_drop_column, clean_rename_column, clean_find_replace | Same per-step counting. No field names, values or affected counts. |
| csv_exported | Legacy name for handing a nonempty protected or raw cleaning CSV to a browser download link. |
| quality_report_requested | A generated quality report passed revision checks and the download link was invoked. |
| download_failed | Synchronous download preparation or handoff failure in cleaning, including recipe, contract, pipeline and report files. Excludes failures during generation and browser or disk failures after handoff. |
| worker_failed | An active cleaning worker emitted error or messageerror. May overlap import_failed. Excludes ordinary input errors, construction failures, supersession and cancellation. |

Comparison sends no product events. Neither undo nor redo emits step events. Successful recipe, pipeline and contract file downloads have no counter. Subsequent actions on samples use the same names as real-file actions. One approval of a three-step pipeline produces one batch event and three step events. The old total across categories is not comparable with a post-change total.

## Delivery and interpretation

Each document attempts at most 200 events. Keepalive allows delivery to continue across navigation where supported. No persistent queue or background replay. Requests might complete out of order or cross UTC midnight. Inspect `(await import('/telemetry.js')).deliveryCounts()` in the page console for attempted, acknowledged, unconfirmed and capped counts in memory. Pending equals attempted minus acknowledged minus unconfirmed. A lost response may hide a committed increment. Retrying it could double-count. The business workflow never awaits analytics.

Blockers, network interruptions, quota limits, page closure, client caps and older cached code can undercount. Repeats, automation, tests on production, sample sessions and forged same-origin headers can inflate totals. The client cap is not a server rate limit. Never infer people, retention, funnel completion, conversion, causal impact, file saves or satisfaction from these aggregates. A zero or absent event is not evidence that nobody used a feature.

## Operator checks

1. After an authorized release, inspect Workers & Pages → data-prep → Metrics for request errors and D1 → dataprep-events → Metrics for writes, quota pressure and anomalous spikes. Do not paste tokens into URLs, tickets or screenshots.
2. In the existing /metrics.html shell use the authorized token over HTTPS. GET /api/metrics returns up to 90 UTC calendar days including today. The reporting window does not delete older rows. This change stores additional categories under the same retention policy.
3. For 401 verify the operator token locally. For 503 check DB availability, quotas and existing binding status. A preview without DB should return 503. For 400/403/413/415 check frontend and Worker versions, origin, payload shape and size. Never inspect uploaded values for diagnostics. Compare counts only for complete UTC days with the same instrumentation and note releases, incidents and known testing periods.
4. If traffic is suspicious, withhold claims. A public write endpoint can be abused. Before expansion, review available rate-limiting controls and cost limits with the owner. No dashboard changes were made or are required for the existing aggregate schema.

## Optional feedback remains disabled

No form, endpoint, new event or storage is active. Before enabling it, require owner approval and demonstrated abuse protection and automated expiry. Proposed UI uses an optional fieldset with a visible legend, labeled radio choices (helpful, partly, unhelpful), an unchecked consent checkbox describing purpose and retention, explicit Submit and Skip, keyboard focus and a polite success or retry message. Skipping sends nothing. Never attach dataset fields, free text, contact details, paths, identifiers or screenshots.

Require server-enforced limits before storage, for example five submissions per minute per network source at the edge and a global daily ceiling. Do not persist source addresses or hashes in the application. Reject oversized, cross-origin or unexpected requests. Fail closed if limit checks are unavailable. Store UTC day and choice counts only in isolated storage, expire after 30 days, verify deletion and suppress small public totals. Repeated votes still cannot establish satisfaction rates. Keep disabled until rate limiting, consent, abuse monitoring, retention cleanup and keyboard tests are verified.
