import { parseConfig } from './engine/config.js'
import {
  parseCSV,
  readContract,
  compareData,
  filterEntries,
  diffCsv,
  changeReport,
} from './csv.js'

let a, b, rules, result, filtered
async function read(file) {
  if (!file || file.size > 15 * 1024 * 1024)
    throw new Error('Choose files up to 15 MiB each.')
  return new TextDecoder('utf-8', { fatal: true }).decode(
    await file.arrayBuffer(),
  )
}
async function dataset(file, label) {
  try {
    if (!/\.(csv|tsv|txt)$/i.test(file.name))
      throw new Error('Choose CSV, TSV or TXT.')
    postMessage({
      type: 'progress',
      label: 'Parsing ' + label.toLowerCase() + ' file…',
    })
    return parseCSV(await read(file))
  } catch (error) {
    throw new Error(label + ': ' + error.message)
  }
}
function page(start) {
  const rows = filtered
    .slice(start, start + 10)
    .map((e) => ({ ...e, previous: a.rows[e.left], current: b.rows[e.right] }))
  postMessage({ type: 'page', rows, start, total: filtered.length })
}
self.onmessage = async ({ data: m }) => {
  try {
    switch (m.type) {
      case 'load': {
        a = await dataset(m.previous, 'Previous')
        b = await dataset(m.current, 'Current')
        rules = m.rules
        if (m.contract) {
          try {
            rules = readContract(await parseConfig(await read(m.contract))).rules
          } catch {
            throw new Error(
              'Choose a valid DataPrep contract v1 (up to 15 MiB).',
            )
          }
        }
        postMessage({
          type: 'schema',
          a: a.columns,
          b: b.columns,
          n: a.rows.length,
          m: b.rows.length,
          rules: rules.length,
        })
        break
      }
      case 'compare':
        result = filtered = null
        postMessage({
          type: 'progress',
          label:
            'Matching records, checking quality and computing fingerprints…',
        })
        result = await compareData(a, b, m.keys, m.renames, rules)
        filtered = result.entries
        postMessage({ type: 'summary', summary: result.summary })
        page(0)
        break
      case 'filter':
        filtered = filterEntries(result.entries, a, b, m.status, m.search)
        page(0)
        break
      case 'page':
        page(m.start)
        break
      case 'export': {
        const text =
          m.format === 'csv'
            ? diffCsv(filtered, a, b, result.summary.schema)
            : m.format === 'json'
              ? JSON.stringify(result.summary, null, 2)
              : changeReport(result.summary)
        postMessage({
          type: 'download',
          format: m.format,
          text: new Blob([text]),
        })
      }
    }
  } catch (error) {
    postMessage({ type: 'error', message: error.message, action: m.type })
  }
}
