import { execute, input } from '../workflows/engine.js'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const plan = JSON.parse(readFileSync('tests/workflow/plan.json'))
for (const n of [10000, 20000]) {
  const body =
    'id,label\n' +
    Array.from(
      { length: n },
      (_, i) =>
        Math.floor(i / 2) +
        ',' +
        (i % 2 ? ' ' : '') +
        'Café ' +
        Math.floor(i / 2),
    ).join('\n')
  const file = new File([body], 'local.csv')
  const start = performance.now()
  const { report } = await execute(plan, await input(file))
  const elapsed = performance.now() - start
  assert.equal(report.stages.at(-1).after, n / 2)
  console.log(
    n,
    file.size,
    elapsed.toFixed(1),
    Math.round(process.resourceUsage().maxRSS / 1024),
  )
}
