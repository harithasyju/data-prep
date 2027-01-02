import { input, inspect, execute } from './engine.js'
self.onmessage = async ({ data: { file, plan } }) => {
  try {
    postMessage({ progress: 'Reading local text and checking schema…' })
    const source = await input(file)
    if (!plan) return postMessage({ schema: inspect(source) })
    const { report, preview, csv } = await execute(plan, source, (id, kind) =>
      postMessage({ progress: id + ' · ' + kind }),
    )
    postMessage({
      report,
      preview,
      blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    })
  } catch (e) {
    postMessage({ error: e.message })
  }
}
