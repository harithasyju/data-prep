import {processLocal,dispose,cancelPending} from './jobs.js'
import {openComparison} from './comparison-ui.js'
import {historyTools,bindPortable} from './portability.js'
import {report,bindRules,reviewRecipe} from './review.js';
import { operationName, exampleCSV } from './csv.js';
import { trackProductEvent, eventForOperation } from './telemetry.js';

const $ = selector => document.querySelector(selector);
const els = { app: $('#app'), file: $('#file-input'), notice: $('#notice') };
const state = { original:null, data:null, past:[], future:[], operations:[], filename:'dataset.csv', tab:'overview', filter:'', selected:'', page:0, sort:null };
const ICONS={spark:'✦',upload:'↥',check:'✓',undo:'↶',redo:'↷',download:'↓',arrow:'→',trash:'×',info:'ⓘ'};
const h = (value) => String(value??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const count = x => new Intl.NumberFormat('en-US').format(x);
const notify = (message, isError=false) => { if(message==='Superseded')return; els.notice.textContent=message;els.notice.className='toast show'+(isError?' error':'');clearTimeout(notify.timer);notify.timer=setTimeout(()=>els.notice.className='toast',3500) };
const download = (name, content, mime) => {const blob=new Blob([content],{type:mime});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)};
const track = (event) => { try { const k='dataprep-local-usage';const data=JSON.parse(localStorage.getItem(k)||'{}');data[event]=(data[event]||0)+1;localStorage.setItem(k,JSON.stringify(data)); }catch{} };

function sample() {
  return handleFile(new File([exampleCSV], 'sample-customers.csv'), 'sample')
}
async function handleFile(file, source = 'file') {
  clearTimeout(searchTimer)
  if (!file) return
  if (!/\.(csv|tsv|txt)$/i.test(file.name))
    return notify('Choose a .csv, .tsv or .txt file.', true)
  if (file.size > 15 * 1024 * 1024)
    return notify('Maximum file size is 15 MiB.', true)
  try {
    const { data, view, session } = await processLocal(
      { file, operations: [] },
      'load',
    )
    Object.assign(state, {
      session,
      file,
      data,
      original: data,
      filename: file.name,
      rules: [],
      audit: [],
      past: [],
      future: [],
      operations: [],
      page: 0,
      tab: 'overview',
      selected: data.columns[0],
      filter: '',
      sort: null,
    })
    cachedData = data
    cachedOverview = view
    render()
    track('datasets_opened')
    trackProductEvent(source === 'sample' ? 'sample_opened' : 'csv_opened')
    notify(count(data.rowCount) + ' rows loaded successfully')
  } catch (error) {
    if (error.message !== 'Superseded') notify(error.message, true)
  }
}
async function readText(file) {
  const bytes = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error('Please save the file as UTF-8 and try again.')
  }
}

function commitRecipe({ data, operations, history }, changes) {
  if (!operations.length) return 0
  const ops = state.operations.concat(operations)
  const audit = state.audit.concat(
    changes.map(({ affected, from, to }) => ({ affected, from, to })),
  )
  const snapshots = history.map((step) => ({
    data: step.data,
    audit: audit.slice(0, state.operations.length + step.index),
    ops: ops.slice(0, state.operations.length + step.index),
  }))
  const previous = { ...state }
  Object.assign(state, {
    data,
    audit,
    operations: ops,
    past: state.past.concat(snapshots).slice(-30),
    future: [],
    page: 0,
  })
  try {
    render()
  } catch (error) {
    Object.assign(state, previous)
    render()
    throw error
  }
  for (const op of operations) {
    track('transformations')
    trackProductEvent(eventForOperation(op.type))
  }
  return operations.length
}

async function mutate(op) {
  clearTimeout(searchTimer)
  try {
    await reviewRecipe(
      state,
      { version: 1, operations: [op] },
      commitRecipe,
      notify,
    )
  } catch (error) {
    notify(error.message, true)
  }
}
function undo() {
  if (!state.past.length) return
  state.future.push({
    data: state.data,
    ops: state.operations,
    audit: state.audit,
  })
  const p = state.past.pop()
  state.data = p.data
  state.operations = p.ops
  state.audit = p.audit
  render()
  notify('Last change undone')
}
function redo() {
  if (!state.future.length) return
  state.past.push({
    data: state.data,
    ops: state.operations,
    audit: state.audit,
  })
  const p = state.future.pop()
  state.data = p.data
  state.operations = p.ops
  state.audit = p.audit
  render()
  notify('Change restored')
}
async function exportClean(spreadsheetSafe = true) {
  clearTimeout(searchTimer)
  try {
    if (!state.data) return
    const csv = await processLocal(state, 'export', { safe: spreadsheetSafe })
    download(
      state.filename.replace(/\.(csv|tsv|txt)$/i, '') + '-cleaned.csv',
      csv,
      'text/csv;charset=utf-8',
    )
    track('exports')
    trackProductEvent('csv_exported')
    notify('Clean CSV downloaded')
  } catch (error) {
    notify(error.message, true)
  }
}
function exportRecipe() {
  download(
    'dataprep-recipe.json',
    JSON.stringify({ version: 1, operations: state.operations }, null, 2),
    'application/json',
  )
  notify('Cleaning recipe downloaded')
}
async function importRecipe(file) {
  const target = state.data
  try {
    if (file.size > 15 * 1024 * 1024)
      throw new Error('Maximum recipe size is 15 MB.')
    const text = await readText(file)
    if (target !== state.data) throw new Error('Dataset changed. Please retry.')
    await reviewRecipe(state, JSON.parse(text), commitRecipe, notify)
  } catch (error) {
    notify(
      error instanceof SyntaxError ? 'Invalid recipe JSON.' : error.message,
      true,
    )
  }
}

let cachedData,
  cachedOverview,
  view,
  searchTimer,
  generation = 0
const stat=(label,val,sub,icon)=>`<div class="stat"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><strong>${val}</strong><small>${sub}</small></div>`;
const landing=()=>`<section class="hero"><div class="eyebrow"><span class="pulse"></span> THE DATA CLEANING WORKSPACE</div><h1>Messy CSVs in.<br><em>Clean data out.</em></h1><p>Fix missing values, remove duplicates, and standardize messy datasets in seconds. No signup. No uploads to a server. Just better data.</p><div class="hero-badges"><span>✧ 100% browser-based</span><span>◈ Free to use</span><span>♢ No account needed</span></div></section><section id="drop-zone" class="drop-zone" tabindex="0" role="button" aria-label="Upload a CSV file"><div class="drop-icon">↥</div><h2>Drop your CSV file here</h2><p>or <span class="fake-link">browse files</span> from your computer</p><small>CSV, TSV or TXT · 15 MiB · 100,000 rows · 150 columns · processed locally</small></section><button id="open-comparison" class="secondary-btn compare-landing">⇄ Compare two datasets</button><div class="divider-word">OR TRY IT OUT</div><button class="sample-btn" id="sample-btn"><span class="sample-icon">▤</span><span><strong>Explore with sample data</strong><small>Load a messy customer dataset and try every feature</small></span><span>→</span></button><div class="section-head"><div><div class="eyebrow smaller">MADE FOR YOUR WORKFLOW</div><h2>Everything your dataset needs.</h2></div><p>Practical cleanup tools without spreadsheets, scripts, or complicated setup.</p></div><div class="feature-grid"><div class="feature-card"><div class="feature-icon purple">▦</div><h3>Instant data profiling</h3><p>Spot missing values, duplicates and column types before touching a single row.</p></div><div class="feature-card"><div class="feature-icon blue">⚡</div><h3>One-click transformations</h3><p>Trim spaces, standardize text, fill missing values and drop duplicates.</p></div><div class="feature-card"><div class="feature-icon green">↶</div><h3>Undo with confidence</h3><p>Review changes, roll back operations, and download a reusable cleaning recipe.</p></div></div><section class="how" id="how-it-works"><div class="section-head"><div><div class="eyebrow smaller">HOW IT WORKS</div><h2>Three steps to cleaner data.</h2></div></div><div class="steps"><div><b>01</b><h3>Bring your data</h3><p>Drag in a CSV, TSV or TXT file. The file stays on your device.</p></div><div><b>02</b><h3>Clean it up</h3><p>Explore issues and apply the fixes that make sense to you.</p></div><div><b>03</b><h3>Take it with you</h3><p>Export your cleaned CSV and reuse your transformation recipe.</p></div></div></section>`;
function operationForm(){const cols=state.data.columns;const options=cols.map(c=>`<option value="${h(c)}" ${c===state.selected?'selected':''}>${h(c)}</option>`).join('');return `<div class="op-panel"><div class="panel-title">CLEANING TOOLS <span>8 OPERATIONS</span></div><div class="tool-group"><label class="tool-label">QUICK FIXES</label><button class="tool-button" data-op="dedupe"><span class="tool-ico">⊞</span><span><b>Remove duplicates</b><small>Remove identical rows</small></span><span>→</span></button><button class="tool-button" data-op="trim"><span class="tool-ico">⌁</span><span><b>Trim whitespace</b><small>Clean spaces in all columns</small></span><span>→</span></button><button class="tool-button" data-op="dropall"><span class="tool-ico">⊘</span><span><b>Drop incomplete rows</b><small>Keep only complete records</small></span><span>→</span></button></div><div class="tool-group"><label class="tool-label" for="column-select">COLUMN TOOLS</label><select id="column-select">${options}</select><div class="two-col"><button class="small-tool" data-op="lower">a↓ <span>Lowercase</span></button><button class="small-tool" data-op="upper">A↑ <span>Uppercase</span></button><button class="small-tool" data-op="title">Aa <span>Title case</span></button><button class="small-tool" data-op="dropcol">⊖ <span>Delete column</span></button></div><label class="field-label" for="fill-strategy">Fill missing values</label><select id="fill-strategy"><option value="custom">With custom text</option><option value="mean">With numeric mean</option><option value="median">With numeric median</option></select><div class="field-row"><input id="fill-input" placeholder="Replacement value"/><button class="action-small" data-op="fill">Fill</button></div><label class="field-label" for="rename-input">Rename column</label><div class="field-row"><input id="rename-input" placeholder="New column name"/><button class="action-small" data-op="rename">Rename</button></div><label class="field-label" for="find-input">Find and replace (exact text)</label><input id="find-input" placeholder="Find text"/><div class="field-row"><input id="replace-input" placeholder="Replace with"/><button class="action-small" data-op="replace">Replace</button></div><button class="outline-wide" data-op="dropselected">Drop rows missing this column</button></div></div>`}
function overview(){const d=state.data,p=view.profile;const issues=p.columns.filter(c=>c.missing>0);return `<div class="workspace-head"><div><div class="bread">Workspace <span>/</span> ${h(state.filename)}</div><h1>Dataset overview <span class="dataset-tag">CSV</span></h1><p>Understand your data at a glance and fix what needs attention.</p></div><div class="workspace-actions"><button class="secondary-btn" id="new-file">↥ New file</button><button class="primary-btn" id="export-btn">↓ Export CSV</button></div></div><div class="stats-grid">${stat('Total rows',count(p.rowCount),'Records in your dataset','▤')}${stat('Columns',count(p.columnCount),'Fields detected','▥')}${stat('Missing values',count(p.missingCells),`${p.missingPercent.toFixed(1)}% of cells`,'◇')}${stat('Duplicate rows',count(p.duplicateRows),'Exact matches','⊞')}</div><div class="content-grid"><section class="surface"><div class="surface-head"><div><h2>Data health</h2><p>Completeness by column</p></div><span class="pill">${p.columns.length} columns</span></div><div class="health-list">${p.columns.map(c=>`<div class="health-row"><div class="health-info"><b title="${h(c.name)}">${h(c.name)}</b><span>${c.missing} missing</span></div><div class="progress"><div style="width:${c.completeness}%;background:${c.completeness>=90?'#23ae8c':c.completeness>=70?'#e5a84d':'#e7777a'}"></div></div><strong>${c.completeness}%</strong></div>`).join('')}</div></section><section class="surface insights"><div class="surface-head"><div><h2>Data insights</h2><p>What we found</p></div><span class="insight-icon">✦</span></div>${p.duplicateRows?`<div class="insight-item"><span class="insight-dot warn">!</span><div><strong>${count(p.duplicateRows)} duplicate rows</strong><p>Identical records may affect your analysis.</p></div></div>`:''}${issues.length?`<div class="insight-item"><span class="insight-dot warn">!</span><div><strong>${issues.length} columns with missing data</strong><p>Consider filling values or removing incomplete records.</p></div></div>`:''}<div class="insight-item"><span class="insight-dot success">✓</span><div><strong>${p.columnCount} columns profiled</strong><p>Column types and completeness are ready for review.</p></div></div>${!p.duplicateRows&&!issues.length?`<div class="clean-message">Looks great! No missing cells or exact duplicate rows found.</div>`:''}<button class="outline-wide" id="view-columns">Explore column details →</button></section></div><section class="surface preview"><div class="surface-head"><div><h2>Dataset preview</h2><p>Showing the first ${Math.min(8,d.rowCount)} of ${count(d.rowCount)} records</p></div><button class="text-btn" id="view-rows">View all rows →</button></div>${dataTable(view.sample,d.columns,0)}</section>`}
function dataTable(rows,cols,offset=0){return `<div class="table-wrap"><table><thead><tr><th class="row-index">#</th>${cols.map(c=>`<th>${h(c)}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map((r,i)=>`<tr><td class="row-index">${offset+i+1}</td>${r.map(v=>`<td class="${v.trim()===''?'missing':''}" title="${h(v)}">${v.trim()===''?'—':h(v)}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${cols.length+1}" class="empty-table">No rows to display</td></tr>`}</tbody></table></div>`}
function tableView(){const d=state.data;const {rows,total,page,pages}=view;state.page=page;const start=page*30;return `<div class="workspace-head"><div><div class="bread">Workspace <span>/</span> Data explorer</div><h1>Explore your data</h1><p>Search and inspect your cleaned dataset.</p></div><button class="primary-btn" id="export-btn">↓ Export CSV</button></div><section class="surface"><div class="surface-head"><div><h2>All records</h2><p>${count(total)} matching rows · ${d.columns.length} columns</p></div><div class="search-wrap">⌕ <input id="table-search" placeholder="Search any cell..." value="${h(state.filter)}" aria-label="Search dataset"/></div></div>${dataTable(rows,d.columns,start)}<div class="pagination"><span>Page ${state.page+1} of ${pages}</span><div><button id="prev-page" ${state.page===0?'disabled':''}>← Previous</button><button id="next-page" ${state.page===pages-1?'disabled':''}>Next →</button></div></div><div class="table-tip">Tip: Search matches cell contents. Source data is only in this browser session.</div></section>`}
function columnView(){const d=state.data,p=view.profile;return `<div class="workspace-head"><div><div class="bread">Workspace <span>/</span> Column explorer</div><h1>Column insights</h1><p>Understand individual fields and their quality.</p></div><button class="primary-btn" id="export-btn">↓ Export CSV</button></div><div class="column-card-grid">${p.columns.map(c=>`<div class="surface column-card"><div class="column-header"><span class="column-badge">${c.type==='number'?'#':c.type==='date'?'◷':'Aa'}</span><span class="pill">${c.type}</span></div><h3>${h(c.name)}</h3><div class="column-metrics"><div><small>Complete</small><strong>${c.completeness}%</strong></div><div><small>Unique</small><strong>${count(c.unique)}</strong></div><div><small>Missing</small><strong>${count(c.missing)}</strong></div></div><div class="progress"><div style="width:${c.completeness}%;background:#3c83f6"></div></div><small class="example-label">EXAMPLE VALUES</small><p class="examples">${c.examples.map(h).join(' · ')||'No values available'}</p></div>`).join('')}</div>`}
function historyView(){return `<div class="workspace-head"><div><div class="bread">Workspace <span>/</span> History</div><h1>Cleaning history</h1><p>A transparent record of every transformation in this session.</p></div><div class="workspace-actions"><button class="secondary-btn" id="export-raw">Export raw CSV</button><button class="secondary-btn" id="import-recipe">↥ Apply recipe</button><button class="secondary-btn" id="export-recipe">↓ Save recipe</button><button class="primary-btn" id="export-btn">↓ Export CSV</button></div></div><section class="surface history-surface">${state.operations.length?state.operations.map((op,i)=>`<div class="history-step"><div class="step-number">${i+1}</div><div><strong>${h(operationName(op))}</strong><p>Applied to your local dataset</p></div><span class="pill success-pill">✓ Applied</span></div>`).join(''):`<div class="history-empty"><div>↶</div><h2>No changes yet</h2><p>Use the cleaning tools to start transforming your data. Your steps will appear here.</p></div>`}</section><div class="recipe-note">♢ Recipes contain operation settings, not your dataset. Export a recipe to save and repeat your workflow.</div>${historyTools}`}
function workspace(){return `<div class="workspace-shell"><aside class="sidebar"><div class="sidebar-label">WORKSPACE</div><button class="side-link ${state.tab==='overview'?'active':''}" data-tab="overview">▦ <span>Overview</span></button><button class="side-link ${state.tab==='forensics'?'active':''}" data-tab="forensics">◎ <span>Data forensics</span></button><button class="side-link ${state.tab==='table'?'active':''}" data-tab="table">▤ <span>Data explorer</span></button><button class="side-link ${state.tab==='columns'?'active':''}" data-tab="columns">▥ <span>Column insights</span></button><button class="side-link ${state.tab==='history'?'active':''}" data-tab="history">↶ <span>History <small>${state.operations.length}</small></span></button><button id="open-comparison" class="side-link">⇄ <span>Compare datasets</span></button><div class="sidebar-bottom"><div class="privacy-card"><span>♢</span><strong>Your data is private.</strong><p>Everything runs locally in your browser. Files are never sent to our servers.</p></div><button class="side-new" id="start-over">+ Start new dataset</button></div></aside><main class="workspace-main">${!view&&state.tab!=='history'?'<p role="status">Preparing view…</p>':state.tab==='overview'?overview():state.tab==='forensics'?report(state.data,state.rules,view):state.tab==='table'?tableView():state.tab==='columns'?columnView():historyView()}<footer class="workspace-foot"><span>DataPrep Studio · Local processing</span><span>${count(state.data.rowCount)} rows · ${state.data.columns.length} columns</span></footer></main>${operationForm()}</div><div class="floating-actions"><button id="undo-btn" title="Undo" ${!state.past.length?'disabled':''}>↶ Undo</button><button id="redo-btn" title="Redo" ${!state.future.length?'disabled':''}>↷ Redo</button></div>`}
function draw() {
  els.app.innerHTML = state.data ? workspace() : landing()
  bind()
}
function render(searching = false) {
  clearTimeout(searchTimer)
  const token = ++generation
  cancelPending()
  const { data, tab, rules, page, filter, sort } = state
  view = null
  if (!data) {
    dispose()
    cachedData = cachedOverview = null
    Object.assign(state, {
      file: null,
      original: null,
      past: [],
      future: [],
      operations: [],
      audit: [],
      rules: [],
      filename: '',
      filter: '',
      selected: '',
    })
    return draw()
  }
  if (!data.columns.includes(state.selected)) state.selected = data.columns[0]
  if (tab === 'history') return draw()
  if ((tab === 'overview' || tab === 'columns') && data === cachedData) {
    view = cachedOverview
    return draw()
  }
  if (!searching) draw()
  processLocal(state, tab, { rules, page, filter, sort })
    .then((result) => {
      if (token !== generation) return
      view = result
      if (tab === 'overview' || tab === 'columns') {
        cachedData = data
        cachedOverview = result
      }
      const input = $('#table-search')
      const cursor =
        searching && input === document.activeElement
          ? input.selectionStart
          : null
      draw()
      if (cursor !== null) {
        const next = $('#table-search')
        next.focus()
        next.setSelectionRange(cursor, cursor)
      }
    })
    .catch((error) => {
      if (token !== generation || error.message === 'Superseded') return
      state.tab = 'history'
      draw()
      notify(error.message + ' Select the view to retry.', true)
    })
}
function bind(){
 $('#open-comparison').onclick=()=>{
   clearTimeout(searchTimer)
   openComparison(state.data?state.rules:[],download,h)
 }
 if(!state.data){const dz=$('#drop-zone');dz.addEventListener('click',()=>els.file.click());dz.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();els.file.click()}});dz.addEventListener('dragover',e=>{e.preventDefault();dz.classList.add('dragging')});dz.addEventListener('dragleave',()=>dz.classList.remove('dragging'));dz.addEventListener('drop',e=>{e.preventDefault();dz.classList.remove('dragging');handleFile(e.dataTransfer.files[0])});$('#sample-btn').addEventListener('click',()=>sample());return}
 document.querySelectorAll('[data-tab]').forEach(x=>x.addEventListener('click',()=>{state.tab=x.dataset.tab;render()}));
 bindRules(state,render,notify)
 if(state.tab!=='history'&&!view) $('.op-panel').inert=true
 const on=(id,fn)=>{const el=$('#'+id);if(el)el.addEventListener('click',fn)};
 bindPortable(state,{on,readText,download,render,notify,review:(recipe,message)=>reviewRecipe(state,recipe,commitRecipe,notify,message)})
 on('export-btn',()=>exportClean())
 on('export-raw',()=>{
   if(confirm('Raw CSV may run formulas in spreadsheet apps. Download unprotected values?')) exportClean(false)
 })
 on('export-recipe',exportRecipe);on('import-recipe',()=>$('#recipe-input').click());on('undo-btn',undo);on('redo-btn',redo);on('new-file',()=>els.file.click());on('start-over',()=>{if(confirm('Start over? Your current unsaved dataset and history will be cleared.')){state.data=null;state.original=null;render()}});
 on('view-columns',()=>{state.tab='columns';render()});on('view-rows',()=>{state.tab='table';render()});
 on('prev-page',()=>{state.page--;render()});on('next-page',()=>{state.page++;render()});
 const search=$('#table-search')
 if(search)search.addEventListener('input',e=>{
   state.filter=e.target.value
   state.page=0
   clearTimeout(searchTimer)
   // Invalidate a late page without rebuilding the worker for every keystroke.
   generation++
   searchTimer=setTimeout(()=>render(true),130)
 })
 const column=$('#column-select');column.addEventListener('change',e=>state.selected=e.target.value);
 $('#fill-strategy').addEventListener('change',e=>{$('#fill-input').disabled=e.target.value!=='custom';$('#fill-input').placeholder=e.target.value==='custom'?'Replacement value':'Calculated automatically'});
 document.querySelectorAll('[data-op]').forEach(el=>el.addEventListener('click',()=>{const col=state.selected;switch(el.dataset.op){case'dedupe':mutate({type:'removeDuplicates'});break;case'trim':mutate({type:'trimWhitespace',column:'*'});break;case'dropall':mutate({type:'dropMissing',column:'*'});break;case'lower':case'upper':case'title':mutate({type:'standardizeCase',column:col,mode:el.dataset.op});break;case'dropcol':mutate({type:'dropColumn',column:col});break;case'dropselected':mutate({type:'dropMissing',column:col});break;case'fill':mutate({type:'fillMissing',column:col,strategy:$('#fill-strategy').value,value:$('#fill-input').value});break;case'rename':mutate({type:'renameColumn',column:col,value:$('#rename-input').value});break;case'replace':mutate({type:'findReplace',column:col,find:$('#find-input').value,replace:$('#replace-input').value});break}}));
}
$('#recipe-input').addEventListener('change',async e=>{const file=e.target.files[0];if(file)await importRecipe(file);e.target.value=''});
els.file.addEventListener('change',e=>{handleFile(e.target.files[0]);e.target.value=''});
$('#brand').addEventListener('click',()=>{if(state.data&&!confirm('Leave your current dataset? Unsaved changes will be lost.'))return;state.data=null;render()});
$('#nav-open').addEventListener('click',()=>els.file.click());
$('#sample-nav').addEventListener('click',()=>sample());
$('#privacy-link').addEventListener('click',()=>{$('#privacy-dialog').showModal()});
$('#privacy-close').addEventListener('click',()=>$('#privacy-dialog').close());
render();
