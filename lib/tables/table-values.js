export function requireTables(tables, expected, label = 'Data') {
	const missing = expected.filter((name) => !Object.hasOwn(tables, name));
	if (missing.length) throw new Error(`${label} is missing required TSV table${missing.length === 1 ? '' : 's'}: ${missing.join(', ')}.`);
	return Object.fromEntries(expected.map((name) => [name, tables[name]]));
}

export function cell(table, row, column) {
	const raw = table?.rows?.[row]?.[column];
	if (raw === '' || raw === undefined || raw === null) return undefined;
	const value = Number(raw);
	return Number.isFinite(value) ? value : undefined;
}

export function* iteratePairEntries(table) {
	for (const [rowKey, row] of Object.entries(table.rows)) {
		for (const [column, raw] of Object.entries(row)) {
			const value = Number(raw);
			if (rowKey !== column && Number.isFinite(value)) yield [rowKey, column, value];
		}
	}
}

export function serializeTable(name, columns, rows) {
	const lines = [[name, ...columns].join('\t')];
	for (const [key, values] of rows) lines.push([key, ...columns.map((column) => values[column] ?? '')].join('\t'));
	return lines.join('\n');
}

export function serializeStatisticsTable(values) {
	return serializeKeyValueTable('statistics', values);
}

export function serializeKeyValueTable(name, values) {
	const rows = Object.entries(values).map(([key, value]) => [key, {
		value: (Array.isArray(value) ? value.join(',') : String(value ?? '')).replace(/[\t\r\n]/g, ' '),
	}]);
	return serializeTable(name, ['value'], rows);
}

export function histogramFromCounts(counts, maxDistance = 0) {
	let lastDistance = Math.max(0, Number(maxDistance) || 0);
	for (const distance of counts.keys()) lastDistance = Math.max(lastDistance, Number(distance) || 0);
	return Array.from({ length: lastDistance + 1 }, (_, x) => ({ x, total: Number(counts.get(x)) || 0 }));
}

export function histogramFromValues(values, maxDistance = 0) {
	const counts = new Map();
	for (const raw of values) {
		const distance = Number(raw);
		if (Number.isFinite(distance)) counts.set(distance, (counts.get(distance) ?? 0) + 1);
	}
	return histogramFromCounts(counts, maxDistance);
}

export function serializeTypingHistogram(histogram) {
	return serializeTable('typing.histogram', ['total'], histogram.map(({ x, total }) => [x, { total }]));
}
