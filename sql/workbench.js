import { checkSources, PAGE, quote } from './engine.js'

const layout = `
<header><div><div class="eyebrow">SQLITE · LOCAL SESSION</div>
<h2 id="sql-title">SQL workbench</h2></div>
<button id="sql-close" class="secondary-btn">Close</button></header>
<div class="sql-status"><span id="sql-message" role="status">Add a table to start. Closing clears tables, results and history.</span>
<button id="sql-cancel" class="secondary-btn" hidden>Cancel</button></div>
<div class="sql-body" tabindex="0" role="region" aria-label="SQL tools and results">
<div class="sql-grid">
<section><h3>Tables</h3>
<label for="sql-name">New table name</label>
<input id="sql-name" maxlength="40" value="data1" spellcheck="false" autocomplete="off">
<div class="sql-actions"><button class="primary-btn" id="sql-add">Choose CSV</button>
<button class="secondary-btn" id="sql-current">Use cleaned copy</button></div>
<input id="sql-file" type="file" accept=".csv,.txt,.tsv" hidden>
<p>Add one CSV, TSV or TXT at a time. Up to 4 tables, 15 MiB, 100,000 rows and 2 million cells combined. 150 columns per table.</p>
<div id="sql-schema"></div></section>
<section><h3>Query</h3>
<div class="sql-actions"><label>Examples<select id="sql-examples"></select></label>
<label>Recent queries<select id="sql-history"><option value="">This session</option></select></label></div>
<label for="sql-editor">SQL statement</label>
<textarea id="sql-editor" rows="6" maxlength="16000" spellcheck="false" autocomplete="off" autocapitalize="off" aria-describedby="sql-help">SELECT * FROM "data1" LIMIT 100</textarea>
<div class="sql-actions"><button class="primary-btn" id="sql-run">Run query</button><small>Ctrl / ⌘ + Enter</small></div>
<p id="sql-help">One SELECT or WITH query. Inputs are TEXT, including dates. Empty cells become NULL. Use CAST for arithmetic. Check joins and conversions before relying on totals.</p>
<details><summary>Limits and export behavior</summary>
<p>Only a final semicolon is accepted. No writes, extensions or external files. Run only SQL you trust. Use ORDER BY for repeatable results. Queries time out after 10 seconds.</p>
<p>Up to 10,000 rows, 100,000 cells or 2 million text units. CSV exports the retained rows only. NULL and empty strings both export as blanks. Formula-like cells are protected. REAL uses floating-point precision.</p></details>
</section></div>
<section id="sql-results" hidden><div class="sql-actions"><h3 tabindex="-1">Results</h3>
<button class="secondary-btn" id="sql-export">Export results CSV</button></div>
<p id="sql-info"></p><div class="table-wrap" tabindex="0" role="region" aria-label="Query records"><table aria-label="SQL results"><thead></thead><tbody></tbody></table></div>
<div class="sql-actions"><button class="secondary-btn" id="sql-prev">Previous</button><span id="sql-page"></span><button class="secondary-btn" id="sql-next">Next</button></div></section>
</div>`

function element(tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

export function openSQL(snapshot, download, converted) {
  const dialog = document.createElement('dialog')
  dialog.className = 'sql-dialog'
  dialog.setAttribute('aria-labelledby', 'sql-title')
  dialog.innerHTML = layout
  const $ = (selector) => dialog.querySelector(selector)
  const button = (id) => $('#sql-' + id)
  const editor = button('editor'),
    message = button('message'),
    output = button('results')
  let worker,
    timer,
    busy = false,
    sources = [],
    result,
    index = 0
  const history = []
  button('current').hidden = !snapshot

  function controls() {
    button('cancel').hidden = !busy
    button('add').disabled = button('current').disabled =
      busy || sources.length >= 4
    button('name').disabled = busy
    button('run').disabled = busy || !sources.length
    button('export').disabled = busy || !result || editor.value !== result.sql
    button('prev').disabled = busy || !index
    button('next').disabled =
      busy || !result || (index + 1) * PAGE >= result.count
    editor.readOnly = busy
    for (const el of dialog.querySelectorAll('select,#sql-schema button'))
      el.disabled = busy
  }
  function stop() {
    clearTimeout(timer)
    worker?.terminate()
    worker = null
    result = null
    output.hidden = true
    busy = false
    controls()
  }
  function fail(reason) {
    stop()
    message.textContent =
      reason +
      (sources.length
        ? ' Run again to reload the approved tables.'
        : ' Try adding a table again.')
  }

  function renderSchema(tables) {
    const schema = button('schema')
    schema.replaceChildren()
    for (const { name, columns, rows } of tables) {
      const details = document.createElement('details')
      details.append(
        element(
          'summary',
          name + ' · ' + rows + ' rows · ' + columns.length + ' fields',
        ),
      )
      for (const col of columns) {
        const insert = element('button', quote(col) + ' · TEXT')
        insert.title = 'Insert column at cursor'
        insert.onclick = () => {
          editor.setRangeText(
            quote(col),
            editor.selectionStart,
            editor.selectionEnd,
            'end',
          )
          edited()
          editor.focus()
        }
        details.append(insert)
      }
      schema.append(details)
    }
    const a = tables[0],
      first = quote(a.columns[0]),
      from = quote(a.name)
    const examples = button('examples')
    examples.replaceChildren(new Option('Choose example', ''))
    for (const table of tables)
      examples.add(
        new Option(
          'Preview ' + table.name,
          'SELECT * FROM ' + quote(table.name) + ' LIMIT 100',
        ),
      )
    examples.add(
      new Option(
        'Group and count',
        `SELECT ${first}, COUNT(*) AS records\nFROM ${from}\nGROUP BY 1 ORDER BY records DESC`,
      ),
    )
    examples.add(
      new Option(
        'Filter missing',
        `SELECT * FROM ${from}\nWHERE ${first} IS NULL`,
      ),
    )
    if (tables.length > 1) {
      const b = tables[1]
      examples.add(
        new Option(
          'Join first columns',
          `SELECT a.*, b.* FROM ${from} AS a\nJOIN ${quote(b.name)} AS b\nON a.${first} = b.${quote(b.columns[0])}\nLIMIT 100`,
        ),
      )
    }
    if (
      tables.length === 1 &&
      editor.value === 'SELECT * FROM "data1" LIMIT 100'
    )
      editor.value = examples.options[1].value
    let next = 1
    while (tables.some((t) => t.name.toLowerCase() === 'data' + next)) next++
    button('name').value = 'data' + next
  }

  function page(data) {
    index = data.index
    const body = $('tbody')
    body.replaceChildren()
    for (const row of data.rows) {
      const tr = body.insertRow()
      for (const value of row) {
        const td = tr.insertCell()
        if (value === null) td.append(element('em', 'NULL'))
        else if (value.length > 160) {
          const details = document.createElement('details')
          details.append(
            element('summary', value.slice(0, 120) + '…'),
            element('span', value),
          )
          td.append(details)
        } else td.textContent = value
      }
    }
    button('page').textContent = result.count
      ? 'Page ' + (index + 1) + ' of ' + Math.ceil(result.count / PAGE)
      : 'No matching rows'
    message.textContent =
      button('page').textContent + ' · ' + button('info').textContent
  }

  function results(data, sql) {
    result = { ...data, sql }
    output.hidden = false
    const header = $('thead')
    header.replaceChildren()
    const tr = header.insertRow()
    data.columns.forEach((column, i) => {
      const th = element('th', column)
      th.scope = 'col'
      th.append(element('small', data.types[i]))
      tr.append(th)
    })
    button('info').textContent =
      `${data.count} rows · ${data.ms} ms · observed SQLite types${data.truncated ? ' · Limit reached. Display and export include only this prefix.' : ''}`
    page(data)
    history.unshift(sql)
    history.length = Math.min(history.length, 15)
    button('history').replaceChildren(
      new Option('This session', ''),
      ...history.map((q, i) => new Option(i + 1 + '. ' + q.slice(0, 60), q)),
    )
    $('#sql-results h3').focus()
  }

  function job(action, options = {}) {
    if (busy) return
    busy = true
    if (action === 'query' || action === 'load') {
      result = null
      output.hidden = true
    }
    controls()
    message.textContent = 'Preparing local workspace…'
    try {
      const fresh = !worker
      const active = (worker ??= new Worker(
        new URL('./worker.js', import.meta.url),
        { type: 'module' },
      ))
      active.onerror = active.onmessageerror = (event) => {
        event.preventDefault()
        if (worker === active)
          fail('SQLite worker unavailable. Check WebAssembly support.')
      }
      active.onmessage = ({ data }) => {
        if (worker !== active) return
        if (data.progress) {
          message.textContent = data.progress + '…'
          return
        }
        clearTimeout(timer)
        busy = false
        if (data.error) {
          if (!data.queryError) return fail(data.error)
          message.textContent = data.error + ' Check your query and retry.'
        } else if (action === 'load') {
          sources = options.sources
          renderSchema(data.value)
          message.textContent =
            'Table added. Choose an example or run your query.'
        } else if (action === 'query') results(data.value, options.sql)
        else if (action === 'page') page(data.value)
        else {
          try {
            download(
              'query-results.csv',
              data.value,
              'text/csv;charset=utf-8',
              false,
            )
            message.textContent = 'CSV download requested.'
          } catch {
            message.textContent =
              'Could not start download. Check permissions and retry.'
          }
        }
        controls()
      }
      timer = setTimeout(
        () => fail('SQL task timed out.'),
        action === 'load' ? 30000 : 10000,
      )
      active.postMessage({ action, ...(fresh ? { sources } : {}), ...options })
    } catch {
      fail('Unable to start SQL task.')
    }
  }

  function add(source) {
    if (!source || busy) return
    const next = [...sources, { ...source, name: button('name').value.trim() }]
    try {
      checkSources(next)
    } catch (e) {
      message.textContent = e.message
      return
    }
    job('load', { sources: next })
  }
  button('add').onclick = () => button('file').click()
  button('file').onchange = (e) => {
    const file = e.target.files[0]
    if (file) add({ file })
    e.target.value = ''
  }
  button('current').onclick = () => add(snapshot)
  button('cancel').onclick = () =>
    fail('Cancelled. No changes to cleaning data.')
  button('close').onclick = () => dialog.close()
  dialog.oncancel = stop
  dialog.onclose = () => {
    stop()
    dialog.remove()
  }
  button('run').onclick = () => job('query', { sql: editor.value })
  function edited() {
    if (result && editor.value !== result.sql) {
      result = null
      output.hidden = true
      message.textContent = 'Query changed. Run to refresh results.'
      controls()
    }
  }
  editor.oninput = edited
  editor.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault()
      button('run').click()
    }
  }
  button('examples').onchange = button('history').onchange = (e) => {
    if (e.target.value) editor.value = e.target.value
    edited()
    e.target.selectedIndex = 0
    editor.focus()
  }
  button('prev').onclick = () => job('page', { index: index - 1 })
  button('next').onclick = () => job('page', { index: index + 1 })
  button('export').onclick = () => job('export')
  controls()
  document.body.append(dialog)
  dialog.showModal()
  if (converted) add({ file: converted })
}
