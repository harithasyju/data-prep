export const isMissing = (v) => v.trim() === '' || /^(na|n\/a|null|undefined)$/i.test(v.trim());
export function parseCSV(input, separator) {
    const text = input.replace(/^\uFEFF/, '');
    if (!text.trim())
        throw new Error('The file is empty.');
    const delimiter = separator ?? detectDelimiter(text);
    const records = [];
    let row = [], cell = '', quoted = false, afterQuote = false;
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
                row.push(cell);
                cell = '';
                afterQuote = false;
            }
            else if (c === '\n' || c === '\r') {
                row.push(cell);
                records.push(row);
                row = [];
                cell = '';
                afterQuote = false;
                if (c === '\r' && text[i + 1] === '\n')
                    i++;
            }
            else if (c !== ' ' && c !== '\t')
                throw new Error(`Invalid character after a closing quote near character ${i + 1}.`);
        }
        else if (c === '"' && cell === '')
            quoted = true;
        else if (c === '"')
            throw new Error(`Unexpected quote near character ${i + 1}.`);
        else if (c === delimiter) {
            row.push(cell);
            cell = '';
        }
        else if (c === '\n' || c === '\r') {
            row.push(cell);
            records.push(row);
            row = [];
            cell = '';
            if (c === '\r' && text[i + 1] === '\n')
                i++;
        }
        else
            cell += c;
    }
    if (quoted)
        throw new Error('Unclosed quoted field. Check your CSV formatting.');
    if (cell !== '' || row.length > 0 || afterQuote) {
        row.push(cell);
        records.push(row);
    }
    if (records.length === 0)
        throw new Error('No columns found.');
    const original = records.shift();
    if (original.length > 150)
        throw new Error('This file has too many columns (maximum 150).');
    const seen = new Map();
    const columns = original.map((col, i) => {
        let name = col.trim() || `Column ${i + 1}`;
        const num = (seen.get(name) || 0) + 1;
        seen.set(name, num);
        if (num > 1)
            name += ` (${num})`;
        return name;
    });
    const rows = records.filter(r => r.some(x => x !== '')).map((r, i) => {
        if (r.length > columns.length)
            throw new Error(`Row ${i + 2} has more cells than the header.`);
        return [...r, ...Array(columns.length - r.length).fill('')];
    });
    return { columns, rows };
}
function detectDelimiter(text) {
    const first = text.split(/\r?\n/, 4).join('\n');
    const candidates = [',', '\t', ';', '|'];
    let best = ',', max = -1;
    for (const c of candidates) {
        let count = 0, quote = false;
        for (const ch of first) {
            if (ch === '"')
                quote = !quote;
            if (!quote && ch === c)
                count++;
        }
        if (count > max) {
            max = count;
            best = c;
        }
    }
    return best;
}
export function serializeCSV({ columns, rows }) {
    const escape = (value) => /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
    return '\uFEFF' + [columns, ...rows].map(row => row.map(escape).join(',')).join('\r\n') + '\r\n';
}
export function profileData(data) {
    const { columns, rows } = data;
    const seen = new Set(), duplicateRows = rows.reduce((n, row) => {
        const key = JSON.stringify(row);
        if (seen.has(key))
            return n + 1;
        seen.add(key);
        return n;
    }, 0);
    const colProfiles = columns.map((name, index) => {
        const values = rows.map(row => row[index] || '');
        const valid = values.filter(v => !isMissing(v));
        const numerical = valid.length > 0 && valid.every(v => /^[-+]?\d+(?:\.\d+)?$/.test(v.trim()));
        const dates = !numerical && valid.length > 0 && valid.every(v => /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) && !Number.isNaN(Date.parse(v)));
        return { name, missing: values.length - valid.length, unique: new Set(valid).size, type: numerical ? 'number' : dates ? 'date' : 'text', examples: [...new Set(valid)].slice(0, 3), completeness: rows.length ? Math.round(100 * valid.length / rows.length) : 100 };
    });
    const missingCells = colProfiles.reduce((s, c) => s + c.missing, 0);
    return { rowCount: rows.length, columnCount: columns.length, duplicateRows, missingCells, missingPercent: rows.length && columns.length ? (missingCells / (rows.length * columns.length)) * 100 : 0, columns: colProfiles };
}
export function applyOperation(data, op) {
    const cols = [...data.columns];
    const rows = data.rows.map(r => [...r]);
    const idx = 'column' in op && op.column !== '*' ? cols.indexOf(op.column) : -1;
    if (idx === -1 && 'column' in op && op.column !== '*')
        throw new Error('That column no longer exists.');
    switch (op.type) {
        case 'removeDuplicates': {
            const found = new Set();
            return { columns: cols, rows: rows.filter(r => { const k = JSON.stringify(r); if (found.has(k))
                    return false; found.add(k); return true; }) };
        }
        case 'trimWhitespace': return { columns: cols, rows: rows.map(r => r.map((v, i) => (op.column === '*' || i === idx) ? v.trim() : v)) };
        case 'standardizeCase': return { columns: cols, rows: rows.map(r => r.map((v, i) => i !== idx || isMissing(v) ? v : op.mode === 'upper' ? v.toUpperCase() : op.mode === 'lower' ? v.toLowerCase() : v.toLowerCase().replace(/\b\p{L}/gu, c => c.toUpperCase()))) };
        case 'dropMissing': return { columns: cols, rows: rows.filter(r => op.column === '*' ? r.every(v => !isMissing(v)) : !isMissing(r[idx])) };
        case 'dropColumn':
            if (cols.length <= 1)
                throw new Error('At least one column must remain.');
            return { columns: cols.filter((_, i) => i !== idx), rows: rows.map(r => r.filter((_, i) => i !== idx)) };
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
            return { columns: cols, rows: rows.map(r => r.map((v, i) => i === idx ? v.split(op.find).join(op.replace) : v)) };
        case 'fillMissing': {
            let fill = op.value ?? '';
            if (op.strategy !== 'custom') {
                const numbers = rows.map(r => r[idx]).filter(v => !isMissing(v) && /^[-+]?\d+(?:\.\d+)?$/.test(v.trim())).map(Number).sort((a, b) => a - b);
                if (!numbers.length)
                    throw new Error('No numeric values available to calculate a replacement.');
                const answer = op.strategy === 'mean' ? numbers.reduce((a, b) => a + b, 0) / numbers.length : numbers.length % 2 ? numbers[Math.floor(numbers.length / 2)] : (numbers[numbers.length / 2 - 1] + numbers[numbers.length / 2]) / 2;
                fill = Number(answer.toFixed(6)).toString();
            }
            return { columns: cols, rows: rows.map(r => r.map((v, i) => i === idx && isMissing(v) ? fill : v)) };
        }
    }
}
export const operationName = (op) => {
    switch (op.type) {
        case 'removeDuplicates': return 'Remove duplicate rows';
        case 'trimWhitespace': return `Trim whitespace · ${op.column === '*' ? 'all columns' : op.column}`;
        case 'standardizeCase': return `${op.mode}case · ${op.column}`;
        case 'fillMissing': return `Fill missing · ${op.column} (${op.strategy})`;
        case 'dropMissing': return `Drop missing rows · ${op.column === '*' ? 'all columns' : op.column}`;
        case 'dropColumn': return `Delete column · ${op.column}`;
        case 'renameColumn': return `Rename ${op.column} → ${op.value}`;
        case 'findReplace': return `Replace text · ${op.column}`;
    }
};
export const exampleCSV = `customer_id,name,email,city,order_total\n1001,  Maya Das  ,maya@example.com,Kochi,1250\n1002,Arun Kumar,arun@example.com,Bengaluru,890\n1003,PRIYA NAIR,priya@example.com,Kochi,\n1004,  Neha Rao,neha@example.com,Chennai,2100\n1002,Arun Kumar,arun@example.com,Bengaluru,890\n1005,Ravi Menon,,Mumbai,1550\n1006,liya thomas,liya@example.com,kochi,720\n1007,Sara Ali,sara@example.com,Delhi,\n1008,  Dev Shah  ,dev@example.com,Mumbai,450\n1009,Anjali Nair,anjali@example.com,Delhi,1780\n`;
