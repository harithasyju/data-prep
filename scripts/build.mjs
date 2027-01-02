import { cpSync, mkdirSync } from 'node:fs'
mkdirSync('dist',{recursive:true})
cpSync('engine','dist/engine',{recursive:true})
cpSync('sql','dist/sql',{recursive:true})
cpSync('formats','dist/formats',{recursive:true})
cpSync('workflows','dist/workflows',{recursive:true})
for(const file of ['index.html','styles.css','app.js','onboarding.js','review.js','portability.js','comparison-ui.js','compare-worker.js','cleaning-worker.js','jobs.js','csv.js','telemetry.js']) cpSync(file,`dist/${file}`)
cpSync('public','dist',{recursive:true})
console.log('Built static site in dist/')

// SEO: update generated files only, preserving existing index.html verification and analytics tags.
await import('./seo.mjs');
