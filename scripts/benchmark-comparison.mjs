import { compareData, parseCSV } from '../csv.js'
import assert from 'node:assert/strict'
console.log(process.version, process.platform, process.arch)
for (const size of [10000, 100000]) {
  const fixture = (current) =>
    'team,id,name,amount,region\n' +
    Array.from({ length: size }, (_, i) => {
      const n = current ? size + size / 10 - 1 - i : i
      return [
        n % 10,
        Math.floor(n / 10),
        'Person ' + n,
        current && n % 5 === 0 ? '' : n % 500,
        n % 2 ? 'east' : 'west',
      ].join(',')
    }).join('\n')
  const old = fixture(false),
    now = fixture(true)
  const rules = [
    { column: 'amount', kind: 'required' },
    { column: 'region', kind: 'allowed', values: ['east', 'west'] },
  ]
  const samples = []
  for (let run = 0; run < 6; run++) {
    global.gc?.()
    const start = performance.now()
    const a = parseCSV(old),
      b = parseCSV(now)
    const parsed = performance.now()
    const { summary } = await compareData(a, b, ['team', 'id'], [], rules)
    const end = performance.now()
    assert.equal(summary.counts.modified, (size * 18) / 100)
    assert.equal(summary.counts.moved, (size * 9) / 10)
    assert.equal(summary.counts.added, size / 10)
    assert.equal(summary.counts.removed, size / 10)
    assert.match(summary.current.sha256, /^[a-f0-9]{64}$/)
    if (run) samples.push([parsed - start, end - parsed, end - start])
  }
  const median = samples[0].map((_, i) =>
    samples
      .map((s) => s[i])
      .sort((a, b) => a - b)[2]
      .toFixed(2),
  )
  console.log(
    size,
    'rows per version. Bytes',
    Buffer.byteLength(old),
    Buffer.byteLength(now),
    'Median ms (parse both, compare, total)',
    median,
  )
}
