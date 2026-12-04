import { createProgressTicker } from './progress.js';

export async function* serializePreparationBundleChunks(bundle, onProgress) {
	const matrices = Object.values(bundle);
	const tabular = matrices.filter((matrix) => !Array.isArray(matrix.lines));
	const workTotal = tabular.reduce((sum, matrix) => sum + Math.max(1, matrix.rowKeys().length * Math.max(1, matrix.colKeys().length)), 0);
	let workDone = 0;
	let hasSection = false;
	const ticker = createProgressTicker(onProgress);
	for (const matrix of matrices) {
		if (hasSection) yield '\n\n';
		hasSection = true;
		if (Array.isArray(matrix.lines)) {
			for (let index = 0; index < matrix.lines.length; index += 1) {
				if (index) yield '\n';
				yield matrix.lines[index];
			}
			continue;
		}
		const rows = matrix.rowKeys();
		const columns = matrix.colKeys();
		yield [matrix.name, ...columns].join('\t');
		for (let index = 0; index < rows.length; index += 1) {
			const row = rows[index];
			yield '\n';
			yield [row, ...columns.map((column) => matrix.data[row]?.[column] ?? '')].join('\t');
			workDone += Math.max(1, columns.length);
			if ((index + 1) % 32 === 0 || index + 1 === rows.length) {
				await ticker({ type: 'stage-progress', stage: 'saveResults', step: 8, totalSteps: 8, label: 'Save prepared data', current: workDone, total: workTotal, percent: workTotal ? Math.min(80, Math.round(workDone / workTotal * 80)) : 80, detail: `Formatting ${matrix.name}: ${(index + 1).toLocaleString()} of ${rows.length.toLocaleString()} rows.` }, index + 1 === rows.length);
			}
		}
		if (!rows.length) workDone += 1;
	}
}

// Retain the string API for CLI callers and existing integrations.
export async function serializePreparationBundle(bundle, onProgress) {
	const chunks = [];
	for await (const chunk of serializePreparationBundleChunks(bundle, onProgress)) chunks.push(chunk);
	return chunks.join('');
}

/** Serialize each preparation table as an individual UTF-8 TSV file. */
export async function serializePreparationTableFiles(bundle, onProgress) {
	const files = Object.create(null);
	const matrices = Object.values(bundle);
	for (const [index, matrix] of matrices.entries()) {
		files[matrix.name] = Array.isArray(matrix.lines) ? matrix.lines.join('\n') : matrix.tabline();
		onProgress?.({
			type: 'stage-progress', stage: 'saveResults', step: 8, totalSteps: 8,
			label: 'Save prepared data', current: index + 1, total: matrices.length,
			percent: Math.round((index + 1) / matrices.length * 100), detail: `Saved ${matrix.name}.tsv.`,
		});
	}
	return files;
}

// Build bounded Blob parts so browser preparation does not allocate a second
// full-size TSV string while saving the result.
export async function serializePreparationBundleBlob(bundle, onProgress) {
	const parts = [];
	let pending = '';
	for await (const chunk of serializePreparationBundleChunks(bundle, onProgress)) {
		pending += chunk;
		if (pending.length >= 64 * 1024) {
			parts.push(pending);
			pending = '';
		}
	}
	if (pending) parts.push(pending);
	return new Blob(parts, { type: 'text/tab-separated-values;charset=utf-8' });
}
