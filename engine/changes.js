export function describeChange(before, after, op) {
    const examples = [];
    let affected = 0;
    const name = 'column' in op ? op.column : '';
    const index = before.columns.indexOf(name);
    const removedRows = op.type === 'removeDuplicates' || op.type === 'dropMissing';
    let next = 0;
    if (op.type === 'renameColumn') {
        examples.push({
            record: null,
            column: 'Header',
            before: name,
            after: after.columns[index],
        });
        if (name !== after.columns[index])
            affected = before.rows.length;
    }
    else
        before.rows.forEach((row, i) => {
            // Filter operations retain the original row objects in their original order.
            if (removedRows) {
                if (row === after.rows[next]) {
                    next++;
                    return;
                }
                affected++;
                if (examples.length < 5)
                    examples.push({
                        record: i + 1,
                        column: 'Entire row',
                        before: JSON.stringify(row),
                        after: null,
                    });
            }
            else if (op.type === 'dropColumn') {
                affected++;
                if (examples.length < 5)
                    examples.push({
                        record: i + 1,
                        column: name,
                        before: row[index],
                        after: null,
                    });
            }
            else {
                let changed = false;
                row.forEach((v, j) => {
                    const result = after.rows[i][j];
                    if (v === result)
                        return;
                    changed = true;
                    if (examples.length < 5)
                        examples.push({
                            record: i + 1,
                            column: before.columns[j],
                            before: v,
                            after: result,
                        });
                });
                if (changed)
                    affected++;
            }
        });
    const risk = removedRows
        ? 'Entire records will be discarded.'
        : op.type === 'dropColumn'
            ? 'All values in this column will be discarded.'
            : op.type === 'renameColumn'
                ? 'References to the old header may stop working.'
                : op.type === 'fillMissing'
                    ? 'Replacement values are estimates or user input. Original missing markers will be overwritten.'
                    : 'Original text may be lost and distinct values may become identical.';
    return {
        op,
        affected,
        examples,
        risk,
        from: before.rows.length,
        to: after.rows.length,
    };
}
