import { trackProductEvent } from './telemetry.js'
import {processLocal} from './jobs.js'
import { contractTools, parameters } from './portability.js'
import {
  contract,
  investigate,
  ruleNames,
  operationName,

} from './csv.js'

const h = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const show = (value) =>
  '<code>' +
  h(
    JSON.stringify(
      value.length > 120 ? value.slice(0, 120) + '…' : value,
    ).replace(
      /[\u00a0\u200b-\u200d\ufeff]/g,
      (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
    ),
  ) +
  '</code>'
const stat = (label, value, detail) =>
  `<div><small>${label}</small><strong>${value}</strong><span>${detail}</span></div>`
const failureCount = (check) =>
  check.active
    ? `${check.count} failed / ${check.checked} checked`
    : 'Inactive · header absent'

export function report(data, rules, analysis) {
  const { findings, checks, missing, cells, duplicates } = analysis??investigate(
    data,
    rules,
  )
  const rows = data.rowCount??data.rows.length
  return `<div class="review">
 <div class="eyebrow smaller">DATA FORENSICS</div>
 <h1>Review data quality</h1>
 <p>These checks describe patterns. They cannot verify accuracy. Record numbers start at 1 after the header.</p>
 <section class="measures">
 ${stat('Populated cells', cells ? (((cells - missing) * 100) / cells).toFixed(1) + '%' : '—', cells - missing + ' of ' + cells + ' cells')}
 ${stat('Distinct rows', rows - duplicates, duplicates + ' repeats in ' + rows + ' rows')}
 ${stat('Rules with failures', checks.filter((c) => c.count).length, checks.filter((c) => c.active).length + ' active rules')}
 </section>
 <section class="checks">
 <h2 id="validation">Validation rules</h2>
 <p>Rules follow exact header names for this dataset. Missing markers are skipped except by Required. Unique counts exact repeats after the first. Rules flag values without blocking edits.</p>
 ${!rules.length ? '<p>No rules yet. Choose a column and a check, then add your first rule.</p>' : ''}
 <form id="add-rule"><select aria-label="Rule column" id="rule-column">${data.columns.map((c, i) => `<option value="${i}">${h(c)}</option>`).join('')}</select>
 <select aria-label="Check" id="rule-kind">${Object.entries(ruleNames)
   .map(([key, label]) => `<option value="${key}">${label}</option>`)
   .join('')}</select>
 <label id="allowed-field" hidden>Allowed values as a JSON array <input id="allowed-list" placeholder='["open","closed"]'></label>
 <span id="range-fields" hidden><input type="number" step="any" id="minimum" aria-label="Minimum" placeholder="Minimum"><input type="number" step="any" id="maximum" aria-label="Maximum" placeholder="Maximum"></span>
 <button class="primary-btn">Add rule</button></form>
 ${checks.map((c, i) => `<div class="check"><b>#${i + 1} ${h(c.column)} · ${c.title} ${h(parameters(rules[i]))}</b><span>${failureCount(c)}</span><button class="secondary-btn" data-remove-rule="${i}">Remove</button></div>`).join('')}
 ${contractTools}</section>
 <h2>Findings (${findings.length})</h2>
 <p>These patterns may be intentional. Check examples before making changes. Counts can overlap. Mixed formats include all date-like entries and mixed types include all populated entries in that column. Examples show up to three records per finding.</p>
 ${
   findings
     .map(
       (
         f,
       ) => `<article><small class="level" data-level="${f.severity}">${f.severity}</small>
 <h3>${h(f.column ?? 'All columns')} · ${f.title} (${f.count})</h3><p>${f.explanation}</p>
 ${f.examples.map((e) => `<div>Record ${e.record} &nbsp; ${show(e.value)}</div>`).join('')}
 </article>`,
     )
     .join('') || '<p>No findings for the checks run.</p>'
 }</div>`
}

export function bindRules(state, render, notify) {
  const form = document.querySelector('#add-rule')
  if (!form) return
  const selector = form.querySelector('#rule-kind')
  selector.onchange = () => {
    form.querySelector('#allowed-field').hidden = selector.value !== 'allowed'
    form.querySelector('#range-fields').hidden = selector.value !== 'range'
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    const column =
      state.data.columns[document.querySelector('#rule-column').value]
    const kind = document.querySelector('#rule-kind').value
    try {
      const rule = { column, kind }
      if (kind === 'allowed')
        rule.values = JSON.parse(form.querySelector('#allowed-list').value)
      if (kind === 'range') {
        const min = form.querySelector('#minimum'),
          max = form.querySelector('#maximum')
        if (min.value) rule.min = min.valueAsNumber
        if (max.value) rule.max = max.valueAsNumber
      }
      const next = contract([...state.rules, rule]).rules
      if (
        state.rules.some(
          (r) => JSON.stringify(r) === JSON.stringify(next.at(-1)),
        )
      )
        return notify('This rule is already active.')
      notify("Rule added. Data unchanged.")
      state.rules = next
      render()
    } catch (error) {
      notify(
        error instanceof SyntaxError
          ? 'Enter a JSON array of quoted strings.'
          : error.message,
        true,
      )
    }
  }
  document.querySelectorAll('[data-remove-rule]').forEach(
    (button) =>
      (button.onclick = () => {
        notify("Rule removed. Data unchanged.")
        state.rules = state.rules.filter(
          (_, i) => i !== Number(button.dataset.removeRule),
        )
        render()
      }),
  )
}

function changeCard(change, index) {
  const { op, affected, examples, risk, from, to } = change
  return `<article><h3>${index + 1}. ${h(operationName(op))}</h3>
 <b>${affected} record${affected === 1 ? "" : "s"} affected · ${from} → ${to} rows</b>
 <p class="risk">${risk}</p>
 ${
   examples.length
     ? `<div class="diff"><b>Record / field</b><b>Before</b><b>After</b>
 ${examples.map((e) => `<span>${e.record ?? ''} ${h(e.column)}</span>${show(e.before)}${e.after === null ? '<strong>Removed</strong>' : show(e.after)}`).join('')}</div>`
     : 'No value changes.'
 }</article>`
}

export async function reviewRecipe(state, input, commit, notify, schemaMessage = '') {
  if (!state.data) throw new Error('Load a dataset first.')
  const rules = state.rules
  const source=state.data
  const {result,changes,before,after}=await processLocal(state,'preview',{rules,recipe:input})
  if(state.data!==source||state.rules!==rules)throw new Error('Data or rules changed. Preview again.')
  if (!changes.length) return notify('No recipe steps to apply.')
  const dialog = document.createElement('dialog')
  dialog.className = 'review'
  dialog.id = 'repair-preview'
  dialog.setAttribute('aria-labelledby', 'review-title')
  dialog.innerHTML = `<header><div class="eyebrow smaller">PREVIEW ONLY</div><h2 id="review-title">Review changes</h2>
 <b>${source.rowCount} → ${result.data.rowCount} rows · ${source.columns.length} → ${result.data.columns.length} columns</b></header>
 <section class="review-scroll" tabindex="0" aria-label="Proposed changes">
 <p>Your working copy stays unchanged until you approve. Before → after shows the effect of these steps.</p>
 ${schemaMessage ? `<p><b>Pipeline v1 · ${h(schemaMessage)}</b></p>` : ''}<h3>Validation before → after</h3>
 <p>Missing cells ${before.missing} → ${after.missing} · Duplicate rows ${before.duplicates} → ${after.duplicates}</p>
 ${before.checks.map((c, i) => `<p>${h(c.column)} · ${c.title}<br>${failureCount(c)} → ${failureCount(after.checks[i])}</p>`).join('') || '<p>No rules configured. Add column checks in Data forensics.</p>'}
 <p>Removing rows can hide violations. Review the first five changes per step below. Record numbers refer to the input of each step. Long values are shortened.</p>
 ${changes.map(changeCard).join('')}
 ${changes.length > 30 ? '<p>Only the last 30 steps can be undone.</p>' : ''}
 </section>
 <footer><button class="secondary-btn" autofocus id="cancel-repair">Cancel</button><button class="primary-btn" id="approve-repair">Approve and apply</button></footer>`
  dialog.onclose = () => {
    if (dialog.returnValue !== 'apply') {
      trackProductEvent('repair_cancelled')
      notify('Preview cancelled. No changes applied.')
    }
    dialog.remove()
  }
  dialog.querySelector('#cancel-repair').onclick = () => dialog.close()
  dialog.querySelector('#approve-repair').onclick = () => {
    dialog.close("apply")
    if (state.data !== source || state.rules !== rules)
      return notify('Data or rules changed. Preview again.', true)
    try {
      commit(result, changes)
      notify(
        'Applied ' +
          changes.length +
          ' step' +
          (changes.length === 1 ? '' : 's'),
      )
    } catch (error) {
      notify(error.message, true)
    }
  }
  document.body.append(dialog)
  dialog.showModal()
  trackProductEvent('repair_previewed')
}
