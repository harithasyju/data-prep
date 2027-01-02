import { documentJSON, validate, limits } from './engine.js'
import { readContract } from '../engine/portable.js'
const actions = {
  profile: 'Profile quality',
  trimWhitespace: 'Trim whitespace',
  standardizeCase: 'Change case',
  dropMissing: 'Remove missing rows',
  removeDuplicates: 'Remove duplicates',
}
const step = (id, kind, params = {}) => ({ id, kind, params, after: null })
function element(tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
function select(values, current, change) {
  const control = document.createElement('select')
  for (const [value, label] of values) control.add(new Option(label, value))
  control.value = current
  control.onchange = () => change(control.value)
  return control
}
export function openWorkflow(download, initial) {
  const d = document.createElement('dialog')
  d.className = 'sql-dialog flow'
  d.setAttribute('aria-labelledby', 'wf-title')
  d.innerHTML = `<header><h2 id="wf-title">Workflow builder</h2><button class="secondary-btn" id="wf-close">Close</button></header>
<div class="sql-status" tabindex="0" role="region" aria-label="Workflow progress"><span role="status" id="wf-status">Choose data or load a saved definition. Everything runs locally.</span><button hidden id="wf-cancel" class="secondary-btn">Cancel</button></div>
<div class="sql-body" tabindex="0" role="region" aria-label="Workflow tools">
<fieldset id="wf-edit"><legend>Source and plan</legend>
<p>Preview a separate copy. Cleaning history stays unchanged. Closing discards this session.</p>
<p>CSV, TSV or TXT · 5 MB · 20,000 rows · 100 fields · 200,000 cells. For Excel, JSON or Parquet start in Data formats and approve conversion to text.</p>
<label>Local dataset<input id="wf-file" type="file" accept=".csv,.tsv,.txt"></label>
<label>Load workflow v1<input id="wf-load" type="file" accept=".json"></label>
<div id="wf-builder" hidden>
<h3>Ordered stages</h3><p id="wf-schema"></p>
<p>Inferred types are estimates. Replay requires the same ordered headers and estimates. Missing includes blanks, NA, N/A, null and undefined. Validation checks the rows at its position. Later edits can invalidate earlier checks.</p>
<ol id="wf-list"></ol>
<div class="sql-actions"><label>Add a stage<select id="wf-kind"></select></label><button id="wf-add" class="secondary-btn">Add stage</button></div>
<label>Append validation from a DataPrep contract v1<input id="wf-contract" type="file" accept=".json"></label>
<p>Up to 24 stages and 100 rules. Definitions include headers and rule parameters. Review before sharing.</p>
<div class="sql-actions"><button id="wf-run" class="primary-btn">Check and preview</button><button id="wf-save" class="secondary-btn">Save workflow</button><button id="wf-reset" class="secondary-btn">New plan from source</button></div>
</div></fieldset>
<section hidden id="wf-result"><h3 tabindex="-1" id="wf-heading">Execution preview</h3>
<div id="wf-counts"></div>
<p>Examples show at most 80 characters. CSV protection can prefix formula-like text with an apostrophe. Fingerprints describe local processing only.</p>
<label><input type="checkbox" id="wf-agree"> I reviewed changes and possible data loss. Export a separate CSV.</label>
<div class="sql-actions"><button id="wf-export" class="primary-btn">Download CSV</button><button id="wf-report" class="secondary-btn">Download summary</button></div></section></div>`
  const $ = (id) => d.querySelector('#wf-' + id)
  let plan,
    file,
    worker,
    timer,
    result,
    closed = false
  function status(message) {
    $('status').textContent = message
  }
  function clear() {
    result = null
    $('result').hidden = true
    $('agree').checked = false
    $('export').disabled = true
  }
  function stop() {
    worker?.terminate()
    worker = null
    clearTimeout(timer)
    $('edit').disabled = false
    $('cancel').hidden = true
  }
  function update(message = 'Plan changed. Preview again.') {
    clear()
    plan.steps.forEach((s, i) => (s.after = i ? plan.steps[i - 1].id : null))
    try {
      validate(plan)
      status(message)
    } catch (e) {
      status(e.message)
    }
  }
  function render(message, focus) {
    update(message)
    $('builder').hidden = false
    $('schema').textContent =
      'Expected fields · ' +
      plan.schema.map((c) => c.name + ' (' + c.inferred + ')').join(', ')
    $('list').replaceChildren()
    plan.steps.forEach(({ id, kind, params: p }, i) => {
      const item = element('li', '')
      const title = element(
        'h4',
        id +
          ' · ' +
          (kind === 'clean'
            ? actions[p.type]
            : {
                import: 'Read delimited text',
                profile: actions.profile,
                validate: 'Check contract',
                export: 'Protected CSV',
              }[kind]),
      )
      title.tabIndex = -1
      item.append(title)
      $('list').append(item)
      if (kind === 'import' || kind === 'export') return
      function field(label, control) {
        const l = element('label', label)
        l.append(control)
        item.append(l)
      }
      if (kind === 'clean' && 'column' in p) {
        const cols = plan.schema.map((c) => [c.name, c.name])
        if (p.type !== 'standardizeCase') cols.unshift(['*', 'All fields'])
        field(
          'Column for ' + id,
          select(cols, p.column, (v) => {
            p.column = v
            update()
          }),
        )
        if (p.mode)
          field(
            'Case for ' + id,
            select(
              ['upper', 'lower', 'title'].map((x) => [x, x]),
              p.mode,
              (v) => {
                p.mode = v
                update()
              },
            ),
          )
      }
      if (kind === 'validate') {
        const details = element('details', '')
        details.append(
          element('summary', p.rules.length + ' rules · Review parameters'),
          element('pre', JSON.stringify(p.rules, null, 2)),
        )
        item.append(details)
      }
      const bar = element('div', '')
      bar.className = 'sql-actions'
      item.append(bar)
      for (const [label, delta] of [
        ['Move up', -1],
        ['Move down', 1],
        ['Remove', 0],
      ]) {
        const b = element('button', label)
        b.className = 'secondary-btn'
        b.setAttribute('aria-label', label + ' ' + id)
        b.disabled = i + delta === 0 || i + delta === plan.steps.length - 1
        b.onclick = () => {
          const [s] = plan.steps.splice(i, 1)
          if (delta) plan.steps.splice(i + delta, 0, s)
          render(undefined, i + delta)
        }
        bar.append(b)
      }
    })
    if (focus != null) $('list').children[focus]?.firstChild.focus()
    $('run').disabled = $('reset').disabled = !file
  }
  function append(kind, params) {
    if (plan.steps.length >= limits.steps)
      return status('Remove a stage first. Maximum 24.')
    let n = 1
    while (plan.steps.some((s) => s.id === 'step' + n)) n++
    plan.steps.splice(-1, 0, step('step' + n, kind, params))
    render(undefined, plan.steps.length - 2)
  }
  function show(data) {
    result = data
    $('counts').replaceChildren()
    for (const s of data.report.stages) {
      const note = data.preview.find((p) => p.id === s.id)
      const box = element('div', '')
      box.append(
        element(
          'h4',
          s.id +
            ' · ' +
            (s.operation ? actions[s.operation] : s.kind) +
            ' · ' +
            s.before +
            ' → ' +
            s.after +
            ' rows',
        ),
      )
      if (note) {
        box.append(element('p', s.affected + ' affected. ' + note.risk))
        for (const [a, b] of note.examples)
          box.append(
            element(
              'pre',
              JSON.stringify(a) +
                ' → ' +
                (b === null ? 'removed' : JSON.stringify(b)),
            ),
          )
      }
      if (s.cells !== undefined)
        box.append(
          element(
            'p',
            s.missingCells +
              ' missing / ' +
              s.cells +
              ' cells · ' +
              s.duplicateRows +
              ' duplicate rows',
          ),
        )
      if (s.rules)
        box.append(
          element(
            'p',
            s.rules
              .map(
                (r, i) =>
                  r.kind +
                  ' rule ' +
                  (i + 1) +
                  ' · ' +
                  r.checked +
                  ' checked' +
                  (!r.checked ? ' (no values tested)' : ''),
              )
              .join(' · '),
          ),
        )
      $('counts').append(box)
    }
    $('result').hidden = false
    $('heading').focus()
    status('Preview complete. No data changed.')
  }
  function job(newPlan = false) {
    clear()
    try {
      if (!newPlan) validate(plan)
      $('edit').disabled = true
      $('cancel').hidden = false
      status('Starting local worker…')
      const active = (worker = new Worker(
        new URL('./worker.js', import.meta.url),
        { type: 'module' },
      ))
      function fail(reason) {
        if (active === worker) {
          stop()
          status(
            reason + ' No output released. Retry or select another source.',
          )
        }
      }
      active.onerror = active.onmessageerror = () => fail('Worker unavailable.')
      active.onmessage = ({ data }) => {
        if (worker !== active) return
        if (data.progress) return status(data.progress)
        if (data.error) return fail(data.error)
        stop()
        if (data.schema) {
          plan = {
            kind: 'dataprep-workflow',
            version: 1,
            schema: data.schema,
            steps: [
              step('source', 'import', { format: 'csv' }),
              step('initial', 'profile'),
              step('output', 'export', { format: 'csv' }),
            ],
          }
          render('Source inspected. Add stages or preview.')
        } else show(data)
      }
      timer = setTimeout(() => fail('Timed out.'), 30000)
      active.postMessage({ file, plan: newPlan ? null : plan })
    } catch (e) {
      stop()
      status(e.message)
    }
  }
  function choose(f) {
    file = f
    clear()
    if (!plan) job(true)
    else {
      $('run').disabled = $('reset').disabled = false
      status('Source changed. Preview to check compatibility.')
    }
  }
  for (const [key, label] of Object.entries(actions))
    $('kind').add(new Option(label, key))
  $('add').onclick = () => {
    const type = $('kind').value
    if (type === 'profile') return append('profile', {})
    const params = { type }
    if (type === 'standardizeCase')
      Object.assign(params, { mode: 'upper', column: plan.schema[0].name })
    else if (type !== 'removeDuplicates') params.column = '*'
    append('clean', params)
  }
  for (const id of ['file', 'load', 'contract'])
    $(id).onchange = async (e) => {
      const f = e.target.files[0]
      e.target.value = ''
      if (!f) return
      if (id === 'file') return choose(f)
      clear()
      $('edit').disabled = true
      try {
        if (f.size > limits.definitionBytes)
          throw Error('Use a definition up to 64 KiB.')
        const doc = documentJSON(
          new TextDecoder('utf-8', { fatal: true }).decode(
            await f.arrayBuffer(),
          ),
        )
        if (closed) return
        if (id === 'load') {
          plan = validate(doc)
          render('Plan loaded. Review stages before previewing.')
        } else append('validate', readContract(doc))
      } catch (e) {
        status('Definition rejected. ' + e.message)
      } finally {
        $('edit').disabled = false
      }
    }
  function save(name, content, type = 'application/json') {
    try {
      download(name, content, type, false)
      status('Download requested.')
    } catch {
      status('Could not download. Check browser permissions.')
    }
  }
  $('save').onclick = () => {
    try {
      save('workflow.json', JSON.stringify(validate(plan)))
    } catch (e) {
      status(e.message)
    }
  }
  $('run').onclick = () => job()
  $('reset').onclick = () => {
    if (confirm('Replace the plan with a new one from this source?')) job(true)
  }
  $('agree').onchange = () => ($('export').disabled = !$('agree').checked)
  $('export').onclick = () => {
    if (result && $('agree').checked)
      save('workflow.csv', result.blob, 'text/csv;charset=utf-8')
  }
  $('report').onclick = () =>
    save('workflow-summary.json', JSON.stringify(result.report, null, 2))
  $('cancel').onclick = () => {
    stop()
    clear()
    status('Cancelled. No data changed. Retry or select a source.')
  }
  $('close').onclick = () => d.close()
  d.onclose = () => {
    closed = true
    stop()
    d.remove()
  }
  document.body.append(d)
  d.showModal()
  if (initial) choose(initial)
}
