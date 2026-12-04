import { serializeKeyValueTable as serializeSharedKeyValueTable } from '../../lib/tables/tables.js';

export function serializeKeyValueTable(name, values) {
	return serializeSharedKeyValueTable(name, values);
}

export function serializeStepParameters(values) {
	return serializeKeyValueTable('parameters', values);
}

export function serializeStepStatistics(values) {
	return serializeKeyValueTable('statistics', values);
}
