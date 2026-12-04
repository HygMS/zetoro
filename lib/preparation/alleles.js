export const MISS_MARKER = 0xfffffffe;
export const FAIL_MARKER = 0xffffffff;

export const TYPING_FIELDS = new Set(['sequenceID', 'patientID', 'sampleDate']);

export function typingAlleleFields(headers) {
	return [...headers].filter((field) => !TYPING_FIELDS.has(field));
}

export function encodeAllele(value, rowIndex, field) {
	const text = String(value ?? '').trim();
	if (!text) throw new Error(`Typing row ${rowIndex + 2} has an empty allele cell in “${field}”. Enter a nonnegative integer, MISS, or FAIL.`);
	if (text === 'MISS') return MISS_MARKER;
	if (text === 'FAIL') return FAIL_MARKER;
	if (!/^\d+$/.test(text)) throw new Error(`Typing row ${rowIndex + 2} has invalid allele value “${text}” in “${field}”. Expected a nonnegative integer, MISS, or FAIL.`);
	const allele = Number(text);
	if (!Number.isSafeInteger(allele) || allele > 0xfffffffc) throw new Error(`Typing row ${rowIndex + 2} has allele value outside the supported range in “${field}”.`);
	return allele + 1;
}
