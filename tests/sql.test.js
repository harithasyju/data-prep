import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  quote,
  uniqueNames,
  statement,
  authorize,
  checkSources,
} from '../sql/engine.js'

test('SQL names quote embedded double quotes and avoid SQLite header collisions', () => {
  assert.equal(quote('a"b'), '"a""b"')
  assert.deepEqual(uniqueNames(['id', 'ID', 'id (2)', 'id', '']), [
    'id',
    'ID (2)',
    'id (2) (2)',
    'id (3)',
    'Column 5',
  ])
})
test('table and aggregate source limits are enforced', () => {
  const source = { name: 't', file: { size: 100, name: 'input.csv' } }
  checkSources([source])
  for (const name of ['a b', 'sqlite_master', 'a"b', '1', 'x'.repeat(41)])
    assert.throws(() => checkSources([{ ...source, name }]))
  assert.throws(() => checkSources([source, { ...source, name: 'T' }]))
  assert.throws(() =>
    checkSources([
      source,
      { name: 'other', file: { name: 'data.tsv', size: 15 * 1024 ** 2 } },
    ]),
  )
  assert.throws(() =>
    checkSources([{ name: 'ok', file: { name: 'data.xlsx', size: 5 } }]),
  )
  assert.throws(() =>
    checkSources(
      Array.from({ length: 5 }, (_, i) => ({ ...source, name: 't' + i })),
    ),
  )
})
test('editor rejects unsupported syntax and oversized queries', () => {
  assert.equal(statement(' SELECT 1; '), 'SELECT 1')
  for (const sql of [
    'PRAGMA table_list',
    'DELETE FROM a',
    'SELECT 1; SELECT 2',
    'SELECT 1\0',
    'SELECT ' + ' '.repeat(16000),
  ])
    assert.throws(() => statement(sql))
})
test('authorizer defaults to deny including unknown actions, functions and non-user tables', () => {
  const allow = authorize(
    {
      SQLITE_SELECT: 21,
      SQLITE_READ: 20,
      SQLITE_FUNCTION: 31,
      SQLITE_OK: 0,
      SQLITE_DENY: 1,
    },
    new Set(['t']),
  )
  assert.equal(allow(0, 20, 't', 'id', 'main'), 0)
  assert.equal(allow(0, 31, null, 'count'), 0)
  for (const args of [
    [999],
    [20, 't', 'id', 'temp'],
    [20, 'sqlite_master', 'name', 'main'],
    [31, null, 'load_extension'],
    [31, null, 'readfile'],
    [18],
    [9],
    [24],
    [19],
  ])
    assert.equal(allow(0, ...args), 1)
})
test('bundled SQLite assets match pinned upstream release and Cloudflare file limit', () => {
  for (const [path, hash] of Object.entries({
    'sqlite3.wasm':
      '179b9ead9276152427a51ff88a9e670fb35a13ff432713f9fdf0a4788ecdb3b5',
    'sqlite3-bundler-friendly-CKJF5XEn.mjs':
      '95029f9310456109eb7bc51e62ff1321ec712b35cd992b5322d0f543e978edd9',
    'LICENSE.md':
      '0e477752267338eb6349017ec47b3caaad78323df6a31f165b46a95d20b9811e',
  })) {
    const file = 'dist/sql/vendor/' + path
    assert.ok(statSync(file).size < 25 * 1024 ** 2)
    assert.equal(
      createHash('sha256').update(readFileSync(file)).digest('hex'),
      hash,
    )
  }
})
