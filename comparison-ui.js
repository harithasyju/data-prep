import { alignColumns, qualityChanges } from './csv.js'

const labels = {
  all: 'All records',
  modified: 'Modified',
  added: 'Added',
  removed: 'Removed',
  unchanged: 'Unchanged',
  moved: 'Rank changed',
  unresolved: 'Unresolved',
  missing: 'Missing key',
  duplicate: 'Duplicate key',
  ambiguous: 'Ambiguous match',
}
const markup = `<header><button class="secondary-btn" id="exit-diff">Close</button><button class="secondary-btn" hidden id="cancel-diff">Cancel task</button><div class="eyebrow smaller">DATAPREP STUDIO</div><h2 id="diff-title">Compare datasets</h2></header>
<div class="review-scroll" role="region" aria-label="Comparison workspace" tabindex="0">
<p>Files stay in this browser. Each UTF-8 CSV, TSV or TXT can contain up to 15 MiB, 100,000 records and 150 columns. Close to discard this comparison.</p>
<form id="sources">
<label>Previous dataset<input type="file" required accept=".csv,.tsv,.txt" id="previous-file"></label>
<label>Current dataset<input type="file" required accept=".csv,.tsv,.txt" id="current-file"></label>
<label>Optional contract v1 · up to 15 MiB<input type="file" accept=".json" id="comparison-contract"></label>
<button class="primary-btn">Inspect headers</button></form>
<div id="matching"></div><div id="comparison-status" role="status"></div><div id="result"></div></div>`

export function openComparison(rules, download, h) {
  const dialog = document.createElement('dialog')
  dialog.className = 'review comparison'
  dialog.setAttribute('aria-labelledby', 'diff-title')
  dialog.innerHTML = markup
  const $ = (selector) => dialog.querySelector(selector)
  const status = $('#comparison-status'),
    matching = $('#matching'),
    output = $('#result')
  const sources = $('#sources')
  const list = (values) => values.map(h).join(', ') || 'None'
  let worker, summary, timer, source
  const cancel = $('#cancel-diff')
  function busy(label) {
    cancel.hidden = !label
    status.textContent = label
  }
  cancel.onclick = () => {
    reset()
    status.textContent =
      'Cancelled. Inspect headers again to retry with the same files.'
  }
  function reset() {
    cancel.hidden = true
    source = summary = null
    clearTimeout(timer)
    worker?.terminate()
    worker = null
    matching.replaceChildren()
    output.replaceChildren()
    status.textContent = ''
  }
  dialog.oncancel = reset
  dialog.onclose = () => {
    reset()
    dialog.remove()
  }
  $('#exit-diff').onclick = () => {
    reset()
    dialog.close()
  }
  sources.onchange = reset
  sources.onsubmit = (e) => {
    e.preventDefault()
    reset()
    busy('Reading files locally…')
    let active
    try {
      active = new Worker('./compare-worker.js', { type: 'module' })
    } catch {
      busy(
        'This browser could not start the comparison worker. Try a browser with module worker support.',
      )
      return
    }
    worker = active
    active.onmessageerror = active.onerror = () => {
      if (worker === active) {
        reset()
        status.textContent =
          'Comparison worker stopped. Check browser support or try smaller files.'
      }
    }
    active.onmessage = ({ data: m }) => {
      if (active !== worker) return
      if (m.type === 'progress') {
        busy(m.label)
        return
      }
      if (m.type !== 'page') cancel.hidden = true
      if (m.type === 'schema') {
        source = m
        setup()
      }
      if (m.type === 'summary') {
        summary = m.summary
        renderSummary()
      }
      if (m.type === 'page' && $('#records')) page(m)
      if (m.type === 'download') {
        try {
          const mime = { csv: 'text/csv', txt: 'text/plain', json: 'application/json' }
          // Keep comparison outside the event stream, including download failures.
          download('dataprep-comparison.' + m.format, m.text, mime[m.format], false)
          status.textContent = 'Download requested. Check your downloads.'
        } catch {
          status.textContent = 'Could not start download. Check browser permissions and retry.'
        }
      }
      if (m.type === 'error') {
        status.textContent = m.message
        if (m.action === 'compare') $('#settings').disabled = false
      }
    }
    worker.postMessage({
      type: 'load',
      previous: $('#previous-file').files[0],
      current: $('#current-file').files[0],
      contract: $('#comparison-contract').files[0],
      rules,
    })
  }
  function mappings() {
    return Array.from(matching.querySelectorAll('select'))
      .filter((el) => el.value !== '')
      .map((el) => [
        source.a[Number(el.dataset.index)],
        source.b[Number(el.value)],
      ])
  }
  function setup() {
    const { a, b, n, m, rules } = source
    const { added, removed } = alignColumns(a, b)
    status.textContent = ''
    matching.innerHTML = `<section class="checks"><h2>Input schema · ${n} → ${m} records</h2>
  <p>Previous headers · ${list(a)}<br>Current headers · ${list(b)}</p>
  <p>Only in previous · ${list(removed)}<br>Only in current · ${list(added)}</p>
  <p>${rules} validation rules from ${$('#comparison-contract').files.length ? 'the selected contract' : 'the cleaning workspace'}. Rules use exact source headers even when a rename is confirmed.</p>
  <fieldset id="settings">
  ${
    removed.length && added.length
      ? `<h3>Possible renames</h3><p>Confirm a mapping only if both fields mean the same thing. A single pair or similar spelling is a suggestion only.</p>
  ${removed
    .map((name) => {
      const norm = (v) => v.toLowerCase().replace(/[ _-]/g, '')
      return `<label>${h(name)} → <select data-index="${a.indexOf(name)}"><option value="">Keep separate</option>${added.map((c) => `<option value="${b.indexOf(c)}">${h(c)}${(added.length === 1 && removed.length === 1) || norm(name) === norm(c) ? ' (suggested)' : ''}</option>`).join('')}</select></label>`
    })
    .join('')}`
      : ''
  }
  <h3>Match records by</h3><p>Choose one or more keys. Exact values only. Blank, NA, N/A, null and undefined markers are unresolved. Duplicate groups are never paired.</p>
  <div id="keys"></div><button class="primary-btn" id="run-comparison">Compare records</button></fieldset></section>`
    let validMappings = false
    function keys() {
      const checked = new Set(
        Array.from(
          matching.querySelectorAll('input:checked'),
          (el) => el.value,
        ),
      )
      const run = $('#run-comparison')
      try {
        const { pairs } = alignColumns(a, b, mappings())
        $('#keys').innerHTML =
          pairs
            .map(
              (p) =>
                `<label><input type="checkbox" value="${p.left}" ${checked.has(String(p.left)) ? 'checked' : ''}>${h(p.previous)}${p.previous === p.current ? '' : ' → ' + h(p.current)}</label>`,
            )
            .join('') || 'No common headers. Confirm a rename to continue.'
        validMappings = true
        run.disabled = !$('#keys input:checked')
      } catch (error) {
        status.textContent = error.message
        validMappings = false
        run.disabled = true
      }
    }
    keys()
    matching.onchange = (event) => {
      clearTimeout(timer)
      output.replaceChildren()
      status.textContent = ''
      if (event.target.tagName === 'SELECT' || !validMappings) keys()
      else $('#run-comparison').disabled = !$('#keys input:checked')
    }
    $('#run-comparison').onclick = () => {
      clearTimeout(timer)
      output.replaceChildren()
      $('#settings').disabled = true
      busy('Comparing locally…')
      worker.postMessage({
        type: 'compare',
        keys: Array.from(
          matching.querySelectorAll('input:checked'),
          (el) => a[el.value],
        ),
        renames: mappings(),
      })
    }
  }
  function renderSummary() {
    status.textContent = ''
    $('#settings').disabled = false
    const { counts: c, schema: s, problems, previous, current } = summary
    const group = c.missing + c.duplicate + c.ambiguous
    output.innerHTML = `<h2 tabindex="-1">Comparison results</h2>
  <section class="measures">${['modified', 'added', 'removed', 'unchanged', 'unresolved'].map((k) => `<div><small>${labels[k]}</small><strong>${k === 'unresolved' ? group : c[k]}</strong></div>`).join('')}</section>
  <p>${c.fields} changed cells across aligned fields · ${c.moved} records changed rank among unique matches. Added and removed columns are reported separately.</p>
  <details><summary>Changes by field</summary>${s.pairs.map((p, i) => `<div>${h(p.current)} · ${summary.edits[i]} of ${c.modified + c.unchanged} matched records</div>`).join('')}</details>
  <article><h3>Key issues · unresolved rows</h3>${problems.map((p, i) => `<div>${i ? 'Current' : 'Previous'} · ${p.missing} missing · ${p.duplicate} duplicate rows in ${p.duplicateGroups} groups · ${p.ambiguous} ambiguous counterparts</div>`).join('')}</article>
  <article><h3>Schema changes</h3>Added · ${list(s.added)}<br>Removed · ${list(s.removed)}<br>Reordered · ${list(s.reordered)}<br>Confirmed renames · ${list(summary.settings.renames.map((pair) => pair.join(' → ')))}</article>
  <details open><summary>Quality changes</summary><p>Counts over eligible totals. Positive percentage-point changes signal higher rates. Different schemas or inactive checks can affect comparisons.</p>
  <div class="quality-grid"><b>Measure</b><b>Previous</b><b>Current</b><b>Δ pp</b>
  ${qualityChanges(summary)
    .map(
      (q) =>
        `<span>${h(q.label)}</span><span>${q.previous}</span><span>${q.current}</span><b class="${q.delta > 0 ? 'worse' : ''}">${q.delta === null ? '—' : (q.delta > 0 ? '+' : '') + q.delta.toFixed(2)}</b>`,
    )
    .join('')}</div></details>
  <details><summary>Dataset fingerprints · SHA-256</summary>Previous ${previous.sha256}<br>Current ${current.sha256}</details>
  <div class="portable"><button class="secondary-btn" data-format="txt">Change report</button><button class="secondary-btn" data-format="json">JSON summary</button><button class="secondary-btn" data-format="csv">Filtered CSV</button></div>
  <p>Report and JSON include headers and hashes. CSV includes changed values and record numbers for filtered changes and unresolved rows. CSV limit · 200,000 records or 32 Mi code units of cell content. Review before sharing.</p>
  <div class="portable"><select id="diff-filter" aria-label="Record status">${Object.entries(
    labels,
  )
    .map(([k, v]) => `<option value="${k}">${v}</option>`)
    .join(
      '',
    )}</select><input type="search" id="diff-search" aria-label="Search both datasets" placeholder="Search either version"></div>
  <div class="portable"><button class="secondary-btn" id="back-page">Previous</button><span id="matches" role="status"></span><button class="secondary-btn" id="forward-page">Next</button></div>
  <p>Compare previous and current values by field. A dash (—) means absent. Empty quotes ("") mean an empty cell.</p><div id="records"></div>`
    output.querySelector('h2').focus()
    const filter = () =>
      worker.postMessage({
        type: 'filter',
        status: $('#diff-filter').value,
        search: $('#diff-search').value,
      })
    $('#diff-filter').onchange = filter
    $('#diff-search').oninput = () => {
      clearTimeout(timer)
      timer = setTimeout(filter, 180)
    }
    output.querySelectorAll('[data-format]').forEach(
      (btn) =>
        (btn.onclick = () => {
          if (btn.dataset.format === 'csv') {
            clearTimeout(timer)
            filter()
          }
          busy('Preparing download…')
          worker.postMessage({ type: 'export', format: btn.dataset.format })
        }),
    )
  }
  function page({ rows, start, total }) {
    $('#matches').textContent = total
      ? `${start + 1}–${start + rows.length} of ${total}`
      : 'No matching records'
    $('#back-page').disabled = start === 0
    $('#forward-page').disabled = start + rows.length >= total
    $('#back-page').onclick = () =>
      worker.postMessage({ type: 'page', start: start - 10 })
    $('#forward-page').onclick = () =>
      worker.postMessage({ type: 'page', start: start + 10 })
    const { schema: s, previous: a, current: b } = summary
    const columns = [
      ...s.pairs,
      ...s.removed.map((previous) => ({
        previous,
        left: a.columns.indexOf(previous),
      })),
      ...s.added.map((current) => ({
        current,
        right: b.columns.indexOf(current),
      })),
    ]
    const value = (v) => (v === undefined ? '—' : h(JSON.stringify(v)))
    $('#records').innerHTML = rows
      .map((e) => {
        const fields = columns.map((p) => {
          const old = e.previous?.[p.left],
            now = e.current?.[p.right]
          return `<div class="compare-line ${old !== now ? 'changed' : ''}"><b>${old !== now ? "Changed · " : ""}${h(p.previous ?? p.current)}${p.previous && p.current && p.previous !== p.current ? ' → ' + h(p.current) : ''}</b><code>${value(old)}</code><code>${value(now)}</code></div>`
        })
        return `<article><h3>${labels[e.status]}${e.moved ? ' · rank changed' : ''} · ${e.fields} edited field${e.fields === 1 ? "" : "s"}</h3><div class="compare-line"><b>Field</b><b>Previous ${e.left >= 0 ? '#' + (e.left + 1) : ''}</b><b>Current ${e.right >= 0 ? '#' + (e.right + 1) : ''}</b></div>${fields.join('')}</article>`
      })
      .join('')
  }
  document.body.append(dialog)
  dialog.showModal()
}
