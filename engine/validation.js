export function validateOperation(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
        throw new Error('Invalid operation.');
    const op = input;
    function string(key) {
        if (!Object.hasOwn(op, key) ||
            typeof op[key] !== 'string' ||
            op[key].includes('\0'))
            throw new Error('Invalid ' + key + '.');
        return op[key];
    }
    const type = string('type');
    if (type === 'removeDuplicates')
        return;
    string('column');
    switch (type) {
        case 'dropMissing':
        case 'trimWhitespace':
        case 'dropColumn':
            return;
        case 'renameColumn':
            string('value');
            return;
        case 'findReplace':
            string('find');
            string('replace');
            return;
        case 'standardizeCase':
            if (!['upper', 'lower', 'title'].includes(string('mode')))
                throw new Error('Invalid case mode.');
            return;
        case 'fillMissing':
            if (!['custom', 'mean', 'median'].includes(string('strategy')))
                throw new Error('Invalid fill strategy.');
            if ('value' in op)
                string('value');
            return;
        default:
            throw new Error('Unknown operation in recipe.');
    }
}
