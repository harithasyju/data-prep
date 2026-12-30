import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, eventForOperation } from '../telemetry.js';
import worker from '../worker/index.js';
const url = 'https://data-prep.dataprep-tools.workers.dev/api/events';
const req = (body, headers = {}) => new Request(url, { method:'POST', headers:{Origin:new URL(url).origin,'Content-Type':'application/json',...headers}, body:JSON.stringify(body) });
const db = { prepare(sql) { return { bind(...args) {return {run: async()=>{db.events.push(args);return {success:true}}} }, all:async()=>({results:db.records||[]}) }; }, events:[] };
test('event names are an explicit finite allowlist',()=>{
 assert.equal(EVENTS.length,18);
 assert.equal(eventForOperation('removeDuplicates'),'clean_remove_duplicates');
 assert.equal(eventForOperation('evil'),null);
});
test('valid event records event name only, day and count',async()=>{
 db.events.length=0;
 const r=await worker.fetch(req({event:'csv_opened'}),{DB:db});
 assert.equal(r.status,204);assert.equal(db.events.length,1);assert.equal(db.events[0][1],'csv_opened');
});
test('rejects unexpected properties and data-bearing payloads',async()=>{
 for(const body of [{event:'csv_opened',filename:'secret.csv'},{event:'csv_opened',rows:[['secret']]},{event:'not_a_real_event'}]){
  const r=await worker.fetch(req(body),{DB:db});assert.equal(r.status,400)
 }
});
test('rejects cross-origin, wrong method, missing DB and oversize payload',async()=>{
 assert.equal((await worker.fetch(req({event:'csv_opened'},{Origin:'https://attacker.test'}),{DB:db})).status,403);
 assert.equal((await worker.fetch(new Request(url),{DB:db})).status,405);
 assert.equal((await worker.fetch(req({event:'csv_opened'}),{})).status,503);
 assert.equal((await worker.fetch(req({event:'csv_opened',extra:'x'.repeat(150)}),{DB:db})).status,413);
});
test('metrics require token and return aggregate rows, not file data',async()=>{
 const metrics='https://data-prep.dataprep-tools.workers.dev/api/metrics';
 db.records=[{day:'2026-12-24',event:'csv_opened',total:3}];
 assert.equal((await worker.fetch(new Request(metrics),{DB:db,METRICS_ADMIN_TOKEN:'test-token'})).status,401);
 const r=await worker.fetch(new Request(metrics,{headers:{Authorization:'Bearer test-token'}}),{DB:db,METRICS_ADMIN_TOKEN:'test-token'});
 assert.equal(r.status,200); assert.deepEqual((await r.json()).records,db.records);
});

test('previews without D1 serve assets while analytics remain unavailable', async () => {
  const env = { ASSETS: { fetch: request => new Response(new URL(request.url).pathname) } };
  const asset = await worker.fetch(new Request('https://preview.example/engine/parse.js'), env);
  assert.equal(await asset.text(), '/engine/parse.js');
  assert.equal((await worker.fetch(req({event:'csv_opened'}), env)).status, 503);
  const metrics = new Request('https://preview.example/api/metrics');
  assert.equal((await worker.fetch(metrics, env)).status, 503);
});

test('rejects duplicate keys, invalid media types and oversized chunked bodies without storage', async () => {
 const before = db.events.length
 const headers = { Origin: new URL(url).origin, 'Content-Type': 'application/json' }
 const post = body => worker.fetch(new Request(url, { method: 'POST', headers, body, duplex: 'half' }), {DB: db})
 assert.equal((await post('{"event":"SECRET","event":"csv_opened"}')).status, 400)
 assert.equal((await worker.fetch(req({event:'csv_opened'}, {'Content-Type':'application/jsonp'}), {DB: db})).status, 415)
 let cancelled = false
 const body = new ReadableStream({
   pull(controller) { controller.enqueue(new Uint8Array(65)) },
   cancel() { cancelled = true }
 })
 assert.equal((await post(body)).status, 413)
 assert.ok(cancelled)
 assert.equal(db.events.length, before)
 assert.equal(eventForOperation('__proto__'), null)
})

test('storage errors never echo private exception details or report success', async () => {
 for (const run of [async () => ({success:false}), async () => {throw Error('SECRET')}]) {
   const DB = { prepare: () => ({ bind: () => ({run}) }) }
   const response = await worker.fetch(req({event:'quality_report_requested'}), {DB})
   assert.equal(response.status,503)
   assert.doesNotMatch(await response.text(), /SECRET/)
 }
})

test('real aggregate SQL increments allowlisted events with a UTC day and nothing else', async () => {
 const {DatabaseSync} = await import('node:sqlite')
 const {readFileSync} = await import('node:fs')
 const sqlite = new DatabaseSync(':memory:')
 try {
   sqlite.exec(readFileSync('migrations/0001_daily_events.sql','utf8'))
   const DB = {prepare(sql) {
     const stmt = sqlite.prepare(sql)
     return { bind: (...args) => ({run: () => ({success:stmt.run(...args).changes === 1})}),
       all: () => ({results:stmt.all()}) }
   }}
   for (const event of [...EVENTS,'repair_previewed']) {
     assert.equal((await worker.fetch(req({event}),{DB})).status,204)
   }
   const response = await worker.fetch(new Request(url.replace('events','metrics'), {
     headers:{Authorization:'Bearer local-only'}
   }), {DB,METRICS_ADMIN_TOKEN:'local-only'})
   const {records} = await response.json()
   assert.equal(records.length,EVENTS.length)
   for (const row of records) {
     assert.deepEqual(Object.keys(row).sort(),['day','event','total'])
     assert.equal(row.day,new Date().toISOString().slice(0,10))
     assert.equal(row.total,row.event === 'repair_previewed' ? 2 : 1)
   }
 } finally { sqlite.close() }
})

test('anonymous transport handles offline, rejection, caps and acknowledgement without replay', async t => {
 const {trackProductEvent,deliveryCounts} = await import('../telemetry.js?transport')
 const calls = []
 t.mock.method(globalThis,'fetch',(path, options) => {
   calls.push({path, options})
   if (calls.length === 1) throw Error('offline')
   if (calls.length === 2) return Promise.reject(Error('network'))
   return Promise.resolve({status:calls.length === 3 ? 503 : 204})
 })
 assert.equal(trackProductEvent('SECRET'),false)
 for (let i=0;i<201;i++) trackProductEvent('repair_applied')
 await new Promise(resolve => setImmediate(resolve))
 assert.deepEqual(deliveryCounts(),{attempted:200,acknowledged:197,unconfirmed:3,capped:1})
 assert.equal(calls.length,200)
 for(const {path,options} of calls) {
   assert.equal(path,'/api/events')
   assert.equal(options.body,'{"event":"repair_applied"}')
   assert.equal(options.credentials,'omit')
   assert.equal(options.referrerPolicy,'no-referrer')
   assert.equal(options.redirect,'error')
   assert.ok(options.keepalive)
 }
})
