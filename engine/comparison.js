import { isMissing } from './model.js';
import { validateRules } from './forensics.js';
import { fingerprint } from './evidence.js';
import { contract } from './portable.js';
import { serializeCSV } from './serialize.js';
export function alignColumns(previous, current, renames = []) {
    const old = new Set(previous), fresh = new Set(current);
    const removed = previous.filter((c) => !fresh.has(c)), added = current.filter((c) => !old.has(c));
    const map = new Map(), targets = new Set();
    for (const [from, to] of renames) {
        if (!removed.includes(from) ||
            !added.includes(to) ||
            map.has(from) ||
            targets.has(to))
            throw new Error('Each rename must link one removed header to one new header, once.');
        map.set(from, to);
        targets.add(to);
    }
    const pairs = [];
    previous.forEach((name, left) => {
        const dest = map.get(name) ?? name, right = current.indexOf(dest);
        if (right >= 0)
            pairs.push({ previous: name, current: dest, left, right });
    });
    const ordered = [...pairs].sort((a, b) => a.right - b.right);
    return {
        pairs,
        added: added.filter((c) => !targets.has(c)),
        removed: removed.filter((c) => !map.has(c)),
        reordered: pairs.filter((p, i) => ordered[i] !== p).map((p) => p.current),
    };
}
function indexRows(data, columns) {
    const byKey = new Map();
    const keys = data.rows.map((row, i) => {
        const values = columns.map((c) => row[c]);
        if (values.some(isMissing))
            return null;
        const key = JSON.stringify(values);
        byKey.set(key, byKey.has(key) ? -1 : i);
        return key;
    });
    return { keys, byKey };
}
export function measureQuality(data, rules) {
    let missing = 0;
    const distinct = new Set();
    const gaps = data.columns.map(() => 0);
    for (const row of data.rows) {
        distinct.add(JSON.stringify(row));
        row.forEach((v, i) => {
            if (isMissing(v)) {
                missing++;
                gaps[i]++;
            }
        });
    }
    const rows = data.rows.length;
    const checks = validateRules(data, rules).map(({ column, title, checked, count, active }) => ({
        column,
        title,
        checked,
        failed: count,
        active,
    }));
    return {
        rows,
        cells: rows * data.columns.length,
        missing,
        gaps,
        duplicates: rows - distinct.size,
        checks,
        failedRules: checks.filter((c) => c.failed).length,
        activeRules: checks.filter((c) => c.active).length,
    };
}
export function matchRecords(a, b, keys, renames = []) {
    const schema = alignColumns(a.columns, b.columns, renames);
    const selected = keys.map((key) => schema.pairs.find((p) => p.previous === key));
    if (!keys.length ||
        new Set(keys).size !== keys.length ||
        selected.includes(undefined))
        throw new Error('Select one or more distinct matched headers as keys.');
    const left = indexRows(a, selected.map((p) => p.left)), right = indexRows(b, selected.map((p) => p.right));
    const entries = [];
    const counts = {
        added: 0,
        removed: 0,
        modified: 0,
        unchanged: 0,
        missing: 0,
        duplicate: 0,
        ambiguous: 0,
        moved: 0,
        fields: 0,
    };
    const issues = () => ({
        missing: 0,
        duplicate: 0,
        ambiguous: 0,
        duplicateGroups: 0,
    });
    const problems = [issues(), issues()];
    const edits = schema.pairs.map(() => 0);
    const matched = new Int32Array(b.rows.length);
    let rank = 0;
    for (const [side, source, other] of [
        [0, left, right],
        [1, right, left],
    ]) {
        for (const pos of source.byKey.values())
            if (pos === -1)
                problems[side].duplicateGroups++;
        source.keys.forEach((key, i) => {
            const peer = key === null ? undefined : other.byKey.get(key);
            let status;
            let fields = 0;
            if (key === null)
                status = 'missing';
            else if (source.byKey.get(key) === -1)
                status = 'duplicate';
            else if (peer === -1)
                status = 'ambiguous';
            else if (peer === undefined)
                status = side ? 'added' : 'removed';
            else {
                if (side)
                    return;
                matched[peer] = ++rank;
                schema.pairs.forEach(({ left, right }, j) => {
                    if (a.rows[i][left] !== b.rows[peer][right]) {
                        edits[j]++;
                        fields++;
                    }
                });
                status = fields ? 'modified' : 'unchanged';
            }
            if (status === 'missing' ||
                status === 'duplicate' ||
                status === 'ambiguous')
                problems[side][status]++;
            counts[status]++;
            counts.fields += fields;
            entries.push({
                status,
                left: side ? -1 : i,
                right: side
                    ? i
                    : status === 'modified' || status === 'unchanged'
                        ? peer
                        : -1,
                moved: false,
                fields,
            });
        });
    }
    // Rank only uniquely matched records. Insertions/deletions cannot shift these ranks.
    let order = 0;
    for (let j = 0; j < matched.length; j++)
        if (matched[j])
            matched[j] = matched[j] === ++order ? 0 : 1;
    for (const entry of entries)
        if (entry.left >= 0 && entry.right >= 0 && matched[entry.right]) {
            entry.moved = true;
            counts.moved++;
        }
    return { schema, entries, counts, problems, edits };
}
export async function compareData(a, b, keys, renames = [], rules = []) {
    const checked = contract(rules);
    const { entries, ...stats } = matchRecords(a, b, keys, renames);
    async function snapshot(data) {
        const { columns, rows } = data;
        return {
            columns,
            sha256: await fingerprint({ columns, rows }),
            ...measureQuality(data, checked.rules),
        };
    }
    const summary = {
        version: 1,
        settings: {
            keys,
            renames,
            matching: 'exact parsed strings, complete unique keys only',
            missingMarkers: ['blank', 'NA', 'N/A', 'null', 'undefined'],
            markerPolicy: 'trimmed and case insensitive',
            validation: 'exact source header names, independent of mappings',
            order: 'rank within uniquely matched records',
            fields: 'aligned columns only',
            contractSha256: await fingerprint(checked),
        },
        previous: await snapshot(a),
        current: await snapshot(b),
        ...stats,
    };
    return { entries, summary };
}
export function filterEntries(entries, a, b, status, search) {
    const q = search.toLowerCase();
    const contains = (row) => row?.some((v) => v.toLowerCase().includes(q));
    return entries.filter((e) => {
        if (status === 'moved'
            ? !e.moved
            : status === 'unresolved'
                ? !['missing', 'duplicate', 'ambiguous'].includes(e.status)
                : status !== 'all' && e.status !== status)
            return false;
        return !q || contains(a.rows[e.left]) || contains(b.rows[e.right]);
    });
}
export function diffCsv(entries, a, b, schema) {
    const rows = [];
    // Repeated column names can amplify a small input into an oversized export.
    let remaining = 32 * 1024 * 1024;
    function append(row) {
        remaining -= row.reduce((n, v) => n + v.length, 0);
        if (remaining < 0 || rows.length >= 200000)
            throw new Error('CSV exceeds 200,000 records or 32 Mi code units. Narrow the filter first.');
        rows.push(row);
    }
    for (const e of entries) {
        if (e.status === 'unchanged' && !e.moved)
            continue;
        const base = [
            e.status,
            e.left < 0 ? '' : String(e.left + 1),
            e.right < 0 ? '' : String(e.right + 1),
            e.moved ? 'yes' : 'no',
        ];
        if (e.status === 'modified') {
            for (const p of schema.pairs) {
                const old = a.rows[e.left][p.left], now = b.rows[e.right][p.right];
                if (old !== now)
                    append([...base, p.previous, p.current, old, now]);
            }
        }
        else
            append([...base, '', '', '', '']);
    }
    return serializeCSV({
        columns: [
            'Status',
            'Previous record',
            'Current record',
            'Rank changed',
            'Previous field',
            'Current field',
            'Before',
            'After',
        ],
        rows,
    });
}
export function qualityChanges(s) {
    const a = s.previous, b = s.current;
    function metric(label, x, n, y, m) {
        const delta = n && m ? 100 * (y / m - x / n) : null;
        return {
            label,
            previous: n ? x + ' / ' + n : '—',
            current: m ? y + ' / ' + m : '—',
            delta,
        };
    }
    const result = [
        metric('Missing cells', a.missing, a.cells, b.missing, b.cells),
        metric('Exact duplicate rows', a.duplicates, a.rows, b.duplicates, b.rows),
        metric('Rules with failures', a.failedRules, a.activeRules, b.failedRules, b.activeRules),
    ];
    a.checks.forEach((c, i) => {
        const d = b.checks[i];
        const row = metric('#' + (i + 1) + ' ' + c.column + ' · ' + c.title, c.failed, c.checked, d.failed, d.checked);
        if (!c.active)
            row.previous = 'Inactive';
        if (!d.active)
            row.current = 'Inactive';
        result.push(row);
    });
    for (const p of s.schema.pairs)
        if (a.gaps[p.left] || b.gaps[p.right])
            result.push(metric('Missing · ' + p.previous, a.gaps[p.left], a.rows, b.gaps[p.right], b.rows));
    return result;
}
export function changeReport(s) {
    const { settings, counts, schema, previous, current } = s;
    const out = [
        'DataPrep Studio | Comparison v1',
        'Self-generated evidence. Matching is exact and cannot establish identity or accuracy.',
        'Previous rows ' + previous.rows + ' | Current rows ' + current.rows,
        'Previous SHA-256 ' + previous.sha256,
        'Current SHA-256 ' + current.sha256,
        'Settings ' + JSON.stringify(settings),
        'Only aligned columns affect modified status. Rank excludes unmatched records.',
        'Missing, duplicate and ambiguous counts are unresolved individual rows across both files.',
        ...Object.entries(counts).map(([k, v]) => k + ' ' + v),
        'Key issues [previous,current] ' + JSON.stringify(s.problems),
        'Added headers ' + JSON.stringify(schema.added),
        'Removed headers ' + JSON.stringify(schema.removed),
        'Reordered headers ' + JSON.stringify(schema.reordered),
        ...schema.pairs.map((p, i) => 'Changed cells in ' + JSON.stringify(p.current) + ' ' + s.edits[i]),
        'Quality | previous → current (count / eligible total). Rules follow original header names.',
        ...qualityChanges(s).map((r) => JSON.stringify(r.label) + ' | ' + r.previous + ' → ' + r.current),
    ];
    return out.join('\n') + '\n';
}
