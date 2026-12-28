import { isMissing } from './model.js';
import { validateOperation } from './validation.js';
export function applyOperation(data, op) {
    const result = stageOperation(data, op);
    // Standalone callers historically receive independently editable rows.
    if (['removeDuplicates', 'renameColumn', 'dropMissing'].includes(op.type)) {
        result.rows = result.rows.map((row) => row.slice());
    }
    return result;
}
// Recipes treat snapshots as immutable and can share unchanged rows.
export function stageOperation(data, op) {
    validateOperation(op);
    const cols = [...data.columns];
    const rows = data.rows;
    const all = (op.type === 'trimWhitespace' || op.type === 'dropMissing') &&
        op.column === '*';
    const idx = 'column' in op ? cols.indexOf(op.column) : -1;
    if (idx < 0 && !all && op.type !== 'removeDuplicates')
        throw new Error('That column no longer exists.');
    // Bound expansion before allocating repeated replacements from untrusted recipes.
    let remaining = 64 * 1024 * 1024;
    function reserve(size) {
        remaining -= size;
        if (remaining < 0)
            throw new Error('Replacement output exceeds 64 million characters.');
    }
    function replace(value, find, replacement) {
        let length = value.length;
        for (let pos = value.indexOf(find); pos !== -1; pos = value.indexOf(find, pos + find.length)) {
            length += replacement.length - find.length;
            if (length > remaining && replacement.length >= find.length)
                throw new Error('Replacement output too large.');
        }
        reserve(length);
        return value.replaceAll(find, () => replacement);
    }
    switch (op.type) {
        case 'removeDuplicates': {
            const found = new Set();
            return {
                columns: cols,
                rows: rows.filter((r) => {
                    const k = JSON.stringify(r);
                    if (found.has(k))
                        return false;
                    found.add(k);
                    return true;
                }),
            };
        }
        case 'trimWhitespace':
            return {
                columns: cols,
                rows: rows.map((r) => r.map((v, i) => (op.column === '*' || i === idx ? v.trim() : v))),
            };
        case 'standardizeCase':
            return {
                columns: cols,
                rows: rows.map((r) => r.map((v, i) => i !== idx || isMissing(v)
                    ? v
                    : op.mode === 'upper'
                        ? v.toUpperCase()
                        : op.mode === 'lower'
                            ? v.toLowerCase()
                            : v
                                .toLowerCase()
                                .replace(/\b\p{L}/gu, (c) => c.toUpperCase()))),
            };
        case 'dropMissing':
            return {
                columns: cols,
                rows: rows.filter((r) => op.column === '*'
                    ? r.every((v) => !isMissing(v))
                    : !isMissing(r[idx])),
            };
        case 'dropColumn':
            if (cols.length <= 1)
                throw new Error('At least one column must remain.');
            return {
                columns: cols.filter((_, i) => i !== idx),
                rows: rows.map((r) => r.filter((_, i) => i !== idx)),
            };
        case 'renameColumn': {
            const n = op.value.trim();
            if (!n)
                throw new Error('Enter a column name.');
            if (cols.some((c, i) => i !== idx && c === n))
                throw new Error('That column name already exists.');
            cols[idx] = n;
            return { columns: cols, rows };
        }
        case 'findReplace':
            if (!op.find)
                throw new Error('Enter text to find.');
            return {
                columns: cols,
                rows: rows.map((r) => r.map((v, i) => (i === idx ? replace(v, op.find, op.replace) : v))),
            };
        case 'fillMissing': {
            let fill = op.value ?? '';
            if (op.strategy !== 'custom') {
                const numbers = rows
                    .map((r) => r[idx])
                    .filter((v) => !isMissing(v) && /^[-+]?\d+(?:\.\d+)?$/.test(v.trim()))
                    .map(Number);
                if (op.strategy === 'median')
                    numbers.sort((a, b) => a - b);
                if (!numbers.length)
                    throw new Error('No numeric values available to calculate a replacement.');
                const answer = op.strategy === 'mean'
                    ? numbers.reduce((a, b) => a + b, 0) / numbers.length
                    : numbers.length % 2
                        ? numbers[Math.floor(numbers.length / 2)]
                        : (numbers[numbers.length / 2 - 1] +
                            numbers[numbers.length / 2]) /
                            2;
                if (!Number.isFinite(answer))
                    throw new Error('Numeric replacement is out of range.');
                fill = Number(answer.toFixed(6)).toString();
            }
            for (const row of rows)
                reserve(isMissing(row[idx]) ? fill.length : row[idx].length);
            return {
                columns: cols,
                rows: rows.map((r) => r.map((v, i) => (i === idx && isMissing(v) ? fill : v))),
            };
        }
    }
}
export const operationName = (op) => {
    switch (op.type) {
        case 'removeDuplicates':
            return 'Remove duplicate rows';
        case 'trimWhitespace':
            return `Trim whitespace · ${op.column === '*' ? 'all columns' : op.column}`;
        case 'standardizeCase':
            return `${op.mode}case · ${op.column}`;
        case 'fillMissing':
            return `Fill missing · ${op.column} (${op.strategy})`;
        case 'dropMissing':
            return `Drop missing rows · ${op.column === '*' ? 'all columns' : op.column}`;
        case 'dropColumn':
            return `Delete column · ${op.column}`;
        case 'renameColumn':
            return `Rename ${op.column} → ${op.value}`;
        case 'findReplace':
            return `Replace text · ${op.column}`;
    }
};
