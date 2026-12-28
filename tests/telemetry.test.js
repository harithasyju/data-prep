import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, eventForOperation } from '../telemetry.js';
import worker from '../worker/index.js';
const url = 'https://data-prep.dataprep-tools.workers.dev/api/events';
const req = (body, headers = {}) => new Request(url, { method:'POST', headers:{Origin:new URL(url).origin,'Content-Type':'application/json',...headers}, body:JSON.stringify(body) });
const db = { prepare(sql) { return { bind(...args) {return {run: async()=>{db.events.push(args);return {success:true}}} }, all:async()=>({results:db.records||[]}) }; }, events:[] };
test('event names are an explicit finite allowlist',()=>{
 assert.equal(EVENTS.length,11);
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
