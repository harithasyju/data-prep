import test from 'node:test'
import assert from 'node:assert/strict'
import * as j from '../formats/json.js'
import * as x from '../formats/excel.js'
import * as p from '../formats/parquet.js'
import { zipSync, unzipSync } from '../formats/vendor/excel.js'
import { parquetWriteBuffer } from '../formats/vendor/parquet.js'
import { encode, decode, bridge, shape } from '../formats/table.js'
import { parseCSV } from '../engine/parse.js'
const input =
  '[{"id":9007199254740993,"n":1.2300000000000000001,"t":"2025-03-09T01:00:00-05:00","blank":null,"s":"","nested":{"a/b":[false,"你好"]}},{"id":0,"blank":false}]'
test('JSON and JSONL retain exact decimals, timestamps, nested objects and absence', () => {
  const t = j.read(encode(input))
  assert.equal(decode(j.write(t)), input)
  assert.deepEqual(
    j.read(j.write(t, { format: 'jsonl' }), { format: 'jsonl' }),
    t,
  )
  assert.equal(t.rows[1][4], undefined)
  assert.equal(t.rows[0][3], null)
  assert.equal(t.rows[0][4], '')
  assert.equal(t.rows[1][3], false)
  assert.equal(
    j.read(encode(input), { flatten: true }).columns.at(-1),
    '/nested/a~1b',
  )
})
test('reject malformed JSON, invalid Unicode, repeated keys and excess depth', () => {
  for (const s of [
    '[{"x":1,"x":1}]',
    '[{"x":null,"\\u0078":2}]',
    '[{}]',
    '[{"a":01}]',
    '[{"v":"\\ud800"}]',
    '[{"a":1},]',
    '[]',
    '["x"]',
    '['.repeat(34) + ']'.repeat(34),
  ])
    assert.throws(() => j.read(encode(s)))
  assert.throws(() => j.read(Uint8Array.of(255)))
  assert.throws(() => j.read(encode('{"x":1}\n[]'), { format: 'jsonl' }))
  const raw = '[{"__proto__":{"evil":true},"constructor":1}]'
  assert.equal(decode(j.write(j.read(encode(raw)))), raw)
  assert.equal({}.evil, undefined)
})
test('internal CSV verified and formula-like literals preserved only internally', () => {
  const t = j.read(encode(input))
  assert.equal(parseCSV(decode(bridge(t))).rows[0][0], '9007199254740993')
  assert.throws(() => bridge({ columns: [' x'], rows: [['a']] }))
  assert.throws(() => shape(['x'], 20001))
})
const base = {
  columns: ['a', 'b', 'c'],
  rows: [
    ['=1+1', ' ö\n&<>', true],
    [null, '', false],
  ],
}
test('XLSX uses literal strings, explicit sheet and safe boolean/null cells', () => {
  const bytes = x.write(base)
  assert.throws(() => x.read(bytes))
  assert.deepEqual(x.read(bytes, { sheet: 0 }), base)
  assert.deepEqual(x.write(base), bytes)
  assert.throws(() => x.read(bytes, { sheet: 1 }))
})
test('XLSX rejects formula, macros, DTD, duplicate headers and malformed archives', () => {
  const files = unzipSync(x.write(base)),
    path = 'xl/worksheets/sheet1.xml'
  for (const raw of [
    '<f>1+1</f>',
    '<!DOCTYPE a><a/>',
    decode(files[path]).replace('>b<', '>a<'),
  ]) {
    assert.throws(() =>
      x.read(zipSync({ ...files, [path]: encode(raw) }), { sheet: 0 }),
    )
  }
  assert.throws(() =>
    x.workbook(zipSync({ ...files, 'xl/vbaProject.bin': encode('bad') })),
  )
  assert.throws(() => x.workbook(new Uint8Array()))
})
test('Parquet preserves UTF8, optional INT64, doubles, empty strings, false and null', async () => {
  const t = {
    columns: ['id', 'flag', 'name', 'v'],
    rows: [
      [9223372036854775807n, false, 'é', 1.25],
      [null, true, '', null],
    ],
  }
  const read = await p.read(p.write(t))
  assert.deepEqual(read.rows, t.rows)
  assert.deepEqual(await p.read(p.write(read)), read)
  assert.equal(read.schema[1].repetition_type, 'OPTIONAL')
  const data = new Uint8Array(
    parquetWriteBuffer({
      columnData: [
        { name: 'id', data: [1, 2], type: 'INT32', nullable: false },
      ],
    }),
  )
  const result = await p.read(data)
  assert.equal(
    (await p.read(p.write(result))).schema[1].repetition_type,
    'REQUIRED',
  )
})
test('Parquet rejects ambiguous conversions, unsupported logical types and malformed bytes', async () => {
  for (const v of ['1.2', '9223372036854775808', 'null', '[1]'])
    assert.throws(() => p.write(j.read(encode('[{"v":' + v + '}]'))))
  await assert.rejects(p.read(encode('PAR1oopsPAR1')))
  const dates = new Uint8Array(
    parquetWriteBuffer({
      columnData: [{ name: 'v', type: 'TIMESTAMP', data: [new Date(0)] }],
    }),
  )
  await assert.rejects(p.read(dates), /Unsupported Parquet type/)
})
test('damaged workbook central directory checksums fail closed', () => {
  const bytes = x.write(base)
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  bytes[view.getUint32(bytes.length - 6, true) + 16] ^= 1
  assert.throws(() => x.workbook(bytes), /checksum/)
})
