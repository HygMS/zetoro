export function report(onProgress, event) {
	onProgress?.(event);
}

export function progressEvent(stage, step, label, current, total, details = {}) {
	return {
		type: 'stage-progress', stage, step, totalSteps: 8, label,
		current, total, percent: total ? Math.round(current / total * 100) : 100,
		...details,
	};
}

export function summarizeRows(typing, locations) {
	return {
		typingRows: typing.length,
		locationRows: locations.length,
		patients: new Set([...typing, ...locations].map((row) => row.patientID).filter(Boolean)).size,
		alleleColumns: Math.max(0, Object.keys(typing[0] ?? {}).length - 3),
	};
}

export class TableMatrix {
	constructor(name, sortKeys = false) {
		this.name = name;
		this.data = Object.create(null);
		this.sortKeys = sortKeys;
		this.columns = new Set();
	}
	set(row, col, value) {
		this.data[row] ??= Object.create(null);
		this.data[row][col] = value;
		this.columns.add(col);
		return this;
	}
	ensureKey(key) {
		this.data[key] ??= Object.create(null);
		return this;
	}
	setPair(first, second, value) {
		const [row, col] = String(first) > String(second) ? [first, second] : [second, first];
		this.data[row] ??= Object.create(null);
		this.data[col] ??= Object.create(null);
		if (Number.isFinite(value)) this.data[row][col] = value;
		return this;
	}
	rowKeys() { const keys = Object.keys(this.data); return this.sortKeys ? keys.sort() : keys; }
	colKeys() { return this.sortKeys ? this.rowKeys() : [...this.columns]; }
	pairCount() {
		let count = 0;
		for (const row of Object.values(this.data)) for (const value of Object.values(row)) if (Number.isFinite(value)) count += 1;
		return count;
	}
	tabline() {
		const columns = this.colKeys();
		return [[this.name, ...columns].join('\t'), ...this.rowKeys().map((row) => [row, ...columns.map((column) => this.data[row]?.[column] ?? '')].join('\t'))].join('\n');
	}
}

export class SerializedPairMatrix {
	constructor(name, ids, lines, pairCount) {
		this.name = name;
		this.ids = ids;
		this.lines = lines;
		this.pairs = pairCount;
	}
	pairCount() { return this.pairs; }
}

