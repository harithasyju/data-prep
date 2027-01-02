import { parse } from '../formats/json.js'
import { parseCSV } from '../engine/parse.js'
import { profileData } from '../engine/profile.js'
import { pipeline, readContract } from '../engine/portable.js'
import { stageOperation } from '../engine/operations.js'
import { describeChange } from '../engine/changes.js'
import { validateRules } from '../engine/forensics.js'
import { serializeCSV } from '../engine/serialize.js'
import { fingerprint } from '../engine/evidence.js'

export const limits = {
  bytes: 5000000,
  rows: 20000,
  fields: 100,
  cells: 200000,
  steps: 24,
  rules: 100,
  definitionBytes: 65536,
  outputBytes: 15000000,
}
export const operations = [
  'trimWhitespace',
  'removeDuplicates',
  'dropMissing',
  'standardizeCase',
]
const size = (s) => new TextEncoder().encode(s).length
function requireValue(ok, message) {
  if (!ok) throw Error(message)
}
function exact(value, keys) {
  requireValue(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
    'Missing or unexpected workflow fields.',
  )
}
// Use the duplicate-aware interchange parser before constructing ordinary configuration objects.
export function documentJSON(text) {
  requireValue(
    size(text) <= limits.definitionBytes,
    'Definition exceeds 64 KiB.',
  )
  function convert(v) {
    if (v instanceof Map)
      return Object.fromEntries([...v].map(([key, x]) => [key, convert(x)]))
    if (Array.isArray(v)) return v.map(convert)
    if (v?.kind === 'numeric') {
      const n = Number(v.raw)
      requireValue(
        Number.isFinite(n) &&
          String(n) === v.raw &&
          (!Number.isInteger(n) || Number.isSafeInteger(n)),
        'Use canonical finite JSON numbers and safe integer bounds.',
      )
      return n
    }
    return v
  }
  try {
    return convert(parse(text.replace(/^\uFEFF/, '')))
  } catch {
    throw Error(
      'Invalid JSON. Check repeated keys, nesting and numeric precision.',
    )
  }
}
export function validate(plan) {
  exact(plan, ['kind', 'version', 'schema', 'steps'])
  requireValue(
    plan.kind === 'dataprep-workflow' && plan.version === 1,
    'Expected DataPrep workflow v1.',
  )
  requireValue(
    size(JSON.stringify(plan)) <= limits.definitionBytes,
    'Definition exceeds 64 KiB.',
  )
  const { schema, steps } = plan
  requireValue(
    Array.isArray(schema) && schema.length && schema.length <= limits.fields,
    'Invalid input schema.',
  )
  const names = schema.map((c) => {
    exact(c, ['name', 'inferred'])
    requireValue(
      typeof c.name === 'string' &&
        c.name === c.name.trim() &&
        c.name.length > 0 &&
        c.name.length <= 256 &&
        !c.name.includes('\0') &&
        c.name !== '*' &&
        ['text', 'number', 'date'].includes(c.inferred),
      'Invalid field or ambiguous * header.',
    )
    return c.name
  })
  requireValue(new Set(names).size === names.length, 'Duplicate schema fields.')
  requireValue(
    Array.isArray(steps) && steps.length >= 2 && steps.length <= limits.steps,
    'Use 2–24 stages.',
  )
  const seen = new Set()
  let ruleCount = 0
  for (const [i, s] of steps.entries()) {
    exact(s, ['id', 'after', 'kind', 'params'])
    const { id, after, kind, params } = s
    requireValue(
      typeof id === 'string' &&
        /^[a-z][a-z0-9_-]{0,31}$/.test(id) &&
        !seen.has(id) &&
        after === (i ? steps[i - 1].id : null),
      'Stage ' +
        (i + 1) +
        ' needs a unique ID and exactly the previous dependency.',
    )
    seen.add(id)
    try {
      if (!i || i === steps.length - 1) {
        requireValue(
          kind === (i ? 'export' : 'import'),
          'Start with import and end with export.',
        )
        exact(params, ['format'])
        requireValue(
          params.format === 'csv',
          'Only CSV text is supported. Use Data formats for reviewed conversions.',
        )
      } else if (kind === 'profile') exact(params, [])
      else if (kind === 'clean') {
        requireValue(
          operations.includes(params?.type),
          'Unsupported cleaning operation.',
        )
        pipeline(names, [params])
        if ('column' in params)
          requireValue(
            names.includes(params.column) ||
              (params.column === '*' &&
                ['trimWhitespace', 'dropMissing'].includes(params.type)),
            'Missing or invalid target column.',
          )
      } else if (kind === 'validate') {
        const { rules } = readContract(params)
        ruleCount += rules.length
        requireValue(
          rules.length && ruleCount <= limits.rules,
          'Use nonempty contracts with up to 100 rules combined.',
        )
        for (const rule of rules)
          requireValue(
            names.includes(rule.column),
            'Contract refers to a missing column.',
          )
      } else throw Error('Unsupported stage.')
    } catch (e) {
      throw Error(id + ' · ' + e.message)
    }
  }
  return plan
}
export function inspect(data) {
  const { columns, rows } = data
  requireValue(
    rows.length <= limits.rows &&
      columns.length <= limits.fields &&
      rows.length * columns.length <= limits.cells,
    'Limit exceeded. Use 20,000 rows, 100 columns and 200,000 cells or fewer.',
  )
  return profileData(data).columns.map(({ name, type }) => ({
    name,
    inferred: type,
  }))
}
export async function input(file) {
  requireValue(
    file && /\.(csv|txt|tsv)$/i.test(file.name) && file.size <= limits.bytes,
    'Select CSV, TXT or TSV up to 5 MB. Convert other formats in Data formats.',
  )
  return parseCSV(
    new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()),
  )
}
export function preflight(plan, data) {
  validate(plan)
  const actual = inspect(data)
  requireValue(
    actual.length === plan.schema.length,
    'Import · Column count changed.',
  )
  actual.forEach(({ name, inferred }, i) => {
    const field = plan.schema[i]
    requireValue(
      name === field.name,
      'Import · Missing or reordered column at position ' + (i + 1) + '.',
    )
    requireValue(
      inferred === field.inferred,
      'Import · Inferred type drift at column ' +
        (i + 1) +
        ' (expected ' +
        field.inferred +
        ', found ' +
        inferred +
        '). Review source or start a new plan.',
    )
  })
}
export async function execute(plan, source, progress = () => {}) {
  preflight(plan, source)
  let data = source,
    csv
  const stages = [],
    preview = []
  for (const s of plan.steps) {
    const { id, kind, params } = s
    progress(id, kind)
    const entry = { id, kind, before: data.rows.length }
    try {
      if (kind === 'profile') {
        const { missingCells, duplicateRows, columnCount } = profileData(data)
        Object.assign(entry, {
          missingCells,
          duplicateRows,
          cells: columnCount * data.rows.length,
        })
      } else if (kind === 'clean') {
        const next = stageOperation(data, params)
        const { affected, risk, examples } = describeChange(data, next, params)
        entry.operation = params.type
        entry.affected = affected
        preview.push({
          id,
          risk,
          examples: examples
            .slice(0, 2)
            .map((e) =>
              [e.before, e.after].map((v) =>
                v === null ? null : String(v).slice(0, 80),
              ),
            ),
        })
        data = next
      } else if (kind === 'validate') {
        entry.rules = validateRules(data, params.rules).map(
          ({ count, checked }, i) => ({
            kind: params.rules[i].kind,
            failed: count,
            checked,
          }),
        )
        const bad = entry.rules.findIndex((r) => r.failed)
        if (bad >= 0) {
          const r = entry.rules[bad]
          throw Error(
            'Rule ' +
              (bad + 1) +
              ' failed ' +
              r.failed +
              ' of ' +
              r.checked +
              ' checks. Review the contract or earlier stages.',
          )
        }
      } else if (kind === 'export') {
        csv = serializeCSV(data)
        entry.bytes = size(csv)
        requireValue(entry.bytes <= limits.outputBytes, 'Export exceeds 15 MB.')
      }
      entry.after = data.rows.length
      stages.push(entry)
    } catch (e) {
      throw Error(id + ' · ' + e.message)
    }
  }
  const hash = (t) => fingerprint({ columns: t.columns, rows: t.rows })
  const report = {
    kind: 'dataprep-run',
    version: 1,
    limits,
    stages,
    definition: await fingerprint(ordered(plan)),
    input: await hash(source),
    output: await hash(data),
    csv: await fingerprint(csv),
  }
  return { report, preview, csv }
}

// Ignore object key order while retaining array order and exact parameter values.
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, ordered(value[k])]),
    )
  return value
}
