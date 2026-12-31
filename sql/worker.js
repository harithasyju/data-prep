import { t as init } from './vendor/sqlite3-bundler-friendly-CKJF5XEn.mjs'
import { database } from './engine.js'

globalThis.sqlite3ApiConfig = {
  disable: {
    vfs: {
      opfs: true,
      'opfs-vfs': true,
      'opfs-sahpool': true,
      'opfs-wl': true,
      kvvfs: true,
    },
  },
}
let db
const progress = (label) => postMessage({ progress: label })
self.onmessage = async ({ data }) => {
  try {
    if (!db) {
      progress('Starting SQLite')
      db = database(await init({ print: () => {}, printErr: () => {} }))
      if (data.action !== 'load') await db.load(data.sources, progress)
    }
    let value
    switch (data.action) {
      case 'load':
        value = await db.load(data.sources, progress)
        break
      case 'query':
        progress('Running query')
        try {
          value = db.query(data.sql)
        } catch (error) {
          const reason = String(error.message || 'Query failed.').slice(0, 360)
          if (
            error instanceof WebAssembly.RuntimeError ||
            reason.includes('SQLITE_NOMEM')
          )
            throw error
          postMessage({ error: reason, queryError: true })
          return
        }
        break
      case 'page':
        value = db.page(data.index)
        break
      case 'export':
        value = db.download()
        break
      default:
        throw Error('Unknown task.')
    }
    postMessage({ value })
  } catch (error) {
    postMessage({
      error: String(error.message || 'SQLite operation failed.').slice(0, 360),
    })
  }
}
