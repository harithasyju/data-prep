import { investigate, type Rule } from './forensics.js'
import type { Dataset, Operation } from './model.js'
import { contract } from './portable.js'

export type AuditStep = { affected: number; from: number; to: number }
export async function fingerprint(value: unknown) {
  if (!globalThis.crypto?.subtle) return 'unavailable in this browser context'
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
}

const actions: Record<Operation['type'], string> = {
  trimWhitespace: 'Trim whitespace',
  removeDuplicates: 'Remove duplicates',
  dropColumn: 'Delete column',
  renameColumn: 'Rename column',
  standardizeCase: 'Change case',
  findReplace: 'Replace text',
  fillMissing: 'Fill missing',
  dropMissing: 'Drop missing rows',
}
export async function qualityReport(
  original: Dataset,
  data: Dataset,
  rules: Rule[],
  operations: Operation[],
  audit: AuditStep[],
) {
  if (audit.length !== operations.length)
    throw new Error('History and evidence differ.')
  const active = contract(rules)
  const lines = [
    'DataPrep Studio | Quality report v1',
    'Self-generated processing evidence. Not an independent certification or proof of accuracy.',
    'Headers, filenames, examples, parameters and cell values omitted. Rule numbers follow the current contract in both snapshots.',
    'Missing includes blank, NA, N/A, null and undefined after trimming, ignoring case. Exact repeats exclude the first occurrence.',
    'SHA-256 uses UTF-8 compact JSON of parsed objects, not uploaded or exported file bytes.',
  ]
  for (const [label, snapshot] of [
    ['BEFORE', original],
    ['AFTER', data],
  ] as const) {
    const { findings, checks, missing, cells, duplicates } = investigate(
      snapshot,
      active.rules,
    )
    const rows = snapshot.rows.length
    lines.push(
      '',
      label,
      'Rows ' + rows + ' | Columns ' + snapshot.columns.length,
      'Populated cells ' +
        (cells - missing) +
        ' / ' +
        cells +
        ' | Missing ' +
        missing +
        ' / ' +
        cells,
      'Distinct rows ' +
        (rows - duplicates) +
        ' / ' +
        rows +
        ' | Duplicate rows ' +
        duplicates +
        ' / ' +
        rows,
      'Dataset SHA-256 ' +
        (await fingerprint({ columns: snapshot.columns, rows: snapshot.rows })),
      'Validation rules (' + checks.length + ')',
    )
    checks.forEach((c, i) =>
      lines.push(
        '#' +
          (i + 1) +
          ' ' +
          c.title +
          (c.column !== null && snapshot.columns.includes(c.column)
            ? ' (column ' + (snapshot.columns.indexOf(c.column) + 1) + ')'
            : '') +
          ' | ' +
          (!c.active
            ? 'Inactive (header absent)'
            : c.checked === 0
              ? 'No eligible values'
              : c.count + ' failed / ' + c.checked + ' checked'),
      ),
    )
    lines.push('Observations (may overlap, not validation failures)')
    const totals = new Map<string, number>()
    for (const f of findings)
      if (f.severity !== 'Rule violation')
        totals.set(f.title, (totals.get(f.title) ?? 0) + f.count)
    for (const [title, count] of totals)
      lines.push(
        title +
          ' ' +
          count +
          ' / ' +
          (title === 'Exact duplicates'
            ? rows + ' rows'
            : cells + ' total cells'),
      )
    if (!totals.size) lines.push('None detected')
  }
  lines.push(
    '',
    'APPROVED HISTORY',
    'Record counts refer to each step and can overlap. Header changes affect all rows.',
  )
  operations.forEach((op, i) => {
    const step = audit[i]
    lines.push(
      i +
        1 +
        '. ' +
        actions[op.type] +
        ' | ' +
        step.affected +
        ' affected / ' +
        step.from +
        ' rows | ' +
        step.to +
        ' rows remain',
    )
  })
  if (!operations.length) lines.push('No transformations')
  lines.push(
    '',
    'Contract SHA-256 ' + (await fingerprint(active)),
    'Operations SHA-256 ' + (await fingerprint(operations)),
    'Warnings: deleting data can conceal failures. Replacements can overwrite information. Inactive rules provide no assurance. Hashes and aggregates can still be sensitive.',
  )
  return lines.join('\n') + '\n'
}
