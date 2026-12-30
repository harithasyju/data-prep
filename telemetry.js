// Privacy-first, intentionally limited analytics: no file data, filenames, IDs or dimensions.
export const EVENTS = Object.freeze([
  'csv_opened', 'sample_opened', 'clean_remove_duplicates', 'clean_trim_whitespace',
  'clean_drop_missing', 'clean_standardize_case', 'clean_fill_missing',
  'clean_drop_column', 'clean_rename_column', 'clean_find_replace', 'csv_exported',
  'repair_previewed', 'repair_cancelled', 'repair_applied', 'quality_report_requested',
  'import_failed', 'worker_failed', 'download_failed'
]);
const ALLOWED = new Set(EVENTS);
// Acknowledgements are diagnostic only. No storage, retry IDs or cross-page queue.
const delivery = { attempted: 0, acknowledged: 0, unconfirmed: 0, capped: 0 }
export const deliveryCounts = () => ({ ...delivery })

export function trackProductEvent(event) {
  if (!ALLOWED.has(event)) return false
  if (delivery.attempted >= 200) {
    delivery.capped++
    return false
  }
  delivery.attempted++
  try {
    // Never retry ambiguous failures. D1 increments are not idempotent.
    void fetch('/api/events', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event }), keepalive: true, credentials: 'omit',
      referrerPolicy: 'no-referrer', redirect: 'error', mode: 'same-origin',
    }).then(response => {
      if (response.status === 204) delivery.acknowledged++
      else delivery.unconfirmed++
    }).catch(() => { delivery.unconfirmed++ })
    return true
  } catch {
    delivery.unconfirmed++
    return false
  }
}
export function eventForOperation(type) {
  const mapping = Object.freeze({
    removeDuplicates: 'clean_remove_duplicates', trimWhitespace: 'clean_trim_whitespace',
    dropMissing: 'clean_drop_missing', standardizeCase: 'clean_standardize_case',
    fillMissing: 'clean_fill_missing', dropColumn: 'clean_drop_column',
    renameColumn: 'clean_rename_column', findReplace: 'clean_find_replace'
  });
  return typeof type === 'string' && Object.hasOwn(mapping, type) ? mapping[type] : null;
}
