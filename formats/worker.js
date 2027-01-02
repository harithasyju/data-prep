import {
  FormatError,
  check,
  validate,
  bridge,
  display,
  kind,
  decode,
} from './table.js'
import { parseCSV } from '../engine/parse.js'
import { stageOperation } from '../engine/operations.js'
const adapters = {
  xlsx: () => import('./excel.js'),
  json: () => import('./json.js'),
  jsonl: () => import('./json.js'),
  parquet: () => import('./parquet.js'),
}
let table, book, source
self.onmessage = async ({ data: m }) => {
  try {
    const { format, action, file } = m
    if (action === 'export' || action === 'bridge') {
      const bytes =
        action === 'bridge'
          ? bridge(table)
          : await (await adapters[format]()).write(table, m)
      check(
        bytes.length <= 15000000,
        'Output exceeds 15 MB. Reduce the dataset.',
      )
      postMessage({ bytes }, [bytes.buffer])
      return
    }
    table = null
    if (action === 'sheet') {
      table = (await adapters.xlsx()).read(null, { sheet: m.sheet, book })
    } else {
      book = null
      check(file.size <= 5000000, 'Use a file up to 5 MB.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      source = format
      if (format === 'xlsx') {
        book = (await adapters.xlsx()).workbook(bytes)
        postMessage({ sheets: book.sheets.map((s) => s.name) })
        return
      }
      if (format === 'cleaned') {
        let t = parseCSV(decode(bytes))
        for (const op of m.operations) t = stageOperation(t, op)
        table = validate(t)
      } else table = await (await adapters[format]()).read(bytes, m)
    }
    const { columns, rows, schema } = table
    postMessage({
      source,
      count: rows.length,
      columns,
      types: columns.map((_, i) =>
        schema
          ? schema[i + 1].type +
            ' ' +
            (schema[i + 1].converted_type ||
              schema[i + 1].logical_type?.type ||
              '') +
            ' ' +
            schema[i + 1].repetition_type
          : [...new Set(rows.map((r) => kind(r[i])))].join(' / '),
      ),
      sample: rows
        .slice(0, 6)
        .map((r) => r.map((v) => kind(v) + ' · ' + display(v).slice(0, 100))),
    })
  } catch (e) {
    postMessage({
      error:
        e instanceof FormatError
          ? e.message
          : 'Could not process this format. Check encoding, structure, supported types and size.',
    })
  }
}
