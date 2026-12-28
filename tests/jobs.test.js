import test from 'node:test'
import assert from 'node:assert/strict'
import { createQueue } from '../jobs.js'
import {
  stageWithHistory,
  applyRecipe,
  parseCSV,
  serializeCSV,
} from '../csv.js'

function harness() {
  const pool = []
  const queue = createQueue(() => {
    const worker = {
      postMessage(message) {
        this.message = message
      },
      terminate() {
        this.dead = true
      },
      emit(data) {
        this.onmessage({ data })
      },
    }
    pool.push(worker)
    return worker
  })
  return { queue, pool }
}
test('late success, progress and error from replaced workers cannot overwrite the latest response', async () => {
  const { queue, pool } = harness()
  const messages = []
  const first = queue.run({ action: 'load' }, (p) => messages.push(p))
  pool[0].emit({ progress: 'Reading' })
  const second = queue.run({ action: 'load' })
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(pool[0].dead, true)
  pool[0].emit({ progress: 'Old' })
  pool[0].emit({ value: 'wrong' })
  pool[0].onerror()
  pool[1].emit({ value: 'latest' })
  assert.equal(await second, 'latest')
  assert.deepEqual(messages, ['Reading'])
})
test('cancelling synchronous work rejects once and permits retry', async () => {
  const { queue, pool } = harness()
  const result = queue.run({ action: 'preview' })
  queue.stop()
  queue.stop()
  pool[0].emit({ value: 'invalid' })
  await assert.rejects(result, { name: 'AbortError' })
  const retry = queue.run({ action: 'export' })
  assert.notEqual(pool[0].message.id, pool[1].message.id)
  pool[1].emit({ value: 'ok' })
  assert.equal(await retry, 'ok')
})
test('message failure releases the worker, recoverable errors preserve the cache', async () => {
  const { queue, pool } = harness()
  const bad = queue.run({})
  pool[0].emit({ error: 'invalid input' })
  await assert.rejects(bad, /invalid input/)
  const failed = queue.run({})
  pool[0].onmessageerror()
  await assert.rejects(failed, /Retry/)
  const next = queue.run({})
  pool[1].emit({ value: 42 })
  assert.equal(await next, 42)
})
test('compact history matches full snapshots through the undo boundary', () => {
  const source = parseCSV('id,name\n1, Ada \n1, Ada \n2, b')
  const operations = [
    { type: 'removeDuplicates' },
    ...Array(33).fill({ type: 'trimWhitespace', column: '*' }),
    { type: 'renameColumn', column: 'name', value: 'label' },
  ]
  const plan = { version: 1, operations }
  const expected = applyRecipe(source, plan)
  const project = (d) => ({ count: d.rows.length, columns: d.columns })
  const events = []
  const compact = stageWithHistory(source, plan, project, [], (i, n) =>
    events.push([i, n]),
  )
  assert.equal(compact.history.length, 30)
  assert.deepEqual(
    compact.history,
    expected.history.map((s) => ({ data: project(s.data), index: s.index })),
  )
  assert.equal(serializeCSV(compact.data), serializeCSV(expected.data))
  assert.deepEqual(events.at(-1), [35, 35])
  assert.equal(source.rows[0][1], ' Ada ')
})
test('a failed compact replay never mutates its source', () => {
  const source = parseCSV('a,b\n1,2')
  const plan = {
    version: 1,
    operations: [
      { type: 'dropColumn', column: 'a' },
      { type: 'dropColumn', column: 'b' },
    ],
  }
  assert.throws(
    () => stageWithHistory(source, plan, (d) => d.columns),
    /step 2/,
  )
  assert.deepEqual(source, parseCSV('a,b\n1,2'))
})

import { stageOperation } from '../engine/operations.js'
import { applyOperation, measureQuality, investigate } from '../csv.js'
test('sparse transformations share only immutable rows and keep standalone copies independent', () => {
  const data = parseCSV('id,v\n1,ok\n2, NA \n3,')
  for (const op of [
    { type: 'trimWhitespace', column: '*' },
    { type: 'trimWhitespace', column: 'v' },
    { type: 'standardizeCase', column: 'v', mode: 'lower' },
    { type: 'findReplace', column: 'v', find: 'NA', replace: 'NA2' },
    { type: 'fillMissing', column: 'v', strategy: 'custom', value: 'unknown' },
  ]) {
    const stage = stageOperation(data, op)
    const independent = applyOperation(data, op)
    assert.deepEqual(stage, independent)
    assert.equal(stage.rows[0], data.rows[0])
    independent.rows[0][1] = 'changed'
    assert.equal(data.rows[0][1], 'ok')
  }
})
test('lightweight preview measurements match the forensic report including inactive rules', () => {
  const rules = [
    { column: 'id', kind: 'unique' },
    { column: 'v', kind: 'required' },
    { column: 'gone', kind: 'present' },
    { column: 'gone', kind: 'email' },
  ]
  for (const data of [parseCSV('id,v\n1,\n1,\n2,NA'), parseCSV('id,v')]) {
    const compact = measureQuality(data, rules)
    const full = investigate(data, rules)
    assert.equal(compact.missing, full.missing)
    assert.equal(compact.duplicates, full.duplicates)
    assert.deepEqual(
      compact.checks,
      full.checks.map(({ column, title, count, active, checked }) => ({
        column,
        title,
        failed: count,
        active,
        checked,
      })),
    )
  }
})
