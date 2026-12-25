import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const dist='dist/';
test('sitemap lists exactly the five indexable pages',()=>{
 const xml=readFileSync(dist+'sitemap.xml','utf8');
 assert.equal((xml.match(/<loc>/g)||[]).length,5);
 for(const url of ['/', '/tools/csv-cleaner.html','/tools/remove-duplicate-csv-rows.html','/tools/csv-missing-values.html','/tools/trim-csv-whitespace.html']){
  assert.ok(xml.includes('https://data-prep.dataprep-tools.workers.dev'+url));
 }
 assert.ok(!xml.includes('metrics.html'));
});
test('every guide has unique title and canonical',()=>{
 const slugs=['csv-cleaner','remove-duplicate-csv-rows','csv-missing-values','trim-csv-whitespace'];
 const titles=[];
 for(const slug of slugs){
  const file=dist+'tools/'+slug+'.html';assert.ok(existsSync(file));
  const html=readFileSync(file,'utf8');
  assert.ok(html.includes('<link rel="canonical" href="https://data-prep.dataprep-tools.workers.dev/tools/'+slug+'.html">'));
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
