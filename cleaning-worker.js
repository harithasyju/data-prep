import {
  parseCSV,
  profileData,
  investigate,
  measureQuality,
  validateRules,
  serializeCSV,
  qualityReport,
  stageWithHistory,
} from './csv.js'
import { stageOperation } from './engine/operations.js'

// A worker is a disposable cache. Only the UI can approve an operation log.
let session, original, current, revision
function progress(label) {
  postMessage({ progress: label })
}
function descriptor(data, id) {
  return { columns: data.columns, rowCount: data.rows.length, id }
}
function overview(data) {
  progress('Profiling columns and duplicate rows')
  return { profile: profileData(data), sample: data.rows.slice(0, 8) }
}
async function restore(m) {
  if (session !== m.session) {
    progress('Reading UTF-8 file')
    const bytes = await m.file.arrayBuffer()
    let text
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new Error('Please save the file as UTF-8 and try again.')
    }
    progress('Parsing records')
    original = parseCSV(text)
    session = m.session
    current = original
    revision = 0
  }
  if (revision !== m.revision) {
    progress('Restoring approved changes')
    let data = original
    current = original
    revision = 0
    for (const op of m.operations) data = stageOperation(data, op)
    current = data
    revision = m.revision
  }
}
function table({ filter, page, sort }) {
  const q = filter.toLowerCase()
  let rows = current.rows
  if (q)
    rows = rows.filter((row) => row.some((v) => v.toLowerCase().includes(q)))
  if (sort) {
    const index = current.columns.indexOf(sort.column)
    rows = rows.slice().sort((a, b) => {
      const x = a[index] ?? '',
        y = b[index] ?? ''
      return (
        sort.direction *
        (Number.isFinite(Number(x)) && Number.isFinite(Number(y)) && x && y
          ? Number(x) - Number(y)
          : x.localeCompare(y))
      )
    })
  }
  const pages = Math.max(1, Math.ceil(rows.length / 30))
  page = Math.min(page, pages - 1)
  return {
    page,
    pages,
    total: rows.length,
    rows: rows.slice(page * 30, page * 30 + 30),
  }
}
function preview(m) {
  const changes = []
  const snapshot = (data, index) =>
    descriptor(data, index === 0 ? revision : m.id + '-' + index)
  const staged = stageWithHistory(
    current,
    m.recipe,
    snapshot,
    changes,
    (i, total) => progress('Previewing step ' + i + ' of ' + total),
  )
  progress('Checking quality before and after')
  const checks = (data) => {
    const { checks, missing, duplicates } = measureQuality(data, m.rules)
    return {
      checks: checks.map((c) => ({ ...c, count: c.failed })),
      missing,
      duplicates,
    }
  }
  const before = checks(current),
    after = checks(staged.data)
  // The dialog only displays 120 characters. Do not send whole removed rows.
  for (const step of changes)
    for (const example of step.examples) {
      example.before = example.before.slice(0, 121)
      if (example.after !== null) example.after = example.after.slice(0, 121)
    }
  current = staged.data
  revision = m.id
  return {
    changes,
    before,
    after,
    result: { ...staged, data: descriptor(current, revision) },
  }
}
async function execute(m) {
  await restore(m)
  switch (m.action) {
    case 'load':
      return { data: descriptor(current, 0), view: overview(current) }
    case 'overview':
    case 'columns':
      return overview(current)
    case 'table':
      return table(m)
    case 'forensics':
      progress('Checking patterns and validation rules')
      return investigate(current, m.rules)
    case 'validate':
      progress('Validating proposed contract')
      return validateRules(current, m.rules)
    case 'preview':
      return preview(m)
    case 'report':
      progress('Checking both snapshots and computing SHA-256')
      return new Blob(
        [
          await qualityReport(
            original,
            current,
            m.rules,
            m.operations,
            m.audit,
          ),
        ],
        { type: 'text/plain;charset=utf-8' },
      )
    case 'export':
      progress('Encoding CSV records')
      return new Blob([serializeCSV(current, { spreadsheetSafe: m.safe })], {
        type: 'text/csv;charset=utf-8',
      })
    default:
      throw new Error('Unsupported operation.')
  }
}
self.onmessage = async ({ data }) => {
  try {
    postMessage({ value: await execute(data) })
  } catch (error) {
    postMessage({
      error: error.message || 'Processing failed. Try a smaller file.',
    })
  }
}
