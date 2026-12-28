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
  function escape(raw: string) {
    const value = spreadsheetSafe ? protect(raw) : raw
    return /[",\n\r]/.test(value)
      ? '"' + value.replace(/"/g, '""') + '"'
      : value
  }
  const lines = [columns.map(escape).join(',')]
  for (const row of rows) lines.push(row.map(escape).join(','))
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
