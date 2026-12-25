// Privacy-first, intentionally limited analytics: no file data, filenames, IDs or dimensions.
export const EVENTS = Object.freeze([
  'csv_opened', 'sample_opened', 'clean_remove_duplicates', 'clean_trim_whitespace',
  'clean_drop_missing', 'clean_standardize_case', 'clean_fill_missing',
  'clean_drop_column', 'clean_rename_column', 'clean_find_replace', 'csv_exported'
]);
const ALLOWED = new Set(EVENTS);
let sentInThisPage = 0;
export function trackProductEvent(event) {
  if (!ALLOWED.has(event) || sentInThisPage >= 200) return false;
  sentInThisPage += 1;
  try {
    // Payload is strictly an event name; never transmit CSV contents or row/column data.
    const body = JSON.stringify({ event });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon('/api/events', blob)) return true;
    }
    void fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body, keepalive: true, credentials: 'omit' }).catch(() => {});
    return true;
  } catch { return false; }
}
export function eventForOperation(type) {
  const mapping = Object.freeze({
    removeDuplicates: 'clean_remove_duplicates', trimWhitespace: 'clean_trim_whitespace',
    dropMissing: 'clean_drop_missing', standardizeCase: 'clean_standardize_case',
    fillMissing: 'clean_fill_missing', dropColumn: 'clean_drop_column',
    renameColumn: 'clean_rename_column', findReplace: 'clean_find_replace'
  });
  return mapping[type] || null;
}
