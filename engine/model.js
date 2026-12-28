export const isMissing = (v) => v.trim() === '' || /^(na|n\/a|null|undefined)$/i.test(v.trim());
