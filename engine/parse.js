export function parseCSV(input, separator) {
    if (typeof input !== 'string' || input.includes('\0'))
        throw new Error('Expected CSV text without null bytes.');
    if (separator !== undefined &&
        (typeof separator !== 'string' ||
            separator.length !== 1 ||
            /["\r\n\0]/.test(separator)))
        throw new Error('Invalid separator.');
    const text = input.replace(/^\uFEFF/, '');
    if (!text.trim())
        throw new Error('The file is empty.');
    const delimiter = separator ?? detectDelimiter(text);
    const records = [];
    let row = [], cell = '', quoted = false, afterQuote = false, explicitField = false;
    function finishCell() {
        if (row.length >= 150)
            throw new Error('This file has too many columns (maximum 150).');
        row.push(cell);
        cell = '';
        afterQuote = false;
    }
    function finishRow() {
        finishCell();
        const width = records[0]?.length;
        if (width !== undefined && row.length > width)
            throw new Error('Row ' + (records.length + 1) + ' has more cells than the header.');
        // Preserve intentional quoted empty records. Continue ignoring blank lines
        // and delimiter-only filler within the header width.
        if (!records.length || explicitField || row.some(Boolean)) {
            if (records.length > 100000)
                throw new Error('Maximum 100,000 rows per file.');
            if (width !== undefined) {
                while (row.length < width)
                    row.push('');
            }
            records.push(row);
        }
        row = [];
        explicitField = false;
    }
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"') {
                if (text[i + 1] === '"') {
                    cell += '"';
                    i++;
                }
                else {
                    quoted = false;
                    afterQuote = true;
                }
            }
            else
                cell += c;
        }
        else if (afterQuote) {
            if (c === delimiter) {
                finishCell();
            }
            else if (c === '\n' || c === '\r') {
                finishRow();
                if (c === '\r' && text[i + 1] === '\n')
                    i++;
            }
            else if (c !== ' ' && c !== '\t')
                throw new Error(`Invalid character after a closing quote near character ${i + 1}.`);
        }
        else if (c === '"' && cell === '') {
            quoted = true;
            explicitField = true;
        }
        else if (c === '"')
            throw new Error(`Unexpected quote near character ${i + 1}.`);
        else if (c === delimiter) {
            finishCell();
        }
        else if (c === '\n' || c === '\r') {
            finishRow();
            if (c === '\r' && text[i + 1] === '\n')
                i++;
        }
        else
            cell += c;
    }
    if (quoted)
        throw new Error('Unclosed quoted field. Check your CSV formatting.');
    if (cell !== '' || row.length > 0 || afterQuote) {
        finishRow();
    }
    if (records.length === 0)
        throw new Error('No columns found.');
    const original = records.shift();
    const seen = new Set();
    const suffix = new Map();
    const columns = original.map((col, i) => {
        const base = col.trim() || 'Column ' + (i + 1);
        let name = base, n = suffix.get(base) ?? 1;
        while (seen.has(name))
            name = base + ' (' + ++n + ')';
        suffix.set(base, n);
        seen.add(name);
        return name;
    });
    return { columns, rows: records };
}
// Prefer separators with consistent field counts across complete logical records.
function detectDelimiter(text) {
    const candidates = [',', '\t', ';', '|'];
    const counts = [];
    let quoted = false, row = [0, 0, 0, 0];
    for (let i = 0; i < text.length && counts.length < 4; i++) {
        const c = text[i];
        if (c === '"')
            quoted = !quoted;
        if (quoted)
            continue;
        if (c === '\r' || c === '\n') {
            counts.push(row);
            row = [0, 0, 0, 0];
            if (c === '\r' && text[i + 1] === '\n')
                i++;
        }
        else {
            const index = candidates.indexOf(c);
            if (index >= 0)
                row[index]++;
        }
    }
    if (row.some(Boolean))
        counts.push(row);
    let best = ',', max = -1;
    candidates.forEach((c, i) => {
        const width = counts[0]?.[i] ?? 0;
        const score = width
            ? counts.filter((r) => r[i] === width).length * 1000 +
                Math.min(width, 999)
            : 0;
        if (score > max) {
            best = c;
            max = score;
        }
    });
    return best;
}
