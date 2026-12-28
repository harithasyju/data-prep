import assert from 'node:assert/strict'
import { investigate, previewRecipe } from '../csv.js'
console.log(process.version, process.platform, process.arch)
const rules = [
  { column: 'email', kind: 'email' },
  { column: 'id', kind: 'unique' },
  { column: 'amount', kind: 'required' },
]
const recipe = {
  version: 1,
  operations: [
    { type: 'trimWhitespace', column: '*' },
    { type: 'removeDuplicates' },
  ],
}
for (const size of [10000, 100000]) {
  const data = {
    columns: ['id', 'name', 'email', 'amount', 'date'],
    rows: Array.from({ length: size }, (_, i) => {
      const n = i % (size * 0.9)
      return [
        String(n),
        ' Customer ' + n + ' ',
        n % 10 ? 'a@example.org' : 'invalid',
        n % 5 ? String(n) : '',
        n % 2 ? '2024-12-31' : '31/12/2024',
      ]
    }),
  }
  function measure(fn) {
    const times = []
    for (let i = 0; i < 6; i++) {
      global.gc?.()
      const start = performance.now()
      fn()
      if (i) times.push(performance.now() - start)
    }
    return times.sort((a, b) => a - b)[2].toFixed(2)
  }
  const scan = measure(() =>
    assert.equal(investigate(data, rules).duplicates, size / 10),
  )
  const preview = measure(() =>
    assert.equal(
      previewRecipe(data, recipe, rules).result.data.rows.length,
      size * 0.9,
    ),
  )
  console.log(size, 'rows, median ms: scan', scan, 'preview', preview)
}
