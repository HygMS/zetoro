import { typingAlleleFields } from './alleles.js';
import { TableMatrix, summarizeRows } from './matrix-utils.js';
import { calculateTypingMatrices } from './typing-matrices.js';
import { calculateLocationMatrices } from './location-matrices.js';

export { pseudonymizePreparationData } from './pseudonymize.js';
export { calculateTypingMatrices } from './typing-matrices.js';
export { calculateLocationMatrices } from './location-matrices.js';
export { serializePreparationBundleChunks, serializePreparationBundle, serializePreparationTableFiles, serializePreparationBundleBlob } from './serialization.js';

/** Build the legacy Zetoro preparation bundle, including its TSV-compatible matrices. */
export async function calculatePreparationMatrices(data, settings = {}, onProgress) {
	const alleleFields = typingAlleleFields(Object.keys(data.typing[0] ?? {}));
	const alleleColumnCount = data.summary?.alleleColumns ?? alleleFields.length;
	const { dateMatrix, typingMatrix, typingHistogram, durationMs: typingDurationMs } = await calculateTypingMatrices(data.typing, alleleFields, {
		count: settings['distance-count'] ?? [],
		weights: settings,
		weightOverrides: settings['distance-weight-overrides'] ?? [],
		onProgress,
	});
	const locations = await calculateLocationMatrices(data.locations, onProgress);
	const sequencePatientMap = new TableMatrix('sequencePatientMap');
	for (const row of data.typing) sequencePatientMap.set(row.sequenceID, 'patientID', row.patientID);
	const info = new TableMatrix('info').set('schemaLength', 'value', alleleColumnCount).set('germName', 'value', settings['germ-name'] || 'unknown germ');
	const bundle = { dateMatrix, typingMatrix, sequencePatientMap, info, clinic: locations.clinic, ward: locations.ward, room: locations.room };
	const summary = {
		...summarizeRows(data.typing, data.locations),
		alleleColumns: alleleColumnCount,
		datePairs: dateMatrix.pairCount(),
		typingPairs: typingMatrix.pairCount(),
		clinicPairs: locations.summary.clinicPairs,
		wardPairs: locations.summary.wardPairs,
		roomPairs: locations.summary.roomPairs,
	};
	return {
		bundle,
		summary,
		typingHistogram,
		matrixProcessingMs: { typings: typingDurationMs, ...locations.durations },
	};
}

