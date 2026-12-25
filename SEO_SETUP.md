# DataPrep organic discovery update

## Files and safe deployment

This update adds four useful CSV guide pages, a sitemap, robots.txt, and canonical metadata. It does **not** overwrite your `index.html`: the build injects the homepage canonical and guide link into `dist/index.html`, preserving the Cloudflare Web Analytics script and Google Search Console verification tag.

Merge these patch paths at your GitHub repository root:

- `scripts/build.mjs` — **replace** existing file (adds a final SEO build step)
- `scripts/seo.mjs` — **new**
- `public/robots.txt` — **replace**
- `public/sitemap.xml` — **new**
- `public/tools/` — **new directory with four HTML pages**
- `tests/seo.test.js` — **new**

No changes to `index.html`, `app.js`, telemetry, Worker, secrets, or database are required.

## Validation

Run `npm run build`, then `npm test`. Open these URLs after a successful deployment:

- https://data-prep.dataprep-tools.workers.dev/sitemap.xml
- https://data-prep.dataprep-tools.workers.dev/robots.txt
- https://data-prep.dataprep-tools.workers.dev/tools/csv-cleaner.html
- https://data-prep.dataprep-tools.workers.dev/tools/remove-duplicate-csv-rows.html
- https://data-prep.dataprep-tools.workers.dev/tools/csv-missing-values.html
- https://data-prep.dataprep-tools.workers.dev/tools/trim-csv-whitespace.html

Check that the homepage still loads, CSV transforms and exports work, Cloudflare visits are recorded, product metrics work, and the Google verification tag remains in View Source.

## Search Console actions

1. Go to Google Search Console → Sitemaps; enter `sitemap.xml` and submit.
2. Inspect each new tool URL individually and request indexing if desired.
3. Under Performance → Search results, view organic impressions, clicks, click-through rate, and average position; filter to the specific guide URLs to understand which pages attract searchers.
4. Compare these with Cloudflare Web Analytics referrers and D1 action counts. D1 events are **actions, not unique users**, and do not establish that a visitor came from Google.
5. Review results over multiple weeks. No ranking or traffic is guaranteed.

## Boundaries

`robots.txt` is a crawler instruction, **not access control**. `/metrics.html` remains publicly loadable but requires your private admin token to retrieve data; we add `noindex` to the HTML and omit it from the sitemap.

Guides are educational, not separate CSV engines: their CTA routes users into the existing DataPrep workspace. Do not claim each guide is a standalone feature.
