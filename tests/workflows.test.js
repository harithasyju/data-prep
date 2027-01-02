import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  validate,
  preflight,
  execute,
  input,
  documentJSON,
} from '../workflows/engine.js'
import { parseCSV } from '../engine/parse.js'
import { read } from '../formats/json.js'
import { bridge, encode } from '../formats/table.js'
const load = (name) => readFileSync('tests/workflow/' + name, 'utf8')
const plan = () => documentJSON(load('plan.json'))
const source = () => parseCSV(load('input.csv'))
test('golden replay with safe CSV, independent logical digest and immutable input', async () => {
  const events = [],
    data = source()
  const run = await execute(plan(), data, (id) => events.push(id))
  assert.deepEqual(run.report, JSON.parse(load('summary.json')))
  assert.deepEqual(
    events,
    plan().steps.map((s) => s.id),
  )
  assert.equal(
    run.csv,
    "\ufeffid,label\r\n9007199254740993,Alice\r\n2,'=SECRET\r\n",
  )
  assert.equal(
    run.report.input,
    createHash('sha256').update(JSON.stringify(data)).digest('hex'),
  )
  assert.deepEqual(data, source())
  assert.deepEqual(run, await execute(JSON.parse(JSON.stringify(plan())), data))
  assert.ok(!JSON.stringify(run.report).includes('SECRET'))
})
test('reject ambiguous, unsupported, cyclic and nonportable definitions', () => {
  for (const change of [
    (p) => (p.version = 2),
    (p) => p.steps.reverse(),
    (p) => (p.steps[0].after = 'output'),
    (p) => (p.steps[2].after = 'trim'),
    (p) => (p.steps[2].id = 'baseline'),
    (p) => (p.steps[1].kind = 'sql'),
    (p) => (p.steps[0].params.format = 'xlsx'),
    (p) => (p.steps[2].params.column = 'missing'),
    (p) => (p.steps[2].params.type = 'findReplace'),
    (p) => (p.steps[1].params.fn = 'alert(1)'),
    (p) => (p.steps[4].params.rules[0].column = 'other'),
    (p) => (p.steps[4].params.rules = []),
    (p) => (p.schema[0].name = '*'),
    (p) => (p.schema[0].name = 'label'),
    (p) => (p.steps = Array(25).fill(p.steps[1])),
  ]) {
    const p = plan()
    change(p)
    assert.throws(() => validate(p))
  }
  for (const s of [
    '{',
    '{"a":1,"a":1}',
    '{"x":9007199254740993}',
    ' '.repeat(65537),
  ])
    assert.throws(() => documentJSON(s))
})
test('preflight rejects schema and type drift before progress', async () => {
  for (const text of ['id,label\na,b', 'label,id\nb,1', 'id\n1']) {
    let started = false
    await assert.rejects(
      execute(plan(), parseCSV(text), () => (started = true)),
      /Import/,
    )
    assert.equal(started, false)
  }
  assert.throws(
    () => preflight(plan(), { columns: ['id', 'label'], rows: Array(20001) }),
    /Limit/,
  )
  await assert.rejects(input(new File(['test'], 'test.sql')))
  await assert.rejects(input(new File([new Uint8Array(5000001)], 'test.csv')))
})
test('late contract failure never exports or mutates', async () => {
  const data = source()
  data.rows[1][1] = 'other'
  const copy = structuredClone(data),
    events = []
  await assert.rejects(
    execute(plan(), data, (id) => events.push(id)),
    /gate · Rule 1 failed 1 of 3/,
  )
  assert.deepEqual(data, copy)
  assert.ok(!events.includes('output'))
})
test('reviewed interchange keeps integer and decimal lexemes', async () => {
  const bytes = bridge(
    read(
      encode(
        '[{"id":9007199254740993,"label":"ok","amount":0.00000000000000001}]',
      ),
    ),
  )
  const data = await input(new File([bytes], 'converted.csv'))
  assert.deepEqual(data.rows[0], [
    '9007199254740993',
    'ok',
    '0.00000000000000001',
  ])
  const p = plan()
  p.schema.push({ name: 'amount', inferred: 'number' })
  assert.match(
    (await execute(p, data)).csv,
    /9007199254740993,ok,0.00000000000000001/,
  )
})
