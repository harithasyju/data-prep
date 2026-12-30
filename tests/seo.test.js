import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const dist='dist/';
test('sitemap lists exactly the six indexable pages',()=>{
 const xml=readFileSync(dist+'sitemap.xml','utf8');
 assert.equal((xml.match(/<loc>/g)||[]).length,6);
 for(const url of ['/', '/case-study', '/tools/csv-cleaner.html','/tools/remove-duplicate-csv-rows.html','/tools/csv-missing-values.html','/tools/trim-csv-whitespace.html']){
  assert.ok(xml.includes('https://data-prep.dataprep-tools.workers.dev'+url.replace('.html','')));
 }
 assert.ok(!xml.includes('metrics.html'));
});
test('every guide has unique title and canonical',()=>{
 const slugs=['csv-cleaner','remove-duplicate-csv-rows','csv-missing-values','trim-csv-whitespace'];
 const titles=[];
 for(const slug of slugs){
  const file=dist+'tools/'+slug+'.html';assert.ok(existsSync(file));
  const html=readFileSync(file,'utf8');
  assert.ok(html.includes('<link rel="canonical" href="https://data-prep.dataprep-tools.workers.dev/tools/'+slug+'">'));
  assert.ok(html.includes('href="/"'));
  titles.push(html.match(/<title>(.*?)<\/title>/)[1]);
 }
 assert.equal(new Set(titles).size,4);
});
test('homepage and privacy settings are correctly generated',()=>{
 const home=readFileSync(dist+'index.html','utf8');
 assert.ok(home.includes('rel="canonical"'));
 assert.ok(home.includes('href="/tools/csv-cleaner.html"'));
 assert.ok(readFileSync(dist+'metrics.html','utf8').includes('noindex,nofollow'));
 assert.ok(readFileSync(dist+'robots.txt','utf8').includes('Sitemap:'));
});

test('the public link graph reaches every canonical with distinct metadata and no admin links', () => {
 const base = 'https://data-prep.dataprep-tools.workers.dev'
 const pages = [...readFileSync(dist+'sitemap.xml','utf8').matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1])
 const reached = new Set([base+'/'])
 const titles = new Set(), descriptions = new Set()
 for (const url of reached) {
   assert.ok(pages.includes(url),url)
   const filename = new URL(url).pathname === '/' ? 'index' : new URL(url).pathname.slice(1)
   const html = readFileSync(dist+filename+'.html','utf8')
   assert.ok(html.includes('rel="canonical" href="'+url+'"'))
   assert.ok(html.includes('property="og:url" content="'+url+'"'))
   assert.doesNotMatch(html,/noindex|href="[^"]*metrics/)
   titles.add(html.match(/<title>(.+?)<\/title>/)[1])
   descriptions.add(html.match(/name="description" content="([^"]+)"/)[1])
   if (filename.startsWith('tools/')) assert.match(html,/Worked example/)
   for (const [,link] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
     const dest = new URL(link,url)
     if (dest.origin === base) reached.add(base+dest.pathname.replace(/\.html$/,''))
   }
 }
 assert.equal(reached.size,6)
 assert.equal(titles.size,6)
 assert.equal(descriptions.size,6)
 const home = readFileSync(dist+'index.html','utf8')
 assert.match(home,/google-site-verification/)
 assert.match(home,/static.cloudflareinsights.com\/beacon.min.js/)
 assert.match(home,/cannot confirm a file was saved/)
 assert.ok(readFileSync(dist+'robots.txt','utf8').includes('Sitemap: '+base+'/sitemap.xml'))
})
