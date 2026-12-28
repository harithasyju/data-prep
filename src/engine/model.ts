export type Dataset = { columns: string[]; rows: string[][] }
export type DataProfile = {
  rowCount: number
  columnCount: number
  duplicateRows: number
  missingCells: number
  missingPercent: number
  columns: ColumnProfile[]
}
export type ColumnProfile = {
  name: string
  missing: number
  unique: number
  type: 'number' | 'date' | 'text'
  examples: string[]
  completeness: number
}
export const isMissing = (v: string) =>
  v.trim() === '' || /^(na|n\/a|null|undefined)$/i.test(v.trim())
export type Operation =
  | { type: 'removeDuplicates' }
  | { type: 'trimWhitespace'; column: string | '*' }
  | {
      type: 'standardizeCase'
      column: string
      mode: 'lower' | 'upper' | 'title'
    }
  | {
      type: 'fillMissing'
      column: string
      strategy: 'custom' | 'mean' | 'median'
      value?: string
    }
  | { type: 'dropMissing'; column: string | '*' }
  | { type: 'dropColumn'; column: string }
  | { type: 'renameColumn'; column: string; value: string }
  | { type: 'findReplace'; column: string; find: string; replace: string }
