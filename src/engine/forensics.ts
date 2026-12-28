import { isMissing, type Dataset } from './model.js'

export const ruleNames = {
  required: 'Required',
  unique: 'Unique',
  email: 'Simple email',
  number: 'Decimal number',
  date: 'ISO date',
}
export type Rule = { column: string; kind: keyof typeof ruleNames }
type Example = { record: number; value: string }
type Finding = {
  column: string | null
  title: string
  explanation: string
  severity: 'Review' | 'Info' | 'Rule violation'
  count: number
  examples: Example[]
}

function finding(
  column: string | null,
  title: string,
  explanation: string,
  severity: Finding['severity'] = 'Review',
): Finding {
  return { column, title, explanation, severity, count: 0, examples: [] }
}
function example(f: Finding, index: number, value: string) {
  if (f.examples.length < 3)
    f.examples.push({
      record: index + 1,
      value: value.length > 120 ? value.slice(0, 120) + '…' : value,
    })
}
function hit(f: Finding, index: number, value: string) {
  f.count++
  example(f, index, value)
}
const numeric = (v: string) => /^[+-]?\d+(?:\.\d+)?$/.test(v)
function email(v: string) {
  const parts = v.split('@', 3)
  if (
    parts.length !== 2 ||
    !parts[0] ||
    /[\s<>(),:;\[\]\\"]/.test(v) ||
    v.includes('..') ||
    /^\.|\.$/.test(parts[0])
  )
    return false
  const labels = parts[1].split('.')
  return (
    labels.length > 1 &&
    labels.every((label) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label))
  )
}
function iso(v: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(v)) return false
  const d = new Date(v)
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === v
}
function dateShape(v: string) {
  const match = /^(\d{4}|\d{1,2})([-/.])\d{1,2}\2(\d{4}|\d{1,2})$/.exec(v)
  if (!match || (match[1].length === 4) === (match[3].length === 4)) return ''
  return (match[1].length === 4 ? 'year first' : 'year last') + match[2]
}

const ruleDetails: Record<Rule['kind'], string> = {
  required:
    'Expected a populated value. Blank, NA, N/A, null and undefined are missing markers.',
  number:
    'Expected digits with an optional sign and decimal fraction, without spaces or grouping.',
  date: 'Expected a real calendar date written as YYYY-MM-DD.',
  email:
    'Expected a simple address with one @ and a dotted domain. This does not check deliverability.',
  unique:
    'Another record already has this exact value. Only repeats after the first are counted.',
}

export function validateRules(data: Dataset, rules: Rule[]) {
  return rules.map(({ column, kind }) => {
    if (!Object.hasOwn(ruleNames, kind))
      throw new Error('Unknown validation rule.')
    const index = data.columns.indexOf(column)
    const issue = finding(
      column,
      ruleNames[kind],
      ruleDetails[kind],
      'Rule violation',
    )
    const seen = new Set<string>()
    let checked = 0
    if (index >= 0)
      data.rows.forEach((row, i) => {
        const v = row[index]
        const missing = isMissing(v)
        if (kind !== 'required' && missing) return
        checked++
        const valid =
          kind === 'required'
            ? !missing
            : kind === 'unique'
              ? !seen.has(v)
              : kind === 'email'
                ? email(v)
                : kind === 'number'
                  ? numeric(v)
                  : iso(v)
        if (kind === 'unique') seen.add(v)
        if (!valid) hit(issue, i, v)
      })
    return { ...issue, checked, active: index >= 0 }
  })
}

export function investigate(data: Dataset, rules: Rule[] = []) {
  const findings: Finding[] = []
  const duplicates = finding(
    null,
    'Exact duplicates',
    'Each repeat after the first identical row. Repetition may be intentional.',
  )
  const seen = new Set<string>()
  data.rows.forEach((row, i) => {
    const key = JSON.stringify(row)
    if (seen.has(key)) hit(duplicates, i, key)
    else seen.add(key)
  })
  if (duplicates.count) findings.push(duplicates)
  let missing = 0
  data.columns.forEach((column, index) => {
    const gaps = finding(
      column,
      'Missing markers',
      'Blank, NA, N/A, null or undefined. Some markers may be literal codes.',
      'Info',
    )
    const spaces = finding(
      column,
      'Hidden whitespace',
      'Outer whitespace, non-breaking spaces or invisible formatting characters. Trimming only removes outer whitespace.',
      'Info',
    )
    const mail = finding(
      column,
      'Possible email format issue',
      'Looks like an email field or contains @ but fails a basic address check. Unusual addresses may be valid.',
    )
    const invalid = finding(
      column,
      'Calendar mismatch',
      'Looks like YYYY-MM-DD but is not a calendar date.',
    )
    const dates = finding(
      column,
      'Mixed date formats',
      'Date-like values use different separators or year positions. Day and month order is not inferred.',
    )
    const types = finding(
      column,
      'Mixed value types',
      'Decimal numbers, date-like values or other text coexist. This may be intentional for identifiers.',
    )
    const emailColumn = /(^|[^a-z])e[-_ ]?mail(?:address)?($|[^a-z])/i.test(
      column,
    )
    const formats = new Set<string>(),
      kinds = new Set<string>()
    data.rows.forEach((row, i) => {
      const raw = row[index],
        v = raw.trim()
      if (raw !== v || /[\u00a0\u200b-\u200d\ufeff]/.test(raw))
        hit(spaces, i, raw)
      if (isMissing(raw)) {
        hit(gaps, i, raw)
        return
      }
      if ((emailColumn || v.includes('@')) && !email(v)) hit(mail, i, raw)
      const format = dateShape(v)
      if (format) {
        if (!formats.has(format)) example(dates, i, raw)
        formats.add(format)
        dates.count++
        if (/^\d{4}-\d\d-\d\d$/.test(v) && !iso(v)) hit(invalid, i, raw)
      }
      const kind = format ? 'date' : numeric(v) ? 'number' : 'text'
      if (!kinds.has(kind)) example(types, i, raw)
      kinds.add(kind)
    })
    missing += gaps.count
    if (formats.size > 1) {
      findings.push(dates)
    }
    if (kinds.size > 1) {
      types.count = data.rows.length - gaps.count
      findings.push(types)
    }
    for (const item of [gaps, spaces, mail, invalid])
      if (item.count) findings.push(item)
  })
  const checks = validateRules(data, rules)
  findings.push(...checks.filter((c) => c.count))
  return {
    findings,
    checks,
    missing,
    cells: data.rows.length * data.columns.length,
    duplicates: duplicates.count,
  }
}
