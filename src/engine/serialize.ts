import type { Dataset } from './model.js'

// Keep signed decimal numbers numeric. Quote formula-like values before CSV escaping.
function protect(value: string) {
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return value
  return /^[\s\p{Cf}\p{Cc}]*[=+@\-＝＋－＠\t\r\n]/u.test(value)
    ? "'" + value
    : value
}
export function serializeCSV(
  { columns, rows }: Dataset,
  { spreadsheetSafe = true } = {},
): string {
  function escape(raw: string, forceQuotes = false) {
    const value = spreadsheetSafe ? protect(raw) : raw
    return forceQuotes || /[",\n\r]/.test(value)
      ? '"' + value.replace(/"/g, '""') + '"'
      : value
  }
  // Auto-detection looks for unquoted delimiters in the header.
  const header = columns.map((name) => escape(name, /[;|\t]/.test(name)))
  const lines = [header.join(',')]
  for (const row of rows) {
    const fields = row.map((value) => escape(value))
    // Distinguish an all-empty record from a blank line on reimport.
    if (!row.some(Boolean)) fields[0] = '""'
    lines.push(fields.join(','))
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
