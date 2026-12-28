import assert from 'node:assert/strict'
import {
  contract,
  pipeline,
  pipelineRecipe,
  previewRecipe,
  qualityReport,
  validateRules,
} from '../csv.js'

async function measure(run) {
  const times = []
  for (let i = 0; i < 6; i++) {
    global.gc?.()
    const start = performance.now()
    await run()
    if (i) times.push(performance.now() - start)
  }
  return times.sort((a, b) => a - b)[2].toFixed(2)
}
console.log(process.version, process.platform, process.arch)
const columns = ['id', 'name', 'region', 'amount', 'date']
const { rules } = contract([
  { column: 'id', kind: 'present' },
  { column: 'id', kind: 'unique' },
  { column: 'amount', kind: 'required' },
  { column: 'amount', kind: 'range', min: 0, max: 500 },
  { column: 'region', kind: 'allowed', values: ['east', 'west'] },
  { column: 'date', kind: 'date' },
])
const plan = pipeline(columns, [
  { type: 'trimWhitespace', column: '*' },
  { type: 'removeDuplicates' },
])
for (const size of [10000, 100000]) {
  const data = {
    columns,
    rows: Array.from({ length: size }, (_, i) => {
      const n = i % (size * 0.9)
      return [
        String(n),
        ' Person ' + n + ' ',
        n % 2 ? 'east' : 'west',
        n % 5 ? String(n % 600) : '',
        '2024-02-29',
      ]
    }),
  }
  const validation = await measure(() =>
    assert.equal(validateRules(data, rules)[1].count, size / 10),
  )
  const stage = () =>
    previewRecipe(data, pipelineRecipe(plan, columns).recipe, rules)
  const preview = await measure(() =>
    assert.equal(stage().result.data.rows.length, size * 0.9),
  )
  const { changes, result } = stage()
  const report = await measure(async () => {
    const text = await qualityReport(
      data,
      result.data,
      rules,
      result.operations,
      changes,
    )
    assert.equal(text.match(/SHA-256 [a-f0-9]{64}/g)?.length, 4)
  })
  console.log(size, 'rows, median milliseconds', {
    validation,
    preview,
    report,
  })
}
