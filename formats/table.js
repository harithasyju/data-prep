import { parseCSV } from '../engine/parse.js'
import { serializeCSV } from '../engine/serialize.js'
export class FormatError extends Error {}
export function check(ok, message = 'Unsupported structure or damaged file.') {
  if (!ok) throw new FormatError(message)
}
export const decode = (b) =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b)
export const encode = (s) => new TextEncoder().encode(s)
export function shape(columns, n) {
  check(
    n >= 1 &&
      n <= 20000 &&
      columns.length > 0 &&
      columns.length <= 100 &&
      n * columns.length <= 200000,
    'Use 1–20,000 records, 1–100 fields and at most 200,000 cells.',
  )
  check(
    new Set(columns).size === columns.length &&
      columns.every(
        (c) =>
          typeof c === 'string' &&
          c.trim() &&
          c.length <= 256 &&
          !c.includes('\0') &&
          c.isWellFormed(),
      ),
    'Use distinct nonblank headers up to 256 characters.',
  )
}
export const kind = (v) =>
  v === undefined
    ? 'missing'
    : v === null
      ? 'null'
      : typeof v === 'object'
        ? v.kind
        : typeof v
export const display = (v) =>
  v == null ? '' : typeof v === 'object' ? v.raw : String(v)
export function validate(t) {
  shape(t.columns, t.rows.length)
  let chars = 0
  for (const r of t.rows) {
    check(r.length === t.columns.length)
    for (const v of r) {
      const s = display(v)
      chars += s.length
      check(
        s.length <= 32767 &&
          s.isWellFormed() &&
          !s.includes('\0') &&
          chars <= 8000000 &&
          !(typeof v === 'number' && !Number.isFinite(v)),
        'Invalid Unicode, nonfinite number or text exceeds limits.',
      )
    }
  }
  return t
}
export function bridge(t) {
  const rows = t.rows.map((r) => r.map(display))
  const csv = serializeCSV(
    { columns: t.columns, rows },
    { spreadsheetSafe: false },
  )
  const parsed = parseCSV(csv)
  check(
    JSON.stringify([parsed.columns, parsed.rows]) ===
      JSON.stringify([t.columns, rows]),
    'CSV would change headers or rows. Use direct export.',
  )
  return encode(csv)
}
