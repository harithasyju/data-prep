# DataPrep Studio — private product-event analytics upgrade

This patch is intended for the existing GitHub-connected **Cloudflare Worker** named `data-prep`. It adds a small event API and private 90-day metrics page. CSV files still stay in the browser; only a fixed event name is sent to your Worker.

**Important: this is an UPDATE, not a replacement website.** Do not replace your current `index.html`. It contains your real Cloudflare Web Analytics beacon; the initial source archive here predates that change. Upload the patch files into the corresponding paths in your GitHub repository. The build script automatically corrects the app's on-page privacy disclosure while keeping your existing beacon.

## Files to upload / replace

- Replace `app.js`
- Add `telemetry.js`
- Replace `scripts/build.mjs`
- Add `worker/index.js`
- Add `migrations/0001_daily_events.sql`
- Add `tests/telemetry.test.js`
- Add `public/metrics.html`
- Add `wrangler.toml.example` (rename after database creation)
- Add this document

Do not upload `dist/` or any actual token. Do not change `index.html` or your existing Web Analytics snippet.

## Set up D1 (once)

1. Log into Cloudflare. Open **Workers & Pages > D1 SQL Database > Create** and create a database named `dataprep-events` (or use Wrangler CLI: `npx wrangler d1 create dataprep-events`).
2. Copy the exact **Database ID**. Rename `wrangler.toml.example` to `wrangler.toml` in your GitHub repository and replace `REPLACE_WITH_REAL_DATABASE_ID` with the ID. This ID is a public resource identifier, not a credential.
3. Initialize the remote database schema using the Cloudflare D1 console SQL editor and paste the SQL from `migrations/0001_daily_events.sql`, OR run from a terminal in your repository:
   `npx wrangler d1 execute dataprep-events --remote --file migrations/0001_daily_events.sql`
4. In **Workers & Pages > data-prep > Settings > Variables and Secrets**, create a **Secret** called `METRICS_ADMIN_TOKEN` with a long random value (at least 32 random bytes). Keep the value private; do not place it in GitHub, HTML, URLs, or chat. If the dashboard creates a new Worker version, verify the secret persists on the next deployment.
5. In **Workers & Pages > data-prep > Settings > Builds**, keep `npm run build` as build command and change the **Deploy command** to `npx wrangler deploy --config wrangler.toml`. Keep root path `/` if `package.json` is at repository root. `wrangler.toml` already contains the Worker name, compatibility date, assets directory, and D1 binding; the old `--assets ./dist` CLI flags are no longer needed.
6. Commit all changed files together after steps 1–4. GitHub integration should trigger a deploy. Check the Cloudflare build/deploy log.
7. Visit your DataPrep website, open the sample CSV, apply a cleaning operation, and export once. Then open `https://data-prep.dataprep-tools.workers.dev/metrics.html`, enter the private secret, and load the aggregate counts. (Enter the secret into **your own live site's** page, not ChatGPT.)

## What is counted

- `csv_opened` — real local file successfully parsed and opened.
- `sample_opened` — sample dataset opened (separate from real CSVs).
- `clean_*` — a cleaning action successfully applied. Undo/redo are not counted.
- `csv_exported` — user requested a cleaned CSV download.

Nothing about CSV contents, filenames, columns, values, file sizes, visitors, IP addresses, or sessions is written to D1 by this feature. Aggregation is by UTC day + allowlisted event name. No unique-user counts or conversion-rate claims are possible from this data alone. Network failures and blockers can undercount; malicious or repeated actions can overcount. The endpoint validates same-origin browser calls but public endpoints cannot prove a unique human user. For a large audience, add proper server-side abuse controls and retention cleanup before relying on these metrics for external claims.

## Verify

- `npm test` (10 current tests)
- `npm run build`
- Browser DevTools > Network: after loading a CSV, verify `POST /api/events` returns `204` and the request body contains only `{ "event": "csv_opened" }`.
- A failed product event must not interrupt file processing.
- Existing Cloudflare Web Analytics pageview tracking should continue after deployment.

## Cost / limitations

Cloudflare D1 has free-tier daily operation and storage quotas; counts consume writes. D1 is not enabled until you configure it. The client code is fail-open for data processing (analytics failures do not break CSV cleaning). A 90-day API reporting window is implemented; the stored aggregate rows are not automatically deleted. Add scheduled cleanup before retention is required by your privacy policy.
