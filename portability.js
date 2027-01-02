import { parseConfig } from './engine/config.js'
import { trackProductEvent } from './telemetry.js'
import {processLocal} from './jobs.js'
import {
  contract,
  readContract,
  pipeline,
  pipelineRecipe,


} from './csv.js'

export const historyTools = `<section class="review"><section class="checks">
<h2 id="pipelines">Reusable pipelines</h2>
<p>Save the original headers and approved steps. Imported pipelines check the current headers before preview. JSON can contain sensitive settings.</p>
<div class="portable"><button class="secondary-btn" id="save-pipeline">Save pipeline</button><button class="secondary-btn" id="load-pipeline">Import pipeline</button></div><p id="pipeline-status" role="alert"></p>
<h2 id="reports">Quality report</h2><p>Before is the file you opened. After includes only approved changes. Compare the original and current data under the same rules. The report omits raw values and filenames. Review counts and hashes before sharing.</p>
<button class="primary-btn" id="save-report">Download quality report</button>
</section></section>`

export const contractTools = `<h2>Data contract</h2>
<p>Save these rules and reapply them to another dataset. Contract files include headers, limits and allowed values. Add Required column to flag absent headers and Required to flag missing values.</p>
<div class="portable"><button class="secondary-btn" id="save-contract">Save contract</button><button class="secondary-btn" id="load-contract">Import contract</button></div>`

export function parameters(rule) {
  if (rule.kind === 'allowed') return JSON.stringify(rule.values)
  if (rule.kind === 'range')
    return (rule.min ?? '−∞') + ' to ' + (rule.max ?? '∞')
  return ''
}

function importFile(state, readText, apply, notify) {
  const target = state.data,
    rules = state.rules
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json,application/json'
  input.onchange = async () => {
    const file = input.files[0]
    if (!file) return
    try {
      if (file.size > 15 * 1024 * 1024)
        throw new Error('Maximum JSON size is 15 MiB.')
      const doc = await parseConfig(await readText(file))
      if (target !== state.data || rules !== state.rules)
        throw new Error('Data or rules changed. Import again.')
      await apply(doc)
    } catch (error) {
      notify(
        error instanceof SyntaxError ? 'Invalid JSON file.' : error.message,
        true,
      )
    }
  }
  input.click()
}

async function reviewContract(state, doc, render, notify) {
  const { rules } = readContract(doc)
  const source = state.data,
    previous = state.rules
  const checks=await processLocal(state,'validate',{rules})
  if(state.data!==source||state.rules!==previous)throw new Error('Data or rules changed. Import again.')
  const dialog = document.createElement('dialog')
  dialog.className = 'review'
  dialog.setAttribute('aria-label', 'Review contract')
  dialog.innerHTML = `<header><h2>Replace current rules?</h2>Review the incoming contract against this dataset. Data stays unchanged.</header>
 <section class="review-scroll" tabindex="0" aria-label="Contract details"><pre></pre></section>
 <footer><button class="secondary-btn" autofocus>Cancel</button><button class="primary-btn" id="apply-contract">Apply contract</button></footer>`
  dialog.querySelector('pre').textContent =
    checks
      .map(
        (c, i) =>
          '#' +
          (i + 1) +
          ' ' +
          c.column +
          ' · ' +
          c.title +
          ' ' +
          parameters(rules[i]) +
          ' — ' +
          (c.active
            ? c.count + ' failed / ' + c.checked + ' checked'
            : 'Inactive · absent header'),
      )
      .join('\n') || 'Empty contract. All existing rules will be cleared.'
  dialog.onclose = () => dialog.remove()
  dialog.querySelector('button').onclick = () => dialog.close()
  dialog.querySelector('#apply-contract').onclick = () => {
    dialog.close()
    if (state.data !== source || state.rules !== previous)
      return notify('Data or rules changed. Import again.', true)
    state.rules = rules
    notify('Contract applied. Rules updated, dataset unchanged.')
    render()
  }
  document.body.append(dialog)
  dialog.showModal()
}

export function bindPortable(
  state,
  { on, readText, download, render, notify, review },
) {
  function save(name, generate) {
    try {
      const json = JSON.stringify(generate(), null, 2)
      if (new Blob([json]).size > 15 * 1024 * 1024)
        throw new Error('JSON exceeds the 15 MiB import limit.')
      download('dataprep-' + name + '.json', json, 'application/json')
    } catch (error) {
      notify(error.message, true)
    }
  }
  on('save-contract', () => save('contract', () => contract(state.rules)))
  on('save-pipeline', () =>
    save('pipeline', () => pipeline(state.original.columns, state.operations)),
  )
  on('load-contract', () =>
    importFile(
      state,
      readText,
      (doc) => reviewContract(state, doc, render, notify),
      notify,
    ),
  )
  on('load-pipeline', () =>
    importFile(
      state,
      readText,
      (doc) => {
        document.querySelector('#pipeline-status').textContent = ''
        const { recipe, message } = pipelineRecipe(doc, state.data.columns)
        return review(recipe, message)
      },
      (message, error) => {
        const status = document.querySelector('#pipeline-status')
        if (status) status.textContent = message
        else notify(message, error)
      },
    ),
  )
  on('save-report', async () => {
    const { data, rules, operations, audit } = state
    try {
      const text = await processLocal(state,'report',{rules,audit})
      if (
        data !== state.data ||
        rules !== state.rules ||
        operations !== state.operations
      )
        throw new Error('Dataset changed. Download again.')
      download('dataprep-quality.txt', text, 'text/plain;charset=utf-8')
      trackProductEvent('quality_report_requested')
      notify('Quality report download requested. Data unchanged.')
    } catch (error) {
      notify(error.message, true)
    }
  })
}
