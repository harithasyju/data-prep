import { EVENTS } from '../telemetry.js';

const ALLOWED = new Set(EVENTS);
const PRIVATE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...PRIVATE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' }
});

// Do not log request payloads or write any IP, cookie, session ID or user supplied text to D1.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/events') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
      if (!env.DB) return json({ error: 'Analytics unavailable' }, 503);
      const origin = request.headers.get('Origin');
      const fetchSite = request.headers.get('Sec-Fetch-Site');
      if (origin !== url.origin || (fetchSite && fetchSite !== 'same-origin')) {
        return json({ error: 'Forbidden origin' }, 403);
      }
      if (!request.headers.get('Content-Type')?.startsWith('application/json')) return json({ error: 'Expected JSON' }, 415);
      if (Number(request.headers.get('Content-Length') || 0) > 128) return json({ error: 'Request too large' }, 413);
      let body;
      try {
        const raw = await request.text();
        if (raw.length > 128) return json({ error: 'Request too large' }, 413);
        body = JSON.parse(raw);
      } catch { return json({ error: 'Invalid JSON' }, 400); }
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).length !== 1 || !ALLOWED.has(body.event)) {
        return json({ error: 'Invalid event' }, 400);
      }
      const day = new Date().toISOString().slice(0, 10);
      try {
        await env.DB.prepare(`INSERT INTO daily_events (day, event, total) VALUES (?, ?, 1)
          ON CONFLICT(day, event) DO UPDATE SET total = total + 1`).bind(day, body.event).run();
        return new Response(null, { status: 204, headers: PRIVATE_HEADERS });
      } catch { return json({ error: 'Analytics storage unavailable' }, 503); }
    }
    if (url.pathname === '/api/metrics') {
      if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
      // Token is a server-side secret. It is never bundled with browser JS.
      if (!env.METRICS_ADMIN_TOKEN || !env.DB) return json({ error: 'Not configured' }, 503);
      const bearer = request.headers.get('Authorization') || '';
      if (bearer !== `Bearer ${env.METRICS_ADMIN_TOKEN}`) return json({ error: 'Unauthorized' }, 401);
      try {
        const rows = await env.DB.prepare(`SELECT day, event, total FROM daily_events
          WHERE day >= date('now', '-89 days') ORDER BY day DESC, event`).all();
        return json({ period_days: 90, records: rows.results || [], note: 'Event counts, not unique users; may include automation or repeats.' });
      } catch { return json({ error: 'Metrics unavailable' }, 503); }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return json({ error: 'Not found' }, 404);
  }
};
