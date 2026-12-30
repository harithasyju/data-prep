# Discovery and evidence audit

The audited baseline is merged Phase 6 at 111ce5e. Production requests through the environment proxy failed at CONNECT with HTTP 403, including a retry. This is not an origin response. Live headers, deployed version, analytics collection, Search Console ownership, indexing and ranking remain unverified.

## Findings

* Wrangler 4.177.0 local static assets returned 307 for the four .html guide URLs and 200 at their extensionless destinations. The old sitemap, canonical and Open Graph URLs pointed to the redirecting forms. The build now publishes six canonical entries including / and /case-study. Existing .html links still work through redirects and on a plain static server. No Worker route or asset configuration changed.
* The homepage keeps its title, description, canonical, Google verification and Web Analytics snippet. Static header and footer anchors lead to the guide hub and engineering article without relying on workspace JavaScript. All four guides include worked examples. The cleaner guide now warns that spreadsheets may execute formula-like CSV text.
* The metrics shell has noindex,nofollow and no sitemap entry or public navigation link. The previous robots block on its .html alias could prevent discovery of the redirect and noindex. The shell is crawlable so crawlers can see noindex. The API is disallowed in robots.txt. Access to actual metrics still requires server-side authorization. Robots directives cannot secure data.
* The public article cites the Phase 5 benchmark protocol and identifies its fixtures, hardware limits and tradeoffs. Production figures are explicitly pending. Before publishing any aggregate, record the UTC interval, instrumentation version, known outages, test contamination and denominator. No user counts or rankings can be inferred.

## Reproduction and checks

Run `npm run build` before `npm test`. For a local routing check, copy dist into an isolated directory as site and run Wrangler 4.177.0 dev --local --assets site there, without a production config or credentials. Check /robots.txt, /sitemap.xml, /, each sitemap path, /metrics and the .html aliases. The local check returned 200 on all final paths and 307 from the .html aliases. The local Python smoke server serves the files directly without Cloudflare redirects.

After a separately authorized release, verify final response codes and canonical tags on the public host. In the existing Search Console property inspect the homepage, guides and /case-study. Under Sitemaps check sitemap.xml and submit it only if missing. Review coverage and search performance by comparable date windows. No submission, indexing request or production change was made.
