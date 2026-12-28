import test from 'node:test'
import assert from 'node:assert/strict'
import {
  investigate,
  validateRules,
  previewRecipe,
  applyRecipe,
  parseCSV,
} from '../csv.js'
import { report } from '../review.js'

const recipe = (...operations) => ({ version: 1, operations })
const trim = { type: 'trimWhitespace', column: '*' }
const dedupe = { type: 'removeDuplicates' }
const find = (result, title) => result.findings.find((f) => f.title === title)
test('forensics distinguishes mixed patterns from rule violations', () => {
  const source = parseCSV(
    'email,when,amount\nbad,2024-02-29,42\na@b.com,29/02/2024,text\nx@@y,2023-02-29,NA\nx@@y,2023-02-29,NA',
  )
  const result = investigate(source)
  assert.equal(result.cells, 12)
  assert.equal(result.missing, 2)
  assert.equal(result.duplicates, 1)
  assert.equal(find(result, 'Exact duplicates').examples[0].record, 4)
  assert.equal(find(result, 'Mixed date formats').count, 4)
  assert.equal(find(result, 'Mixed date formats').examples.length, 2)
  assert.equal(find(result, 'Calendar mismatch').count, 2)
  assert.equal(find(result, 'Possible email format issue').count, 3)
  assert.equal(find(result, 'Mixed value types').count, 2)
  for (const f of result.findings) {
    assert.ok(f.examples.length > 0 && f.examples.length <= 3 && f.explanation)
    assert.ok(['Info', 'Review'].includes(f.severity))
  }
})
test('marker policy, hidden Unicode, identical rows and example caps', () => {
  const result = investigate(
    parseCSV('a,b\n \u200b,\n\u00a0ok,NA\n x ,n/a\n x ,null\n x ,undefined'),
  )
  assert.equal(result.missing, 5)
  assert.equal(result.duplicates, 0)
  assert.equal(find(result, 'Hidden whitespace').count, 5)
  assert.equal(find(result, 'Hidden whitespace').examples.length, 3)
  assert.equal(investigate(parseCSV('a,b')).cells, 0)
  assert.deepEqual(
    investigate(parseCSV('email,date\na+b@sub.example.org,2024-02-29'))
      .findings,
    [],
  )
})
test('configured checks skip optional missing values and identify inactive headers', () => {
  const data = parseCSV('a,b\nx,1\nx,2\nNA,3\n,4')
  const checks = validateRules(
    data,
    ['required', 'unique', 'email', 'date', 'number'].map((kind) => ({
      column: 'a',
      kind,
    })),
  )
  assert.deepEqual(
    checks.map((c) => [c.checked, c.count]),
    [
      [4, 2],
      [2, 1],
      [2, 2],
      [2, 2],
      [2, 2],
    ],
  )
  assert.ok(checks.every((c) => c.severity === 'Rule violation'))
  assert.equal(
    validateRules(data, [{ column: 'gone', kind: 'required' }])[0].active,
    false,
  )
  assert.throws(() =>
    validateRules(data, [{ column: 'a', kind: 'constructor' }]),
  )
})
test('preview stages exactly the atomic result, including per-step row identity and rules', () => {
  const source = parseCSV('a,b\n x ,1\nx,1\ny,\nz,2')
  const snapshot = structuredClone(source)
  const steps = recipe(
    trim,
    dedupe,
    { type: 'dropMissing', column: 'b' },
    { type: 'renameColumn', column: 'a', value: 'label' },
    { type: 'dropColumn', column: 'b' },
  )
  const p = previewRecipe(source, steps, [{ column: 'b', kind: 'required' }])
  assert.deepEqual(p.result, applyRecipe(source, steps))
  assert.deepEqual(
    p.changes.map((c) => c.affected),
    [1, 1, 1, 2, 2],
  )
  assert.deepEqual(p.changes[0].examples[0], {
    record: 1,
    column: 'a',
    before: ' x ',
    after: 'x',
  })
  assert.equal(p.changes[1].examples[0].record, 2)
  assert.equal(p.changes[2].examples[0].record, 2)
  assert.equal(p.changes[3].examples[0].after, 'label')
  assert.equal(p.changes[4].examples[0].after, null)
  assert.equal(p.before.checks[0].count, 1)
  assert.equal(p.after.checks[0].active, false)
  assert.equal(p.result.history.length, 5)
  assert.throws(
    () =>
      previewRecipe(
        source,
        recipe(trim, dedupe, { type: 'dropColumn', column: 'gone' }),
      ),
    /step 3/,
  )
  assert.deepEqual(source, snapshot)
})
test('preview exposes newly created duplicates and stricter validation failures', () => {
  const source = parseCSV('id,n\n A ,2\nA,2')
  const steps = recipe(trim, {
    type: 'findReplace',
    column: 'n',
    find: '2',
    replace: 'two',
  })
  const p = previewRecipe(source, steps, [{ column: 'n', kind: 'number' }])
  assert.equal(p.before.duplicates, 0)
  assert.equal(p.after.duplicates, 1)
  assert.equal(p.after.checks[0].count, 2)
  assert.equal(p.changes[1].examples[0].after, 'two')
})
test('fill, case edits and no-ops give exact record counts with bounded samples', () => {
  const p = previewRecipe(
    parseCSV('a,b\n' + 'x,\n'.repeat(10)),
    recipe(
      trim,
      { type: 'fillMissing', column: 'b', strategy: 'custom', value: 'yes' },
      { type: 'standardizeCase', column: 'a', mode: 'upper' },
    ),
  )
  assert.deepEqual(
    p.changes.map((c) => c.affected),
    [0, 10, 10],
  )
  assert.equal(p.changes[1].examples.length, 5)
  assert.equal(p.after.missing, 0)
  assert.equal(p.changes[2].examples[0].after, 'X')
})
test('report escapes untrusted headers and examples, and handles empty datasets', () => {
  const html = report(parseCSV('<img>,email\n x ,<script>'), [])
  assert.doesNotMatch(html, /<img>|<script>/)
  assert.match(html, /&lt;script&gt;/)
  assert.doesNotMatch(report(parseCSV('a,b'), []), /NaN|Infinity|100%/)
})
