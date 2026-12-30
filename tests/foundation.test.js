import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  parseCSV,
  serializeCSV,
  applyOperation,
  applyRecipe,
  profileData,
} from '../csv.js'

test('delimiter detection follows logical rows and ignores quoted punctuation', () => {
  for (const sep of [';', ',', '\t', '|']) {
    const input = [
      '"a\nb\nc\nd"' + sep + 'value',
      '"one,;|\t"' + sep + '"two""!"',
    ].join('\r')
    assert.deepEqual(parseCSV(input), {
      columns: ['a\nb\nc\nd', 'value'],
      rows: [['one,;|\t', 'two"!']],
    })
  }
  assert.deepEqual(parseCSV('a;b\r1;2,000,000\r3;4').rows, [
    ['1', '2,000,000'],
    ['3', '4'],
  ])
})
test('headers never collide with generated suffixes or special property names', () => {
  const data = parseCSV('a,a,a (2),a,,Column 5,__proto__,constructor\n1')
  assert.equal(new Set(data.columns).size, 8)
  assert.equal(data.rows[0].length, 8)
  assert.deepEqual(parseCSV(serializeCSV(data)), data)
})
test('blank rows, padded rows, quoted trailing cells and custom separators', () => {
  assert.deepEqual(parseCSV('a:b:c\n::\n"a" :b:""\r\nx', ':').rows, [
    ['a', 'b', ''],
    ['x', '', ''],
  ])
})
test('reject malformed or binary input and invalid delimiters', () => {
  for (const value of [
    null,
    {},
    123,
    '',
    '\uFEFF ',
    'a\0b',
    'a\n"bad"x',
    'a\na"b',
    'a\n"unfinished',
  ])
    assert.throws(() => parseCSV(value))
  for (const sep of ['', null, 1, '::', '"', '\r', '\n', '\0'])
    assert.throws(() => parseCSV('a', sep))
})
test('enforce row and column boundaries during parsing', () => {
  const header = 'a,'.repeat(149) + 'b'
  assert.equal(parseCSV(header).columns.length, 150)
  assert.throws(() => parseCSV(header + ',c'), /150/)
  assert.throws(() => parseCSV(header + '\n' + header + ',c'), /150/)
  const file = 'a\n' + '1\n'.repeat(100000)
  assert.equal(parseCSV(file).rows.length, 100000)
  assert.throws(() => parseCSV(file + '1'), /100,000/)
})
test('formula protection covers headers, whitespace, control and invisible prefixes', () => {
  const risky = [
    '=1+2',
    '+cmd',
    '-1+2',
    '@SUM(1,2)',
    ' \t=1',
    '\rfoo',
    '\nfoo',
    '\u200b=1',
    '\uFEFF +x',
    '＝1',
    '＋x',
    '－x',
    '＠x',
    '="a,b"',
  ]
  const raw = ['-23', '+4.2', '-1e-2', '0', 'plain', " '=1", 'a,"b"']
  const data = {
    columns: ['=header'],
    rows: [...risky, ...raw].map((v) => [v]),
  }
  const output = serializeCSV(data)
  assert.ok(output.startsWith("\uFEFF'=header\r\n"))
  assert.deepEqual(
    parseCSV(output, ',').rows.map((r) => r[0]),
    [...risky.map((v) => "'" + v), ...raw],
  )
  assert.equal(serializeCSV(parseCSV(output, ',')), output)
  assert.deepEqual(
    parseCSV(serializeCSV(data, { spreadsheetSafe: false }), ','),
    data,
  )
})

const original = parseCSV('name,n\n Ada ,1\n Ada ,1\nBob,\nCat,5')
const trim = { type: 'trimWhitespace', column: '*' }
const replay = (...operations) =>
  applyRecipe(original, { version: 1, operations })
test('atomic replay validates each step against renamed columns and retains undo states', () => {
  const result = replay(
    trim,
    { type: 'removeDuplicates' },
    { type: 'renameColumn', column: 'name', value: 'label' },
    { type: 'standardizeCase', column: 'label', mode: 'upper' },
    { type: 'fillMissing', column: 'n', strategy: 'median' },
  )
  assert.deepEqual(result.data.rows, [
    ['ADA', '1'],
    ['BOB', '3'],
    ['CAT', '5'],
  ])
  assert.equal(result.history[1].data.rows[0][0], 'Ada')
  assert.equal(result.history[2].data.rows.length, 3)
  assert.deepEqual(result.history[0].data, original)
  assert.equal(replay(...Array(100).fill(trim)).history[0].index, 70)
  assert.equal(replay().data, original)
})
test('failure after valid operations never mutates the source', () => {
  const before = structuredClone(original)
  for (const bad of [
    null,
    {},
    [],
    { type: 'constructor' },
    { type: 'renameColumn', column: 'name', value: 'n' },
    { type: 'dropColumn', column: 'missing' },
    { type: 'standardizeCase', column: 'name', mode: 'other' },
    { type: 'findReplace', column: 'name', find: '', replace: 'x' },
    { type: 'findReplace', column: 'name', find: 'x', replace: {} },
    { type: 'fillMissing', column: 'n', strategy: 'mean', value: 12 },
    { type: 'fillMissing', column: 'name', strategy: 'median' },
    { type: 'fillMissing', column: 'name', strategy: 'invalid' },
    { type: 'dropMissing', column: [] },
    { type: 'renameColumn', column: 'n', value: '  ' },
  ]) {
    assert.throws(
      () => replay(trim, { type: 'removeDuplicates' }, bad),
      /step 3/,
    )
    assert.deepEqual(original, before)
  }
})
test('reject malformed envelopes and excessive recipes', () => {
  for (const value of [
    null,
    [],
    {},
    { version: 2, operations: [] },
    { version: 1, operations: {} },
    { version: 1, operations: Array(101).fill(trim) },
  ])
    assert.throws(() => applyRecipe(original, value))
})
test('reject deletion of final column and numeric overflow', () => {
  assert.throws(
    () =>
      replay(
        { type: 'dropColumn', column: 'n' },
        { type: 'dropColumn', column: 'name' },
      ),
    /one column/,
  )
  assert.throws(
    () =>
      applyOperation(parseCSV('n\n' + '9'.repeat(400)), {
        type: 'fillMissing',
        column: 'n',
        strategy: 'mean',
      }),
    /range/,
  )
})
test('literal replacements preserve dollar patterns and guard expansion', () => {
  const op = { type: 'findReplace', column: 'name', find: 'Ada', replace: '$&' }
  assert.equal(replay(op).data.rows[0][0], ' $& ')
  assert.throws(
    () =>
      applyOperation(parseCSV('name\n' + 'a'.repeat(10000)), {
        ...op,
        find: 'a',
        replace: 'x'.repeat(10000),
      }),
    /large/,
  )
})
test('drop, custom fill, title case and profile statistics', () => {
  assert.equal(replay({ type: 'dropMissing', column: '*' }).data.rows.length, 3)
  assert.equal(
    replay({ type: 'fillMissing', column: 'n', strategy: 'custom', value: '0' })
      .data.rows[2][1],
    '0',
  )
  assert.equal(
    replay({ type: 'standardizeCase', column: 'name', mode: 'title' }).data
      .rows[0][0],
    ' Ada ',
  )
  const profile = profileData(
    parseCSV('a,b,c\n1,2020-01-01,na\n2,2020-01-01,NA'),
  )
  assert.deepEqual(
    profile.columns.map((c) => [c.type, c.unique, c.completeness]),
    [
      ['number', 2, 100],
      ['date', 1, 100],
      ['text', 0, 0],
    ],
  )
})
test('built site retains source verification, analytics and module graph', async () => {
  const source = readFileSync('index.html', 'utf8')
  const html = readFileSync('dist/index.html', 'utf8')
  for (const pattern of [
    /<meta[^>]*google-site-verification[^>]*>/,
    /<script[^>]*cloudflareinsights[^>]*>/,
  ]) {
    const tag = source.match(pattern)?.[0]
    assert.ok(tag && html.includes(tag))
  }
  const built = await import('../dist/csv.js')
  assert.deepEqual(built.parseCSV(built.exampleCSV), parseCSV(built.exampleCSV))
})

test('standalone transformations return independently editable rows', () => {
  for (const op of [
    { type: 'removeDuplicates' },
    { type: 'renameColumn', column: 'name', value: 'label' },
    { type: 'dropMissing', column: '*' },
  ]) {
    const data = structuredClone(original)
    const result = applyOperation(data, op)
    result.rows[0][0] = 'edited'
    assert.deepEqual(data, original)
  }
})

test('a row emptied by a repair survives protected and raw CSV round trips', () => {
  const source = parseCSV('id,v\nx,\ny,2')
  const result = applyOperation(source, {type:'dropColumn', column:'id'})
  assert.deepEqual(result.rows, [[''], ['2']])
  for (const data of [result, { columns: ['a','b'], rows: [['',''], ['x','']] }]) {
    for (const spreadsheetSafe of [true, false]) {
      assert.deepEqual(parseCSV(serializeCSV(data, {spreadsheetSafe})), data)
    }
  }
})

test('explicit empty fields count as records and empty extra fields cannot bypass width checks', () => {
  assert.deepEqual(parseCSV('a\n\n""\n""').rows, [[''], ['']])
  assert.deepEqual(parseCSV('a,b\n,\n"",\n,""').rows, [['',''],['','']])
  assert.throws(() => parseCSV('id,v\n1,A\n,,\n2,B'), /more cells/)
})

test('alternative separators inside headers cannot change exported CSV structure', () => {
  for (const sep of [';', '|', '\t']) {
    const name = ['category', 'type', 'group'].join(sep)
    const value = ['x', 'y', 'z'].join(sep)
    for (const data of [
      {columns:[name,'id'],rows:[[value,'1']]},
      {columns:[name],rows:[[value]]},
      {columns:[name,'id'],rows:[]},
    ]) assert.deepEqual(parseCSV(serializeCSV(data)), data)
  }
})
