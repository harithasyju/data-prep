import { zipSync, unzipSync, SaxesParser } from './vendor/excel.js'
import { check, decode, encode, validate, display } from './table.js'
const office =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
function xml(bytes, open, close = () => {}, text = () => {}) {
  check(bytes)
  const parser = new SaxesParser()
  let depth = 0
  parser.on('doctype', () =>
    check(false, 'XML declarations with DTDs are forbidden.'),
  )
  parser.on('opentag', (n) => {
    check(++depth < 64)
    open(n.name.split(':').pop(), n.attributes)
  })
  parser.on('closetag', (n) => {
    depth--
    close(n.name.split(':').pop())
  })
  parser.on('text', text)
  parser.on('cdata', text)
  parser.write(decode(bytes)).close()
}
// fflate's synchronous extractor does not verify ZIP checksums.
// Restrict input to a single classic ZIP directory and verify every consumed XML part.
function verifyParts(bytes, files) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (i) => view.getUint16(i, true),
    u32 = (i) => view.getUint32(i, true)
  let end = bytes.length - 22
  while (end >= 0 && end >= bytes.length - 65557 && u32(end) !== 0x06054b50)
    end--
  check(
    end >= 0 &&
      u32(end) === 0x06054b50 &&
      u32(end + 4) === 0 &&
      u16(end + 10) <= 500 &&
      end + 22 + u16(end + 20) === bytes.length,
  )
  let offset = u32(end + 16)
  const verified = new Set()
  for (let i = 0; i < u16(end + 10); i++) {
    check(u32(offset) === 0x02014b50 && !(u16(offset + 8) & 1))
    const len = u16(offset + 28)
    const path = decode(bytes.subarray(offset + 46, offset + 46 + len))
    if (Object.hasOwn(files, path)) {
      const part = files[path]
      check(part.length === u32(offset + 24))
      let crc = -1
      for (const byte of part) {
        crc ^= byte
        for (let bit = 0; bit < 8; bit++)
          crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
      }
      check(~crc >>> 0 === u32(offset + 16), 'Workbook checksum failed.')
      verified.add(path)
    }
    offset += 46 + len + u16(offset + 30) + u16(offset + 32)
  }
  check(offset === end && verified.size === Object.keys(files).length)
}
export function workbook(bytes) {
  let size = 0
  const seen = new Set()
  const files = unzipSync(bytes, {
    filter: (entry) => {
      const n = entry.name
      check(
        !seen.has(n) &&
          (entry.compression !== 0 || entry.size === entry.originalSize) &&
          !n.includes('..') &&
          !/vba|macrosheet|activex|externalLinks|embeddings/i.test(n),
        'Unsafe or duplicate workbook part.',
      )
      seen.add(n)
      size += entry.originalSize
      check(
        size <= 16000000 && seen.size <= 500,
        'Workbook exceeds 16 MB expanded or 500 entries.',
      )
      return /^(?:\[Content_Types\]\.xml|xl\/(?:workbook.xml|_rels\/workbook.xml.rels|sharedStrings.xml|worksheets\/[^/]+\.xml))$/.test(
        n,
      )
    },
  })
  verifyParts(bytes, files)
  check(
    !/macroEnabled|vbaProject/i.test(decode(files['[Content_Types].xml'])),
    'Macro workbooks are unsupported.',
  )
  const rel = new Map(),
    sheets = []
  xml(files['xl/_rels/workbook.xml.rels'], (tag, a) => {
    if (tag === 'Relationship' && a.Type.endsWith('/worksheet')) {
      check(
        !a.TargetMode &&
          /^(?:\/xl\/)?worksheets\/[\w.-]+\.xml$/.test(a.Target) &&
          !rel.has(a.Id),
      )
      rel.set(
        a.Id,
        a.Target.startsWith('/') ? a.Target.slice(1) : 'xl/' + a.Target,
      )
    }
  })
  xml(files['xl/workbook.xml'], (tag, a) => {
    if (tag === 'sheet') {
      const path = rel.get(a['r:id'])
      check(
        files[path] &&
          a.name &&
          sheets.length < 100 &&
          !sheets.some((s) => s.name === a.name),
        'Unsupported sheet or workbook layout.',
      )
      sheets.push({ name: a.name, path })
    }
  })
  check(sheets.length)
  return { sheets, files }
}
function address(i) {
  return (
    (i >= 26 ? address(Math.floor(i / 26) - 1) : '') +
    String.fromCharCode(65 + (i % 26))
  )
}
export function read(bytes, { sheet, book = workbook(bytes) } = {}) {
  check(book.sheets[sheet], 'Select a sheet.')
  const strings = []
  let inText = false,
    s = ''
  if (book.files['xl/sharedStrings.xml'])
    xml(
      book.files['xl/sharedStrings.xml'],
      (tag) => {
        check(tag !== 'rPh', 'Phonetic text is unsupported.')
        if (tag === 'si') s = ''
        if (tag === 't') inText = true
      },
      (tag) => {
        if (tag === 't') inText = false
        if (tag === 'si') {
          check(strings.length < 200000)
          strings.push(s)
        }
      },
      (part) => {
        if (inText) s += part
      },
    )
  const rows = []
  let row,
    col,
    type,
    value,
    capture = false,
    last = 0,
    active = false
  xml(
    book.files[book.sheets[sheet].path],
    (tag, a) => {
      check(
        !['f', 'formula', 'mergeCell', 'rPh'].includes(tag),
        'Formulas, merged cells and phonetic text are unsupported. Save plain values first.',
      )
      if (tag === 'row') {
        check(
          !row && Number(a.r) === ++last && last <= 20001,
          'Use consecutive rows starting at row 1.',
        )
        row = []
      }
      if (tag === 'c') {
        const match = /^([A-Z]{1,2})(\d+)$/.exec(a.r)
        check(row && !active && match && Number(match[2]) === last)
        col =
          [...match[1]].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0) - 1
        check(
          col >= row.length && col < 100,
          'Invalid or repeated cell address.',
        )
        while (row.length < col) row.push(null)
        type = a.t || 'n'
        value = null
        active = true
      }
      if (active && (tag === 'v' || tag === 't')) {
        capture = true
        value ??= ''
      }
    },
    (tag) => {
      if (tag === 'v' || tag === 't') capture = false
      if (tag === 'c') {
        let v = value
        if (v !== null) {
          if (type === 's') {
            check(/^\d+$/.test(v) && strings[+v] !== undefined)
            v = strings[+v]
          } else if (type === 'b') {
            check(/^[01]$/.test(v))
            v = v === '1'
          } else if (type === 'n') {
            check(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?$/.test(v))
            v = { kind: 'numeric', raw: v }
          } else
            check(
              ['inlineStr', 'str', 'd'].includes(type),
              'Unsupported Excel cell type or error.',
            )
        }
        check(
          typeof v !== 'string' || !/_x[\da-f]{4}_/i.test(v),
          'Encoded Excel control sequences are unsupported.',
        )
        row.push(v)
        active = false
      }
      if (tag === 'row') {
        if (rows.length) {
          check(
            row.length <= rows[0].length &&
              rows.length * rows[0].length <= 200000,
          )
          while (row.length < rows[0].length) row.push(null)
        }
        rows.push(row)
        row = null
      }
    },
    (part) => {
      if (capture) value += part
    },
  )
  return validate({ columns: rows.shift() || [], rows })
}
function escape(s) {
  check(
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|_x[\da-f]{4}_/i.test(
      s,
    ),
    'Unsupported Excel control character or escape.',
  )
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\r', '&#13;')
}
export function write({ columns, rows }) {
  const sheet = [columns, ...rows]
    .map(
      (row, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        row
          .map((v, j) => {
            const start = '<c r="' + address(j) + (i + 1) + '"'
            if (v == null) return start + '/>'
            if (typeof v === 'boolean')
              return start + ' t="b"><v>' + Number(v) + '</v></c>'
            return (
              start +
              ' t="inlineStr"><is><t xml:space="preserve">' +
              escape(display(v)) +
              '</t></is></c>'
            )
          })
          .join('') +
        '</row>',
    )
    .join('')
  const relation = (type, target) =>
    encode(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
        office +
        '/' +
        type +
        '" Target="' +
        target +
        '"/></Relationships>',
    )
  return zipSync(
    {
      '[Content_Types].xml': encode(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ),
      '_rels/.rels': relation('officeDocument', 'xl/workbook.xml'),
      'xl/workbook.xml': encode(
        '<workbook xmlns="' +
          main +
          '" xmlns:r="' +
          office +
          '"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
      'xl/_rels/workbook.xml.rels': relation(
        'worksheet',
        'worksheets/sheet1.xml',
      ),
      'xl/worksheets/sheet1.xml': encode(
        '<worksheet xmlns="' +
          main +
          '"><sheetData>' +
          sheet +
          '</sheetData></worksheet>',
      ),
    },
    { mtime: new Date(2000, 0, 1) },
  )
}
