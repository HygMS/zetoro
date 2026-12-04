const HEALTH_TYPES = ['MISS', 'FAIL', 'ANY'];
export const TYPING_HEALTH_THRESHOLDS = [50, 90, 95, 97, 99];
const IDENTIFIER_FIELDS = new Set(['sequenceID', 'patientID', 'sampleDate']);

function isDecoded(value) {
	const text = String(value ?? '').trim();
	return /^\d+$/.test(text);
}

function countDrops(entities, fields, getValue = (entity, field) => entity[field]) {
	const counts = Object.fromEntries(HEALTH_TYPES.map((type) => [type, TYPING_HEALTH_THRESHOLDS.map(() => 0)]));
	for (const entity of entities) {
		const nonCalls = { MISS: 0, FAIL: 0, ANY: 0 };
		for (const field of fields) {
			const value = String(getValue(entity, field) ?? '').trim();
			if (!isDecoded(value)) {
				nonCalls.ANY += 1;
				if (value === 'MISS' || value === 'FAIL') nonCalls[value] += 1;
			}
		}
		for (const type of HEALTH_TYPES) {
			for (let index = 0; index < TYPING_HEALTH_THRESHOLDS.length; index += 1) {
				const minimumDecoded = Math.max(1, Math.ceil(fields.length * TYPING_HEALTH_THRESHOLDS[index] / 100));
				if (fields.length - nonCalls[type] < minimumDecoded) counts[type][index] += 1;
			}
		}
	}
	return counts;
}

export function summarizeTypingHealth(rowEntities, columnEntities = rowEntities) {
	const rowFields = Object.keys(rowEntities[0] ?? {}).filter((field) => !IDENTIFIER_FIELDS.has(field));
	const columnFields = Object.keys(columnEntities[0] ?? {}).filter((field) => !IDENTIFIER_FIELDS.has(field));
	return {
		thresholds: TYPING_HEALTH_THRESHOLDS,
		rows: countDrops(rowEntities, rowFields),
		columns: countDrops(columnFields, columnEntities.map((_, index) => index), (field, rowIndex) => columnEntities[rowIndex][field]),
	};
}

export function serializeTypingHealthTables(health) {
	const serialize = (name, counts) => [
		[name, ...health.thresholds.map((threshold) => `${threshold}%`)].join('\t'),
		...HEALTH_TYPES.map((type) => [type, ...counts[type]].join('\t')),
	].join('\n');
	return {
		'typing.row.stats': serialize('typing.row.stats', health.rows),
		'typing.col.stats': serialize('typing.col.stats', health.columns),
	};
}
