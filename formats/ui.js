export function openFormats(snapshot, download, clean, sql, workflow) {
  const dialog = document.createElement('dialog')
  dialog.className = 'sql-dialog format-dialog'
  dialog.setAttribute('aria-labelledby', 'format-title')
  dialog.innerHTML = `<header><h2 id="format-title">Data formats</h2><button class="secondary-btn" id="fmt-close">Close</button></header>
<div class="sql-status" role="status" id="fmt-status">Local session · Closing clears the preview.</div>
<div class="sql-body" tabindex="0" role="region" aria-label="Conversion tools">
<section><h3>Choose a source</h3>
<p>XLSX, JSON, JSONL or Parquet · 5 MB · 20,000 rows · 100 fields · 200,000 cells. No uploads.</p>
<fieldset><legend>JSON objects</legend><label><input id="fmt-flat" type="checkbox"> Flatten nested objects to path keys on next import. Arrays stay nested. Export keeps flat keys.</label></fieldset>
<label>Local file<input id="fmt-file" type="file" accept=".xlsx,.json,.jsonl,.parquet"></label>
<div id="fmt-sheets" hidden><label>Worksheet<select id="fmt-sheet"></select></label></div>
<div class="sql-actions"><button class="secondary-btn" id="fmt-current">Preview cleaned copy</button><button class="secondary-btn" hidden id="fmt-cancel">Cancel</button></div></section>
<section id="fmt-preview" hidden><h3 tabindex="-1" id="fmt-title"></h3>
<p>First six rows · First 100 characters per value</p>
<div tabindex="0" role="region" aria-label="Typed preview" style="overflow:auto"><table><thead></thead><tbody></tbody></table></div>
<h3>Export a copy</h3>
<p>Excel uses plain text for numbers and nested data. Blank cells combine null and missing. Workbook styles, formulas and metadata are discarded. Dates stay as stored text or serial numbers. JSON keeps number tokens but other readers may round them. Parquet requires flat, consistent types and supports integer JSON numbers only.</p>
<label>Output format<select id="fmt-output"><option>json</option><option>jsonl</option><option>xlsx</option><option>parquet</option></select></label>
<div class="sql-actions"><button id="fmt-save" class="primary-btn">Download copy</button></div>
<h3>Use as text</h3>
<label><input id="fmt-agree" type="checkbox"> Convert values to text and nested data to JSON. Missing, null and empty become blank. SQL treats blanks as NULL and may rename duplicate headers. Cleaning starts a new history.</label>
<div class="sql-actions"><button id="fmt-clean" class="secondary-btn">Open in cleaning</button><button id="fmt-sql" class="secondary-btn">Open in SQL</button><button id="fmt-workflow" class="secondary-btn">Open in workflows</button></div></section></div>`
  const $ = (id) => dialog.querySelector('#fmt-' + id)
  let worker,
    timer,
    busy = false,
    ready = false
  function controls() {
    for (const id of [
      'file',
      'flat',
      'current',
      'sheet',
      'save',
      'agree',
      'output',
    ])
      $(id).disabled = busy
    $('workflow').disabled =
      $('sql').disabled =
      $('clean').disabled =
        busy || !$('agree').checked
    $('cancel').hidden = !busy
    $('preview').hidden = !ready
  }
  function stop(message) {
    worker?.terminate()
    worker = null
    clearTimeout(timer)
    ready = busy = false
    $('sheets').hidden = true
    controls()
    $('status').textContent = message
  }
  function preview(data) {
    $('title').textContent =
      data.source.toUpperCase() +
      ' · ' +
      data.count +
      ' rows · ' +
      data.columns.length +
      ' fields'
    for (const [selector, rows] of [
      ['thead', [data.columns.map((c, i) => c + ' · ' + data.types[i])]],
      ['tbody', data.sample],
    ]) {
      const section = dialog.querySelector(selector)
      section.replaceChildren()
      for (const row of rows) {
        const tr = section.insertRow()
        for (const value of row) {
          const cell = document.createElement(
            selector === 'thead' ? 'th' : 'td',
          )
          if (selector === 'thead') cell.scope = 'col'
          cell.textContent = value
          tr.append(cell)
        }
      }
    }
    ready = true
    controls()
    $('title').focus()
  }
  function run(request, target) {
    if (busy) return
    if (!target) {
      ready = false
      $('agree').checked = false
      if (request.action !== 'sheet') $('sheets').hidden = true
    }
    busy = true
    controls()
    $('status').textContent = 'Processing locally…'
    try {
      const active = (worker ??= new Worker(
        new URL('./worker.js', import.meta.url),
        { type: 'module' },
      ))
      active.onerror = active.onmessageerror = () => {
        if (worker === active)
          stop('Worker unavailable. Retry with a smaller file.')
      }
      active.onmessage = async ({ data }) => {
        if (worker !== active) return
        clearTimeout(timer)
        busy = false
        controls()
        $('status').textContent =
          data.error || 'Ready. Your cleaning data is unchanged.'
        if (data.error) return
        if (data.sheets) {
          $('sheet').replaceChildren(
            new Option('Select a sheet', ''),
            ...data.sheets.map((s, i) => new Option(s, String(i))),
          )
          $('sheets').hidden = false
          $('sheet').focus()
        } else if (data.bytes) {
          try {
            if (target === 'export') {
              download(
                'converted.' + request.format,
                data.bytes,
                'application/octet-stream',
                false,
              )
              $('status').textContent = 'Download requested.'
            } else {
              dialog.close()
              await (
                target === 'sql'
                  ? sql
                  : target === 'workflow'
                    ? workflow
                    : clean
              )(new File([data.bytes], 'converted.csv'))
            }
          } catch {
            $('status').textContent = 'Could not start transfer.'
          }
        } else preview(data)
      }
      timer = setTimeout(() => stop('Timed out. Try a smaller file.'), 20000)
      active.postMessage(request)
    } catch {
      stop('Unable to start local processing.')
    }
  }
  $('file').onchange = (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    const format = file.name.split('.').pop().toLowerCase()
    if (!['json', 'jsonl', 'xlsx', 'parquet'].includes(format))
      return stop('Choose XLSX, JSON, JSONL or Parquet.')
    run({ file, format, flatten: $('flat').checked })
  }
  $('current').hidden = !snapshot
  $('current').onclick = () => run({ ...snapshot, format: 'cleaned' })
  $('sheet').onchange = (e) => {
    if (e.target.value === '') {
      ready = false
      controls()
    } else run({ action: 'sheet', sheet: Number(e.target.value) })
  }
  $('agree').onchange = controls
  $('save').onclick = () =>
    run({ action: 'export', format: $('output').value }, 'export')
  for (const id of ['clean', 'sql', 'workflow'])
    $(id).onclick = () => run({ action: 'bridge' }, id)
  $('cancel').onclick = () => stop('Cancelled. Select a source to retry.')
  $('close').onclick = () => dialog.close()
  dialog.onclose = () => {
    stop('')
    dialog.remove()
  }
  controls()
  document.body.append(dialog)
  dialog.showModal()
}
