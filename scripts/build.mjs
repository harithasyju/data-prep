import { cpSync, mkdirSync } from 'node:fs'
mkdirSync('dist',{recursive:true})
for(const file of ['index.html','styles.css','app.js','csv.js']) cpSync(file,`dist/${file}`)
cpSync('public','dist',{recursive:true})
console.log('Built static site in dist/')
