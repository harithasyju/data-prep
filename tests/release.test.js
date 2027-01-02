import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { parseConfig } from '../engine/config.js'
import { readPipeline, readContract } from '../engine/portable.js'
import { applyRecipe } from '../engine/recipe.js'
import { qualityReport } from '../engine/evidence.js'
import { validate } from '../workflows/engine.js'
const fixture = (file) =>
  readFileSync('packages/dataprep-cli/fixtures/' + file + '.json', 'utf8')
test('portable input rejects repeated names before last-key-wins can discard checks', async () => {
  for (const doc of [
    '{"rules":[{"column":"id","kind":"required"}],"rules":[]}',
    '{"operations":[{"column":"id","\\u0063olumn":"*"}]}',
    '{"version":2,"version":1}',
  ])
    await assert.rejects(parseConfig(doc), /Duplicate/)
  for (const [name, read] of [
    ['contract', readContract],
    ['pipeline', readPipeline],
  ]) {
    const doc = await parseConfig(fixture(name))
    assert.deepEqual(read(doc), JSON.parse(fixture(name)))
    assert.throws(() => read({ ...doc, version: 2 }))
  }
  const workflow = JSON.parse(readFileSync('tests/workflow/plan.json', 'utf8'))
  assert.throws(() => validate({ ...workflow, version: 2 }))
  assert.throws(() =>
    applyRecipe({ columns: ['id'], rows: [] }, { version: 2, operations: [] }),
  )
})
test('browser report v1 remains byte-compatible for a stable fixture', async () => {
  const data = {
    columns: ['id', 'label'],
    rows: [
      ['1', ''],
      ['2', 'x'],
    ],
  }
  assert.equal(
    await qualityReport(
      data,
      data,
      [{ column: 'label', kind: 'required' }],
      [],
      [],
    ),
    readFileSync('tests/workflow/quality.txt', 'utf8'),
  )
})
test('shipped format bundles match reviewed pins', () => {
  for (const [name, expected] of Object.entries({
    excel: '4e1817da666ccf0595baba246c463643cea80d0463f69e73f5e217b0d27a8111',
    parquet: 'e6c18b6260a05dfd758a0c056730f79023e5b0b4f84904503183f14e0bf3ecb6',
  })) {
    assert.equal(
      createHash('sha256')
        .update(readFileSync('dist/formats/vendor/' + name + '.js'))
        .digest('hex'),
      expected,
    )
  }
})

test('workbook archive rejects excessive entry counts and declared expansion', async () => {
  const { zipSync } = await import('../formats/vendor/excel.js')
  const { workbook } = await import('../formats/excel.js')
  const parts = Object.fromEntries(
    Array.from({ length: 501 }, (_, i) => ['part' + i, new Uint8Array()]),
  )
  assert.throws(() => workbook(zipSync(parts)), /500 entries/)
  // Synthetic central directory declares 16,000,001 bytes without inflating a large fixture.
  const bytes = zipSync(
    { 'xl/workbook.xml': new Uint8Array(17000) },
    { level: 0 },
  )
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  const directory = view.getUint32(bytes.length - 6, true)
  view.setUint16(directory + 10, 8, true)
  view.setUint32(directory + 24, 16000001, true)
  assert.throws(() => workbook(bytes), /16 MB expanded/)
})
