import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const engine = await import(
  process.argv[2] ? pathToFileURL(process.argv[2]) : '../csv.js'
)
const { parseCSV, profileData, applyOperation, serializeCSV } = engine
const steps = [
  { type: 'trimWhitespace', column: '*' },
  { type: 'removeDuplicates' },
  { type: 'fillMissing', column: 'amount', strategy: 'mean' },
]
console.log(process.version, process.platform, process.arch)
for (const size of [10000, 100000]) {
  const input =
    'id,name,amount,city,notes\r\n' +
    Array.from({ length: size }, (_, i) => {
      const n = i % (size * 0.9)
      return (
        n +
        '," Customer ' +
        n +
        ' ",' +
        (n % 10 ? n % 500 : '') +
        ',Kochi,"one, two"'
      )
    }).join('\r\n')
  const samples = []
  for (let run = 0; run < 6; run++) {
    global.gc?.()
    const start = performance.now()
    const data = parseCSV(input)
    const parsed = performance.now()
    const profile = profileData(data)
    const profiled = performance.now()
    const result = engine.applyRecipe
      ? engine.applyRecipe(data, { version: 1, operations: steps }).data
      : steps.reduce(applyOperation, data)
    const cleaned = performance.now()
    const csv = serializeCSV(result)
    const end = performance.now()
    assert.equal(profile.duplicateRows, size / 10)
    assert.equal(result.rows.length, 0.9 * size)
    assert.ok(
      csv.startsWith('\uFEFFid,name,amount,city,notes\r\n0,Customer 0,'),
    )
    if (run)
      samples.push([
        parsed - start,
        profiled - parsed,
        cleaned - profiled,
        end - cleaned,
        end - start,
      ])
  }
  const median = samples[0].map((_, i) =>
    samples
      .map((row) => row[i])
      .sort((a, b) => a - b)[2]
      .toFixed(2),
  )
  console.log(
    size,
    Buffer.byteLength(input),
    'bytes. Median ms (parse, profile, recipe, export, total)',
    median.join(' '),
  )
}
