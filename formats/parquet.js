import {
  parquetMetadata,
  parquetReadObjects,
  parquetWriteBuffer,
} from './vendor/parquet.js'
import { check, kind, shape, validate, decode } from './table.js'
function supported(field) {
  const {
    type,
    logical_type: l,
    converted_type: c,
    repetition_type: r,
    name,
  } = field
  check(
    ['OPTIONAL', 'REQUIRED'].includes(r) &&
      !field.num_children &&
      !['__proto__', 'constructor', 'prototype'].includes(name) &&
      !name.includes('.'),
    'Use simple flat Parquet fields.',
  )
  if (
    type === 'BYTE_ARRAY' &&
    (c === 'UTF8' || l?.type === 'STRING') &&
    (!c || c === 'UTF8') &&
    (!l || l.type === 'STRING')
  )
    return
  check(
    !l && !c && ['INT32', 'INT64', 'FLOAT', 'DOUBLE', 'BOOLEAN'].includes(type),
    'Unsupported Parquet type. Use plain integers, floats, booleans or UTF-8 strings.',
  )
}
export async function read(bytes) {
  const file = new Uint8Array(bytes).buffer
  check(
    decode(bytes.slice(0, 4)) === 'PAR1' && decode(bytes.slice(-4)) === 'PAR1',
  )
  const metadata = parquetMetadata(file)
  const { schema, row_groups } = metadata
  const fields = schema.slice(1),
    columns = fields.map((f) => f.name)
  shape(columns, Number(metadata.num_rows))
  check(schema[0].num_children === columns.length)
  fields.forEach(supported)
  let size = 0,
    total = 0
  for (const g of row_groups) {
    total += Number(g.num_rows)
    check(g.columns.length === columns.length && g.num_rows > 0)
    for (const [index, chunk] of g.columns.entries()) {
      const m = chunk.meta_data
      size += Number(m.total_uncompressed_size)
      check(
        !chunk.file_path &&
          m.path_in_schema.length === 1 &&
          m.path_in_schema[0] === columns[index] &&
          m.type === fields[index].type &&
          m.num_values === g.num_rows &&
          m.total_uncompressed_size >= 0 &&
          size <= 24000000 &&
          ['UNCOMPRESSED', 'SNAPPY'].includes(m.codec),
        'Use local uncompressed or Snappy Parquet under 24 MB expanded.',
      )
    }
  }
  check(total === Number(metadata.num_rows))
  const records = await parquetReadObjects({
    file,
    metadata,
    parsers: { stringFromBytes: decode },
  })
  check(records.length === total)
  return validate({
    columns,
    schema,
    rows: records.map((record) =>
      columns.map((c, i) => {
        const v = record[c],
          f = fields[i]
        check(
          v === null
            ? f.repetition_type === 'OPTIONAL'
            : typeof v ===
                ({ BOOLEAN: 'boolean', BYTE_ARRAY: 'string', INT64: 'bigint' }[
                  f.type
                ] || 'number'),
        )
        return v
      }),
    ),
  })
}
function infer(values) {
  const types = new Set(values.map(kind))
  types.delete('null')
  const [k] = types
  check(
    types.size === 1 &&
      ['string', 'boolean', 'number', 'bigint', 'numeric'].includes(k),
    'Parquet requires one scalar type per field. Missing, mixed, nested and all-null fields need conversion.',
  )
  if (k === 'numeric') {
    check(
      values.every(
        (v) =>
          v === null ||
          (/^-?\d+$/.test(v.raw) &&
            v.raw.length <= 20 &&
            BigInt.asIntN(64, BigInt(v.raw)) === BigInt(v.raw)),
      ),
      'JSON numbers must be signed 64-bit integers for Parquet. Keep decimals in JSON.',
    )
    return 'INT64'
  }
  return {
    string: 'STRING',
    boolean: 'BOOLEAN',
    number: 'DOUBLE',
    bigint: 'INT64',
  }[k]
}
export function write({ columns, rows, schema }) {
  const columnData = columns.map((name, i) => {
    check(
      !['__proto__', 'prototype', 'constructor'].includes(name) &&
        !name.includes('.'),
      'Use simple flat Parquet fields.',
    )
    const data = rows.map((r) => r[i])
    if (schema) return { name, data }
    const type = infer(data)
    return {
      name,
      type,
      data: data.map((v) => (v?.kind === 'numeric' ? BigInt(v.raw) : v)),
    }
  })
  const out = new Uint8Array(
    parquetWriteBuffer({ columnData, schema, statistics: false }),
  )
  return out
}
