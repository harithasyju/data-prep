import { parseCSV } from '../engine/parse.js'
import { serializeCSV } from '../engine/serialize.js'
import { stageOperation } from '../engine/operations.js'

export const PAGE = 25
const MAX_ROWS = 10000
const FUNCTIONS = new Set(
  `abs avg coalesce count date datetime dense_rank first_value
  group_concat ifnull iif instr julianday lag last_value lead length like lower ltrim
  max min nullif rank replace round row_number rtrim strftime substr substring sum
  time total trim typeof unixepoch upper`.split(/\s+/),
)

export const quote = (name) => '"' + name.replaceAll('"', '""') + '"'

export function uniqueNames(columns) {
  const used = new Set()
  return columns.map((column, index) => {
    const base = column || 'Column ' + (index + 1)
    let name = base,
      suffix = 1
    while (used.has(name.toLowerCase())) name = base + ' (' + ++suffix + ')'
    used.add(name.toLowerCase())
    return name
  })
}

export function checkSources(sources) {
  if (!sources.length || sources.length > 4)
    throw Error('Load one to four tables.')
  const names = new Set()
  let bytes = 0
  for (const { name, file } of sources) {
    if (!/^[a-z][a-z0-9_]{0,39}$/i.test(name) || /^sqlite_/i.test(name))
      throw Error(
        'Use a letter followed by letters, digits or underscores, up to 40 characters. Avoid sqlite_.',
      )
    if (names.has(name.toLowerCase()))
      throw Error('Choose a different table name.')
    names.add(name.toLowerCase())
    if (!/\.(csv|tsv|txt)$/i.test(file.name))
      throw Error('Choose a CSV, TSV or TXT file.')
    bytes += file.size
  }
  if (bytes > 15 * 1024 * 1024) throw Error('Total source size exceeds 15 MiB.')
}

// This is an editor restriction. SQLite authorizes the compiled operations below.
export function statement(text) {
  if (text.length > 16000) throw Error('Limit SQL to 16,000 characters.')
  const sql = text.trim().replace(/;$/, '')
  if (!/^(select|with)\b/i.test(sql) || /[;\0]/.test(sql))
    throw Error(
      'Enter one SELECT or WITH query. Only a final semicolon is supported.',
    )
  return sql
}

export function authorize(c, names) {
  return (_, action, table, detail, schema) => {
    if (action === c.SQLITE_SELECT) return c.SQLITE_OK
    if (
      action === c.SQLITE_READ &&
      (schema === 'main' || !schema) &&
      names.has(table)
    )
      return c.SQLITE_OK
    if (action === c.SQLITE_FUNCTION && FUNCTIONS.has(detail))
      return c.SQLITE_OK
    return c.SQLITE_DENY
  }
}

export function database(sqlite) {
  const c = sqlite.capi
  const db = new sqlite.oo1.DB(':memory:')
  db.exec(
    'PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA hard_heap_limit=134217728',
  )
  for (const [key, limit] of Object.entries({
    LENGTH: 1048576,
    SQL_LENGTH: 65536,
    COLUMN: 150,
    EXPR_DEPTH: 60,
    COMPOUND_SELECT: 10,
    VDBE_OP: 50000,
    LIKE_PATTERN_LENGTH: 512,
    ATTACHED: 0,
    VARIABLE_NUMBER: 150,
  }))
    c.sqlite3_limit(db, c['SQLITE_LIMIT_' + key], limit)

  const tables = []
  let cells = 0,
    rowsLoaded = 0,
    result

  async function load(sources, progress) {
    checkSources(sources)
    for (const { name, file, operations = [] } of sources.slice(
      tables.length,
    )) {
      progress('Reading table ' + (tables.length + 1))
      let text
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(
          await file.arrayBuffer(),
        )
      } catch {
        throw Error('Could not read the file as UTF-8. Select it again.')
      }
      let data = parseCSV(text)
      for (const op of operations) data = stageOperation(data, op)
      if (data.columns.some((name) => name.length > 256))
        throw Error('Shorten column names to 256 characters before importing.')
      const columns = uniqueNames(data.columns)
      cells += columns.length * data.rows.length
      rowsLoaded += data.rows.length
      if (cells > 2000000 || rowsLoaded > 100000)
        throw Error(
          'Combined limit exceeded. Use at most 100,000 rows and 2 million cells.',
        )
      db.exec('PRAGMA query_only=OFF')
      db.transaction(() => {
        db.exec(
          'CREATE TABLE ' +
            quote(name) +
            ' (' +
            columns.map((col) => quote(col) + ' TEXT').join(',') +
            ')',
        )
        const insert = db.prepare(
          'INSERT INTO ' +
            quote(name) +
            ' VALUES (' +
            columns.map(() => '?').join(',') +
            ')',
        )
        try {
          for (const [index, row] of data.rows.entries()) {
            if (index % 5000 === 0)
              progress('Loading row ' + (index + 1) + ' of ' + data.rows.length)
            insert.bind(row.map((v) => (v === '' ? null : v))).step()
            insert.reset()
          }
        } finally {
          insert.finalize()
        }
      })
      tables.push({ name, columns, rows: data.rows.length })
    }
    result = null
    return tables
  }

  function query(text) {
    const sql = statement(text)
    result = null
    const start = performance.now()
    db.exec('PRAGMA query_only=ON')
    const auth = authorize(c, new Set(tables.map((t) => t.name)))
    if (c.sqlite3_set_authorizer(db, auth, 0) !== c.SQLITE_OK)
      throw Error('Could not enable read restrictions.')
    let stmt
    try {
      stmt = db.prepare(sql)
      if (!c.sqlite3_stmt_readonly(stmt.pointer) || stmt.parameterCount)
        throw Error('Use a read-only query without parameter placeholders.')
      const columns = uniqueNames(stmt.getColumnNames([]))
      const types = columns.map(() => new Set())
      const rows = []
      let remaining = 2000000,
        truncated = false
      const limit = Math.min(MAX_ROWS, Math.floor(100000 / columns.length))
      while (stmt.step()) {
        if (rows.length === limit) {
          truncated = true
          break
        }
        const row = []
        for (let i = 0; i < columns.length; i++) {
          const type = c.sqlite3_column_type(stmt.pointer, i)
          if (type === c.SQLITE_BLOB)
            throw Error('BLOB results are unsupported. Select text or numbers.')
          const value = stmt.get(i)
          const str = value === null ? null : String(value)
          if (str !== null && (str.length > 16384 || str.includes('\0')))
            throw Error(
              'Result contains a NUL or a value over 16,384 characters. Try substr().',
            )
          remaining -= str?.length ?? 0
          row.push(str)
        }
        if (remaining < 0) {
          truncated = true
          break
        }
        for (let i = 0; i < columns.length; i++)
          types[i].add(
            ['', 'INTEGER', 'REAL', 'TEXT', 'BLOB', 'NULL'][
              c.sqlite3_column_type(stmt.pointer, i)
            ],
          )
        rows.push(row)
      }
      if (truncated && !rows.length)
        throw Error(
          'First result row exceeds the text limit. Select fewer columns.',
        )
      result = { columns, rows }
      return {
        columns,
        types: types.map((set) => [...set].join(' / ') || 'unknown'),
        count: rows.length,
        truncated,
        ms: Math.round(performance.now() - start),
        ...page(0),
      }
    } finally {
      stmt?.finalize()
      c.sqlite3_set_authorizer(db, 0, 0)
    }
  }

  function page(index) {
    return { index, rows: result.rows.slice(index * PAGE, (index + 1) * PAGE) }
  }
  function download() {
    const rows = result.rows.map((row) => row.map((v) => v ?? ''))
    return new Blob([serializeCSV({ columns: result.columns, rows })], {
      type: 'text/csv;charset=utf-8',
    })
  }
  return { load, query, page, download }
}
