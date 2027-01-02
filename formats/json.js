import { check, decode, encode, shape, validate } from './table.js'
// Parse strings with the platform decoder. Keep number tokens verbatim, including inside nested JSON.
export function parse(s) {
  let i = 0,
    nodes = 0
  const ws = () => {
    while (/[ \t\n\r]/.test(s[i])) i++
  }
  function take(c) {
    ws()
    if (s[i] === c) {
      i++
      return true
    }
    return false
  }
  function string() {
    check(take('"'))
    const start = i - 1
    while (i < s.length && s[i] !== '"') {
      if (s[i] === '\\') i++
      i++
    }
    const value = JSON.parse(s.slice(start, ++i))
    check(value.isWellFormed())
    return value
  }
  function value(depth) {
    check(depth <= 32 && ++nodes <= 300000, 'JSON is too deep or large.')
    if (take('{')) {
      const m = new Map()
      if (!take('}')) {
        do {
          const k = string()
          check(!m.has(k), 'Duplicate JSON property.')
          check(take(':'))
          m.set(k, value(depth + 1))
        } while (take(','))
        check(take('}'))
      }
      return m
    }
    if (take('[')) {
      const a = []
      if (!take(']')) {
        do {
          a.push(value(depth + 1))
        } while (take(','))
        check(take(']'))
      }
      return a
    }
    if (s[i] === '"') return string()
    const token = /true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
    token.lastIndex = i
    const raw = token.exec(s)?.[0]
    check(raw)
    i += raw.length
    return /^[ntf]/.test(raw) ? JSON.parse(raw) : { kind: 'numeric', raw }
  }
  const result = value(0)
  ws()
  check(i === s.length)
  return result
}
function json(v) {
  if (v instanceof Map)
    return (
      '{' +
      [...v]
        .filter(([, x]) => x !== undefined)
        .map(([k, x]) => JSON.stringify(k) + ':' + json(x))
        .join(',') +
      '}'
    )
  if (Array.isArray(v)) return '[' + v.map(json).join(',') + ']'
  if (typeof v === 'bigint') return String(v)
  return v?.raw ?? JSON.stringify(v)
}
export function read(bytes, { format, flatten } = {}) {
  const s = decode(bytes).replace(/^\uFEFF/, '')
  const records =
    format === 'jsonl'
      ? s
          .split(/\r?\n/)
          .filter((x) => x.trim())
          .map(parse)
      : parse(s)
  check(
    Array.isArray(records) && records.length <= 20000,
    'Use a JSON array of objects or JSONL.',
  )
  const fields = new Set()
  const maps = records.map((record) => {
    check(record instanceof Map, 'Each record must be an object.')
    const m = new Map()
    function visit(obj, prefix) {
      for (const [key, v] of obj) {
        const path = flatten
          ? prefix + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1')
          : key
        check(path.length <= 256, 'Shorten JSON paths to 256 characters.')
        if (flatten && v instanceof Map && v.size) visit(v, path)
        else {
          fields.add(path)
          check(fields.size <= 100, 'Too many fields.')
          m.set(
            path,
            v instanceof Map || Array.isArray(v)
              ? { kind: 'nested', raw: json(v) }
              : v,
          )
        }
      }
    }
    visit(record, '')
    return m
  })
  const columns = [...fields]
  shape(columns, maps.length)
  return validate({
    columns,
    rows: maps.map((m) => columns.map((c) => m.get(c))),
  })
}
export function write({ columns, rows }, { format } = {}) {
  let length = 0
  const lines = rows.map((r) => {
    const line = json(new Map(columns.map((c, i) => [c, r[i]])))
    length += line.length
    check(
      length <= 15000000,
      'JSON output is too large. Reduce rows or shorten keys.',
    )
    return line
  })
  return encode(
    format === 'jsonl' ? lines.join('\n') + '\n' : '[' + lines.join(',') + ']',
  )
}
