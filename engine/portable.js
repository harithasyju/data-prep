import { stageOperation } from './operations.js';
import { ruleNames } from './forensics.js';
import { validateOperation } from './validation.js';
function object(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Expected a JSON object.');
}
function fields(value, keys) {
    if (Object.keys(value).some((k) => !keys.includes(k)))
        throw new Error('Unexpected field in JSON document.');
}
function header(value) {
    return typeof value === 'string' && !!value.trim() && !value.includes('\0');
}
export function contract(rules) {
    return readContract({ kind: 'dataprep-contract', version: 1, rules });
}
export function readContract(doc) {
    object(doc);
    fields(doc, ['kind', 'version', 'rules']);
    if (doc.kind !== 'dataprep-contract' ||
        doc.version !== 1 ||
        !Array.isArray(doc.rules) ||
        doc.rules.length > 1500)
        throw new Error('Expected a DataPrep contract v1 with up to 1,500 rules.');
    const rules = doc.rules.map((rule, i) => {
        object(rule);
        const { column, kind, values, min, max } = rule;
        if (!header(column) ||
            typeof kind !== 'string' ||
            !Object.hasOwn(ruleNames, kind))
            throw new Error('Invalid column or rule at position ' + (i + 1));
        fields(rule, [
            'column',
            'kind',
            ...(kind === 'allowed'
                ? ['values']
                : kind === 'range'
                    ? ['min', 'max']
                    : []),
        ]);
        if (kind === 'allowed') {
            if (!Array.isArray(values) ||
                !values.length ||
                !values.every((v) => typeof v === 'string' && !v.includes('\0')))
                throw new Error('Allowed values must be a nonempty JSON array of strings.');
            return { column, kind, values: [...new Set(values)] };
        }
        if (kind === 'range') {
            if ((min === undefined && max === undefined) ||
                [min, max].some((v) => v !== undefined && (typeof v !== 'number' || !Number.isFinite(v))) ||
                (typeof min === 'number' && typeof max === 'number' && min > max))
                throw new Error('Provide finite bounds with minimum ≤ maximum.');
            return {
                column,
                kind,
                ...(typeof min === 'number' ? { min } : {}),
                ...(typeof max === 'number' ? { max } : {}),
            };
        }
        return { column, kind: kind };
    });
    return { kind: 'dataprep-contract', version: 1, rules };
}
export function pipeline(columns, operations) {
    return readPipeline({
        kind: 'dataprep-pipeline',
        version: 1,
        columns,
        operations,
    });
}
const stepKeys = {
    removeDuplicates: [],
    trimWhitespace: ['column'],
    dropColumn: ['column'],
    dropMissing: ['column'],
    standardizeCase: ['column', 'mode'],
    fillMissing: ['column', 'strategy', 'value'],
    findReplace: ['column', 'find', 'replace'],
    renameColumn: ['column', 'value'],
};
export function readPipeline(doc) {
    object(doc);
    fields(doc, ['kind', 'version', 'columns', 'operations']);
    const { columns, operations } = doc;
    if (doc.kind !== 'dataprep-pipeline' ||
        doc.version !== 1 ||
        !Array.isArray(columns) ||
        !columns.length ||
        columns.length > 150 ||
        !columns.every(header) ||
        new Set(columns).size !== columns.length)
        throw new Error('Expected a DataPrep pipeline v1 with unique input headers.');
    if (!Array.isArray(operations) ||
        !operations.length ||
        operations.length > 100)
        throw new Error('A pipeline needs 1–100 steps.');
    const steps = operations.map((op, i) => {
        try {
            validateOperation(op);
            fields(op, ['type', ...stepKeys[op.type]]);
            if ('column' in op && !header(op.column))
                throw new Error();
            if (op.type === 'findReplace' && !op.find)
                throw new Error();
            if (op.type === 'renameColumn' && !header(op.value))
                throw new Error();
            return op;
        }
        catch {
            throw new Error('Invalid pipeline step ' + (i + 1));
        }
    });
    return {
        kind: 'dataprep-pipeline',
        version: 1,
        columns: [...columns],
        operations: steps,
    };
}
export function compareSchema(expected, actual) {
    const missing = expected.filter((c) => !actual.includes(c));
    const unexpected = actual.filter((c) => !expected.includes(c));
    const reordered = !missing.length &&
        !unexpected.length &&
        expected.some((c, i) => actual[i] !== c);
    return {
        missing,
        unexpected,
        reordered,
        compatible: !missing.length && !unexpected.length,
        possibleRename: !!(missing.length && unexpected.length),
    };
}
// Validate evolving headers before allocating rows for any transformation.
// Reuse the engine for structural edits. Numeric fills need real data at preview.
function checkSteps(columns, steps) {
    let schema = [...columns];
    const retired = new Map();
    for (const [index, step] of steps.entries()) {
        if (!('column' in step))
            continue;
        const { column } = step;
        if (column === '*' &&
            (step.type === 'trimWhitespace' || step.type === 'dropMissing'))
            continue;
        const prefix = 'Pipeline step ' + (index + 1) + ': ';
        if (!schema.includes(column)) {
            throw new Error(prefix +
                JSON.stringify(column) +
                ' ' +
                (retired.get(column) ?? 'is missing.'));
        }
        if (step.type === 'renameColumn' || step.type === 'dropColumn') {
            try {
                schema = stageOperation({ columns: schema, rows: [] }, step).columns;
            }
            catch (error) {
                throw new Error(prefix +
                    (error instanceof Error ? error.message : 'Invalid header change.'));
            }
            retired.set(column, step.type === 'renameColumn'
                ? 'was renamed to ' +
                    JSON.stringify(step.value.trim()) +
                    ' at step ' +
                    (index + 1) +
                    '.'
                : 'was removed at step ' + (index + 1) + '.');
        }
    }
}
export function pipelineRecipe(doc, columns) {
    const plan = readPipeline(doc);
    const diff = compareSchema(plan.columns, columns);
    if (!diff.compatible)
        throw new Error([
            'Schema mismatch.',
            diff.missing.length ? 'Missing: ' + JSON.stringify(diff.missing) : '',
            diff.unexpected.length
                ? 'Unexpected: ' + JSON.stringify(diff.unexpected)
                : '',
            diff.possibleRename
                ? 'Possible rename. Verify headers before retrying.'
                : '',
        ]
            .filter(Boolean)
            .join(' '));
    checkSteps(columns, plan.operations);
    return {
        recipe: { version: 1, operations: plan.operations },
        message: diff.reordered
            ? 'Same headers in a different order. Steps match by name.'
            : 'All input headers match.',
    };
}
