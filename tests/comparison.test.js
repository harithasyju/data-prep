import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  alignColumns,
  matchRecords,
  compareData,
  filterEntries,
  qualityChanges,
  diffCsv,
  changeReport,
  parseCSV,
} from '../csv.js'

const table = (...rows) => ({ columns: ['id', 'v'], rows })
test('additions and removals do not change relative rank. Edits use aligned columns', () => {
  const a = table(['1', 'x'], ['2', 'y'], ['3', 'z'])
  const b = parseCSV('v,id\nnew,0\nx,1\nZ,3')
  const result = matchRecords(a, b, ['id'])
  assert.deepEqual(result.counts, {
    added: 1,
    removed: 1,
    unchanged: 1,
    modified: 1,
    missing: 0,
    duplicate: 0,
    ambiguous: 0,
    moved: 0,
    fields: 1,
  })
  assert.deepEqual(result.edits, [0, 1])
  assert.deepEqual(result.schema.reordered, ['id', 'v'])
  assert.equal(result.entries[2].right, 2)
  assert.deepEqual(filterEntries(result.entries, a, b, 'modified', 'z'), [
    result.entries[2],
  ])
  assert.equal(filterEntries(result.entries, a, b, 'added', 'NEW').length, 1)
})
test('reordering is orthogonal to field changes', () => {
  const a = table(['1', 'unchanged'], ['2', 'was'], ['3', 'same'])
  const b = table(['2', 'new'], ['1', 'unchanged'], ['3', 'same'])
  const { counts, entries } = matchRecords(a, b, ['id'])
  assert.equal(counts.moved, 2)
  assert.equal(counts.unchanged, 2)
  assert.equal(counts.modified, 1)
  assert.deepEqual(
    filterEntries(entries, a, b, 'moved', '').map((e) => e.right),
    [1, 0],
  )
})
test('missing components, duplicate groups and ambiguous counterparts stay unpaired on both sides', () => {
  const a = table(
    ['1', 'a'],
    ['1', 'b'],
    ['2', 'a'],
    ['3', 'a'],
    ['3', 'a'],
    ['', 'a'],
  )
  const b = table(
    ['1', 'a'],
    ['2', 'x'],
    ['2', 'y'],
    ['3', 'q'],
    ['3', 'a'],
    [' N/A ', 'b'],
  )
  const { entries, problems, counts } = matchRecords(a, b, ['id'])
  assert.equal(entries.length, 12)
  assert.ok(entries.every((e) => e.left < 0 !== e.right < 0))
  assert.equal(
    counts.added + counts.removed + counts.modified + counts.unchanged,
    0,
  )
  for (const side of problems)
    assert.deepEqual(side, {
      duplicateGroups: 2,
      duplicate: 4,
      missing: 1,
      ambiguous: 1,
    })
  assert.equal(filterEntries(entries, a, b, 'unresolved', '').length, 12)
})
test('composite keys preserve separators, leading zeroes, case and whitespace', () => {
  const a = table(
    ['a|b', 'c'],
    ['a', 'b|c'],
    ['01', 'A'],
    [' 1', 'A'],
    ['1', 'a'],
    ['1', 'NULL'],
  )
  const b = table(...a.rows.slice(0, 2), ['1', 'A'])
  const { counts } = matchRecords(a, b, ['id', 'v'])
  assert.equal(counts.unchanged, 2)
  assert.equal(counts.removed, 3)
  assert.equal(counts.added, 1)
  assert.equal(counts.missing, 1)
})
test('renames require explicit one-to-one mapping and never overwrite common fields', () => {
  const a = table(['1', 'old'])
  const b = parseCSV('key,new,extra\n1,after,other')
  for (const keys of [[], ['id'], ['id', 'id']])
    assert.throws(() => matchRecords(a, b, keys))
  const mapping = [['id', 'key']]
  const first = matchRecords(a, b, ['id'], mapping)
  assert.deepEqual(first.schema.added, ['new', 'extra'])
  assert.deepEqual(first.schema.removed, ['v'])
  assert.equal(first.counts.modified, 0)
  assert.equal(
    matchRecords(a, b, ['id'], [...mapping, ['v', 'new']]).counts.modified,
    1,
  )
  assert.throws(() =>
    alignColumns(a.columns, b.columns, [...mapping, ['v', 'key']]),
  )
  assert.throws(() => alignColumns(a.columns, ['id', 'x'], [['id', 'x']]))
})
test('empty tables and absent required columns never imply a passing validation', async () => {
  const a = table(),
    b = parseCSV('id\n1')
  const { summary } = await compareData(
    a,
    b,
    ['id'],
    [],
    [
      { column: 'v', kind: 'present' },
      { column: 'v', kind: 'required' },
    ],
  )
  assert.equal(summary.counts.added, 1)
  assert.equal(summary.current.failedRules, 1)
  assert.equal(summary.current.activeRules, 1)
  const q = qualityChanges(summary)
  assert.equal(q[0].delta, null)
  assert.equal(q[4].current, 'Inactive')
  assert.equal(matchRecords(a, a, ['id']).entries.length, 0)
})
test('reports are reproducible, aggregate only and include independently checked hashes and quality denominators', async () => {
  const a = table(['a', 'private@example.org'], ['b', 'ok'])
  const b = table(['a', ''], ['b', 'ok'], ['b', 'ok'])
  const inputs = [a, b, ['id'], [], [{ kind: 'required', column: 'v' }]]
  const copy = structuredClone(inputs)
  const { summary } = await compareData(...inputs)
  assert.deepEqual(inputs, copy)
  assert.deepEqual(summary, (await compareData(...inputs)).summary)
  assert.equal(
    summary.previous.sha256,
    createHash('sha256').update(JSON.stringify(a)).digest('hex'),
  )
  assert.equal(summary.current.duplicates, 1)
  assert.equal(summary.current.missing, 1)
  assert.equal(summary.current.checks[0].failed, 1)
  assert.ok(qualityChanges(summary)[0].delta > 0)
  const report = changeReport(summary)
  assert.match(report, /Missing cells" \| 0 \/ 4 → 1 \/ 6/)
  assert.doesNotMatch(report + JSON.stringify(summary), /private@example/)
})
test('CSV protects hostile field names and values including multiline and invisible prefixes', () => {
  const a = {
    columns: ['id', '=field'],
    rows: [
      ['1', '\u200b+cmd'],
      ['2', 'a,"b"'],
    ],
  }
  const b = {
    columns: a.columns,
    rows: [
      ['1', '@SUM(1,2)'],
      ['2', '\n=1+1'],
    ],
  }
  const { entries, schema } = matchRecords(a, b, ['id'])
  const csv = parseCSV(diffCsv(entries, a, b, schema), ',')
  assert.deepEqual(csv.rows[0].slice(4), [
    "'=field",
    "'=field",
    "'\u200b+cmd",
    "'@SUM(1,2)",
  ])
  assert.deepEqual(csv.rows[1].slice(-2), ['a,"b"', "'\n=1+1"])
})

test('each input record is accounted for exactly once across uneven key groups', () => {
  for (let size = 0; size < 60; size++) {
    const fixture = (n, period) =>
      table(
        ...Array.from({ length: n }, (_, i) => [
          i % 11 ? String(i % period) : 'NA',
          String(i),
        ]),
      )
    const a = fixture(size, 19),
      b = fixture(60 - size, 23)
    const { entries } = matchRecords(a, b, ['id'])
    for (const [side, data] of [
      ['left', a],
      ['right', b],
    ]) {
      const indices = entries
        .map((e) => e[side])
        .filter((i) => i >= 0)
        .sort((x, y) => x - y)
      assert.deepEqual(
        indices,
        data.rows.map((_, i) => i),
      )
    }
    for (const { left, right } of entries) {
      if (left < 0 || right < 0) continue
      const key = a.rows[left][0]
      assert.notEqual(key, 'NA')
      assert.equal(key, b.rows[right][0])
      for (const data of [a, b])
        assert.equal(data.rows.filter((row) => row[0] === key).length, 1)
    }
  }
})
