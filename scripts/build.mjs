import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
mkdirSync('dist',{recursive:true})
cpSync('engine','dist/engine',{recursive:true})
for(const file of ['index.html','styles.css','app.js','onboarding.js','review.js','portability.js','comparison-ui.js','compare-worker.js','cleaning-worker.js','jobs.js','csv.js','telemetry.js']) cpSync(file,`dist/${file}`)
cpSync('public','dist',{recursive:true})
console.log('Built static site in dist/')

// Update the in-app privacy disclosure in the generated site without overwriting
// the existing production index.html (which contains the user's analytics beacon).
const path='dist/index.html';
const original=readFileSync(path,'utf8');
const old='A limited local usage counter may be stored in your browser\'s localStorage; it is not sent anywhere and cannot be used as proof of overall user engagement.';
const replacement='The app records aggregate counts of successful CSV imports, sample loads, cleaning actions, and CSV exports on our Cloudflare backend. Only a predefined event name is transmitted: no file contents, filenames, column names, values, or session identifiers are collected by this product analytics feature. These counts do not identify unique visitors. Separate Cloudflare Web Analytics tracks page visits and performance.';
if (!original.includes(replacement)) {
  if (!original.includes(old)) throw Error('Privacy notice changed; update the privacy copy before building.');
  writeFileSync(path, original.replace(old,replacement));
}

// SEO: update generated files only, preserving existing index.html verification and analytics tags.
await import('./seo.mjs');
