import { isMissing, } from './model.js';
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
        const unique = new Set(), examples = [];
        let valid = 0, numerical = true, dates = true;
        for (const row of rows) {
            const v = row[index];
            if (isMissing(v))
                continue;
            valid++;
            if (examples.length < 3 && !unique.has(v))
                examples.push(v);
            unique.add(v);
            numerical &&= /^[-+]?\d+(?:\.\d+)?$/.test(v.trim());
            dates &&=
                /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) && !Number.isNaN(Date.parse(v));
        }
        return {
            name,
            missing: rows.length - valid,
            unique: unique.size,
            type: valid && numerical ? 'number' : valid && dates ? 'date' : 'text',
            examples,
            completeness: rows.length ? Math.round((100 * valid) / rows.length) : 100,
        };
    });
    const missingCells = colProfiles.reduce((s, c) => s + c.missing, 0);
    return {
        rowCount: rows.length,
        columnCount: columns.length,
        duplicateRows,
        missingCells,
        missingPercent: rows.length && columns.length
            ? (missingCells / (rows.length * columns.length)) * 100
            : 0,
        columns: colProfiles,
    };
}
