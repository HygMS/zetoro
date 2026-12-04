import { createProgressTicker, PROGRESS_CHECK_INTERVAL } from './progress.js';
import { report, progressEvent, summarizeRows } from './matrix-utils.js';

const PREFIXES = {
	patientID: ['patients', 'pat', 4],
	sequenceID: ['sequences', 'seq', 5],
	locationID: ['locations', 'loc', 5],
	clinic: ['clinics', 'c', 3],
	ward: ['wards', 'w', 3],
	room: ['rooms', 'r', 4],
};

function createPseudonymizer() {
	const maps = new Map();
	const used = new Map();
	const alphabet = '0123456789';
	const counts = Object.fromEntries(Object.keys(PREFIXES).map((field) => [field, 0]));
	const pseudonym = (value, field) => {
		if (!value) return '';
		const [bucket, prefix, length] = PREFIXES[field];
		if (!maps.has(bucket)) maps.set(bucket, new Map());
		if (!used.has(bucket)) used.set(bucket, new Set());
		const mapping = maps.get(bucket);
		if (mapping.has(String(value))) return mapping.get(String(value));
		let pseudonym;
		do {
			const bytes = new Uint8Array(length);
			globalThis.crypto.getRandomValues(bytes);
			pseudonym = prefix + [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
		} while (used.get(bucket).has(pseudonym));
		used.get(bucket).add(pseudonym);
		mapping.set(String(value), pseudonym);
		counts[field] += 1;
		return pseudonym;
	};
	pseudonym.replacedCount = () => [...maps.values()].reduce((sum, mapping) => sum + mapping.size, 0);
	pseudonym.counts = () => ({ ...counts });
	return pseudonym;
}

/** Replace identifiers consistently across the two filtered tables. */
export async function pseudonymizePreparationData(data, { enabled = true } = {}, onProgress) {
	const total = data.typing.length + data.locations.length;
	report(onProgress, { type: 'stage-start', stage: 'pseudonymize', step: 3, totalSteps: 8, label: 'Pseudonymize identifiers', detail: enabled ? 'Replacing patient, sample, location, clinic, ward, and room identifiers consistently.' : 'Pseudonymization is disabled; identifiers will remain unchanged.' });
	if (!enabled) {
		report(onProgress, { type: 'stage-complete', stage: 'pseudonymize', step: 3, totalSteps: 8, label: 'Pseudonymization skipped', message: 'Identifiers were kept as supplied.' });
		return data;
	}

	const pseudonym = createPseudonymizer();
	const ticker = createProgressTicker(onProgress);
	let current = 0;
	for (const row of data.typing) {
		row.sequenceID = pseudonym(row.sequenceID, 'sequenceID');
		row.patientID = pseudonym(row.patientID, 'patientID');
		current += 1;
		if (current % PROGRESS_CHECK_INTERVAL === 0 || current === total) {
			await ticker(progressEvent('pseudonymize', 3, 'Pseudonymize identifiers', current, total), current === total);
		}
	}
	for (const row of data.locations) {
		row.locationID = pseudonym(row.locationID, 'locationID');
		row.patientID = pseudonym(row.patientID, 'patientID');
		for (const field of ['clinic', 'ward', 'room']) row[field] = pseudonym(row[field], field);
		current += 1;
		if (current % PROGRESS_CHECK_INTERVAL === 0 || current === total) {
			await ticker(progressEvent('pseudonymize', 3, 'Pseudonymize identifiers', current, total), current === total);
		}
	}
	const summary = summarizeRows(data.typing, data.locations);
	const replacedCount = pseudonym.replacedCount();
	const pseudonymizedCounts = pseudonym.counts();
	report(onProgress, { type: 'stage-complete', stage: 'pseudonymize', step: 3, totalSteps: 8, label: 'Pseudonymization complete', message: `Replaced ${replacedCount.toLocaleString()} identifiers across ${summary.typingRows.toLocaleString()} typing records and ${summary.locationRows.toLocaleString()} location stays while preserving shared-patient links.`, replacedCount, pseudonymizedCounts, ...summary });
	return data;
}

