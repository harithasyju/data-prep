import { readFileSync, writeFileSync } from 'node:fs';
const file='dist/index.html';
let html=readFileSync(file,'utf8');
const base='https://data-prep.dataprep-tools.workers.dev/';
const canonical=`<link rel="canonical" href="${base}">`;
if(!html.includes('rel="canonical"')) html=html.replace('</head>',`${canonical}<meta property="og:url" content="${base}"><meta name="robots" content="index,follow"></head>`);
const toolLink='<a href="/tools/csv-cleaner.html" class="nav-link">CSV guides</a>';
if(!html.includes('/tools/csv-cleaner.html')) html=html.replace('<nav>',`<nav>${toolLink}`);
writeFileSync(file,html);
// Keep private administrative reporting out of organic search results.
const metrics='dist/metrics.html';
let privateHtml=readFileSync(metrics,'utf8');
if(!privateHtml.includes('name="robots"')) privateHtml=privateHtml.replace('</head>','<meta name="robots" content="noindex,nofollow"></head>');
writeFileSync(metrics,privateHtml);
