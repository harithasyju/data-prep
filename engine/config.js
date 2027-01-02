// Portable documents share the interchange tokenizer's duplicate-key and Unicode checks.
// Keep configuration parsing off the ordinary CSV load path.
export async function parseConfig(text) {
  const { parse } = await import('../formats/json.js')
  function convert(value) {
    if (value instanceof Map)
      return Object.fromEntries([...value].map(([k, v]) => [k, convert(v)]))
    if (Array.isArray(value)) return value.map(convert)
    if (value?.kind === 'numeric') return Number(value.raw)
    return value
  }
  try {
    return convert(parse(text.replace(/^\uFEFF/, '')))
  } catch (error) {
    if (error.message === 'Duplicate JSON property.') throw error
    throw new SyntaxError('Invalid JSON or excessive nesting or size.')
  }
}
