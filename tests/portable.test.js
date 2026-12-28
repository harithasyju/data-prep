import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  contract,
  readContract,
  validateRules,
  investigate,
  parseCSV,
  pipeline,
  readPipeline,
  compareSchema,
  pipelineRecipe,
  applyRecipe,
  previewRecipe,
  qualityReport,
} from '../csv.js'

const data = parseCSV('code,n\n A ,1\n A ,1\nB,3\nC,NA')
const ops = [
  { type: 'trimWhitespace', column: '*' },
  { type: 'renameColumn', column: 'code', value: 'key' },
  { type: 'removeDuplicates' },
]
const doc = pipeline(data.columns, ops)
const rules = [
  { column: 'code', kind: 'present' },
  { column: 'code', kind: 'allowed', values: ['A', 'B'] },
  { column: 'n', kind: 'range', min: 1, max: 2 },
  { column: 'n', kind: 'required' },
  { column: 'n', kind: 'unique' },
]
const clone = (value) => JSON.parse(JSON.stringify(value))
test('pipeline round trip uses atomic recipes and handles headers reordered by name', () => {
  const plan = readPipeline(clone(doc))
  const input = parseCSV('n,code\n1, A \n1, A ')
  const { recipe, message } = pipelineRecipe(plan, input.columns)
  assert.match(message, /different order/)
  const preview = previewRecipe(input, recipe, rules)
  assert.deepEqual(preview.result, applyRecipe(input, recipe))
  assert.deepEqual(preview.result.data, {
    columns: ['n', 'key'],
    rows: [['1', 'A']],
  })
  assert.equal(preview.after.checks[0].count, 1)
  assert.deepEqual(input.rows, [
    ['1', ' A '],
    ['1', ' A '],
  ])
})
test('reject schema drift without guessing renames or expanding wildcard scope', () => {
  const diff = compareSchema(doc.columns, ['Code', 'n'])
  assert.deepEqual(diff.missing, ['code'])
  assert.deepEqual(diff.unexpected, ['Code'])
  assert.equal(diff.possibleRename, true)
  for (const cols of [['n'], ['code', 'n', 'other'], ['Code', 'n']])
    assert.throws(() => pipelineRecipe(doc, cols), /Schema mismatch/)
  assert.throws(() => applyRecipe(data, doc), /recipe/)
})
test('malformed recipes, version drift and invalid steps fail without partial execution', () => {
  const snapshot = clone(data)
  for (const value of [
    null,
    [],
    {},
    { ...doc, version: 2 },
    { ...doc, kind: 'unknown' },
    { ...doc, columns: ['n', 'n'] },
    { ...doc, operations: [] },
    { ...doc, operations: Array(101).fill(ops[0]) },
    { ...doc, operations: [null] },
    { ...doc, operations: [{ type: 'removeDuplicates', unknown: 'payload' }] },
    {
      ...doc,
      operations: [
        { type: 'findReplace', column: 'n', find: '', replace: 'x' },
      ],
    },
    { ...doc, operations: [{ type: 'constructor' }] },
  ])
    assert.throws(() => readPipeline(value))
  for (const recipe of [
    { version: 1, operations: [ops[0], null] },
    {
      version: 1,
      operations: [
        ops[0],
        { type: 'renameColumn', column: 'code', value: 'n' },
      ],
    },
    {
      version: 1,
      operations: [
        { type: 'findReplace', column: 'code', find: '', replace: 'x' },
      ],
    },
  ])
    assert.throws(() => previewRecipe(data, recipe))
  assert.deepEqual(data, snapshot)
})
test('portable constraints distinguish absent headers, missing cells and heuristic observations', () => {
  const plan = readContract(clone(contract(rules)))
  const result = investigate(data, plan.rules)
  assert.deepEqual(
    result.checks.map((c) => [c.count, c.checked]),
    [
      [0, 1],
      [3, 4],
      [1, 3],
      [1, 4],
      [1, 3],
    ],
  )
  assert.ok(result.findings.some((f) => f.severity === 'Rule violation'))
  assert.ok(result.findings.some((f) => f.severity === 'Review'))
  const absent = validateRules(parseCSV('n'), rules)
  assert.equal(absent[0].count, 1)
  assert.equal(absent[1].active, false)
  assert.equal(absent[3].checked, 0)
})
test('typed values, inclusive and one-sided ranges and exact allowed values', () => {
  const values = parseCSV('v\n-1\n0\n1.5\nTRUE\nfalse\nNA')
  const checks = validateRules(
    values,
    [
      { kind: 'range', max: 0 },
      { kind: 'range', min: -1, max: 1.5 },
      { kind: 'integer' },
      { kind: 'boolean' },
      { kind: 'allowed', values: ['true', 'false'] },
    ].map((r) => ({ ...r, column: 'v' })),
  )
  assert.deepEqual(
    checks.map((c) => c.count),
    [3, 2, 3, 3, 4],
  )
})
test('invalid constraints fail closed', () => {
  for (const rule of [
    { kind: 'constructor' },
    { kind: 'allowed', values: [] },
    { kind: 'allowed', values: [1] },
    { kind: 'range' },
    { kind: 'range', min: null },
    { kind: 'range', max: Infinity },
    { kind: 'range', min: 1, max: 0 },
    { kind: 'integer', values: ['1'] },
    { kind: 'present', column: '' },
  ]) {
    assert.throws(() => contract([{ column: 'a', ...rule }]))
  }
  assert.throws(() => readContract({ ...contract(rules), version: 2 }))
  assert.throws(() => readContract(doc))
})
test('report verifies independent SHA-256 calculations and excludes user strings', async () => {
  const original = parseCSV(
    'secret_header,n\nprivate@example.org,1\nprivate@example.org,1',
  )
  const custom = [
    { column: 'secret_header', kind: 'allowed', values: ['CONFIDENTIAL'] },
  ]
  const operations = [
    {
      type: 'findReplace',
      column: 'secret_header',
      find: 'private',
      replace: 'SENSITIVE',
    },
    ops[2],
  ]
  const { result, changes } = previewRecipe(
    original,
    { version: 1, operations },
    custom,
  )
  const report = await qualityReport(
    original,
    result.data,
    custom,
    operations,
    changes,
  )
  for (const obj of [original, result.data, contract(custom), operations]) {
    const hash = createHash('sha256')
      .update(JSON.stringify(obj), 'utf8')
      .digest('hex')
    assert.ok(report.includes(hash))
  }
  assert.doesNotMatch(
    report,
    /secret_header|private|example.org|SENSITIVE|CONFIDENTIAL/,
  )
  assert.match(report, /Not an independent certification/)
  assert.match(report, /1 affected \/ 2 rows/)
  assert.match(report, /Allowed values \(column 1\) \| 2 failed \/ 2 checked/)
  assert.match(report, /Allowed values \(column 1\) \| 1 failed \/ 1 checked/)
  await assert.rejects(
    qualityReport(original, result.data, custom, operations, []),
  )
})
test('empty data distinguishes unavailable checks from successes', async () => {
  const empty = parseCSV('n')
  const text = await qualityReport(empty, empty, rules, [], [])
  assert.match(text, /No eligible values/)
  assert.match(text, /Inactive/)
  assert.match(text, /Required column \| 1 failed \/ 1 checked/)
  assert.doesNotMatch(text, /NaN|Infinity/)
})

test('pipeline preflight tracks renamed, removed and reused names before processing rows', () => {
  const rename = ops[1]
  const drop = { type: 'dropColumn', column: 'code' }
  const useOld = { type: 'trimWhitespace', column: 'code' }
  const check = (...operations) =>
    pipelineRecipe({ ...doc, operations }, data.columns)
  assert.throws(
    () => check(rename, useOld),
    /step 2: "code" was renamed to "key" at step 1/,
  )
  assert.throws(
    () => check(drop, useOld),
    /step 2: "code" was removed at step 1/,
  )
  assert.throws(
    () => check({ ...rename, value: 'n' }),
    /step 1: That column name already exists/,
  )
  assert.throws(
    () => check(drop, { ...drop, column: 'n' }),
    /step 2: At least one column/,
  )
  const { recipe } = check(
    rename,
    { ...rename, column: 'key', value: 'code' },
    useOld,
  )
  assert.equal(previewRecipe(data, recipe).result.data.rows[0][0], 'A')
  assert.deepEqual(data.columns, ['code', 'n'])
})

test('numeric fill preflight defers data checks until atomic preview', () => {
  const { recipe } = pipelineRecipe(
    {
      ...doc,
      operations: [{ type: 'fillMissing', column: 'n', strategy: 'mean' }],
    },
    data.columns,
  )
  assert.equal(
    previewRecipe(data, recipe).result.data.rows.at(-1)[1],
    '1.666667',
  )
  const empty = parseCSV('code,n\nA,NA')
  assert.throws(() => previewRecipe(empty, recipe), /No numeric values/)
  assert.equal(empty.rows[0][1], 'NA')
})
