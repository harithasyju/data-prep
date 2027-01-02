import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const format = process.argv[2]
if (!format) {
  for (const f of ['json', 'jsonl', 'xlsx', 'parquet']) {
    const samples = Array.from({ length: 3 }, () => {
      const result = spawnSync(
        process.execPath,
        [fileURLToPath(import.meta.url), f],
        { encoding: 'utf8' },
      )
      assert.equal(result.status, 0, result.stderr)
      return JSON.parse(result.stdout)
    })
    console.log(
      f,
      Object.fromEntries(
        Object.keys(samples[0]).map((k) => [
          k,
          samples.map((s) => s[k]).sort((a, b) => a - b)[1],
        ]),
      ),
    )
  }
} else {
  const adapter = await import(
    '../formats/' + ({ jsonl: 'json', xlsx: 'excel' }[format] || format) + '.js'
  )
  const source = {
    columns: ['id', 'label', 'active', 'amount'],
    rows: Array.from({ length: 10000 }, (_, i) => [
      String(i),
      'München, ' + i,
      i % 2 === 1,
      i % 10 ? String(i / 10) : null,
    ]),
  }
  const options = { sheet: 0, format }
  const before = performance.now()
  const bytes = adapter.write(source, options)
  const middle = performance.now()
  const result = await adapter.read(bytes, options)
  const end = performance.now()
  const rss = process.resourceUsage().maxRSS
  assert.deepEqual(result.rows, source.rows)
  console.log(
    JSON.stringify({
      bytes: bytes.length,
      writeMs: Math.round(middle - before),
      readMs: Math.round(end - middle),
      peakMiB: Math.round(rss / 1024),
    }),
  )
}
