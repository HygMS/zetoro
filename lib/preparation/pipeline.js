import { filterPreparationData } from './filters.js';
import { calculatePreparationMatrices, pseudonymizePreparationData } from './matrices.js';

function snakeCase(value) {
	return value.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function captureStageStatistics(statistics, event) {
	if (!['stage-start', 'stage-complete'].includes(event.type)) return;
	const stage = snakeCase(event.stage);
	const position = event.type === 'stage-start' ? 'before' : 'after';
	for (const [source, target] of [['typingRows', 'typing_rows'], ['locationRows', 'location_rows']]) {
		if (Number.isFinite(event[source])) statistics[`stage_${stage}_${position}_${target}`] = event[source];
	}
	if (event.type !== 'stage-complete') return;
	for (const [source, target] of [['removedTyping', 'typing_rows_removed'], ['removedLocations', 'location_rows_removed'], ['patients', 'patients'], ['alleleColumns', 'allele_columns']]) {
		if (Number.isFinite(event[source])) statistics[`stage_${stage}_${target}`] = event[source];
	}
	const deletionKeys = {
		dateFrom: ['typings_deletedBy_date.from', 'locations_deletedBy_date.from.locations'],
		dateTill: ['typings_deletedBy_date.till', 'locations_deletedBy_date.till.locations'],
		validDates: ['typings_deletedBy_date.checks', 'locations_deletedBy_date.checks.locations'],
		typingRows: ['typings_deletedBy_typings.rows'],
		locationClinic: ['locations_deletedBy_locations.clinic'],
		locationWard: ['locations_deletedBy_locations.ward'],
		locationRoom: ['locations_deletedBy_locations.room'],
		sharedPatients: ['typings_deletedBy_patients.shared', 'locations_deletedBy_patients.shared'],
	};
	const keys = deletionKeys[event.stage];
	if (keys) {
		if (keys[0]) statistics[keys[0]] = event.removedTyping ?? 0;
		if (keys[1]) statistics[keys[1]] = event.removedLocations ?? 0;
	}
	if (event.stage === 'typingColumns' && Number.isFinite(event.alleleColumns)) {
		statistics['typings_deletedBy_typings.columns'] = Math.max(0, statistics.typing_allele_columns_input - event.alleleColumns);
	}
}

function seconds(milliseconds) {
	return Number((milliseconds / 1000).toFixed(3));
}

/** Run the shared, ordered preparation flow for browser and CLI adapters. */
export async function runPreparationPipeline(typingRows, locationRows, settings = {}, onProgress) {
	const statistics = {
		typing_rows_input: typingRows.length,
		location_rows_input: locationRows.length,
		typing_allele_columns_input: Math.max(0, Object.keys(typingRows[0] ?? {}).filter((field) => !['sequenceID', 'patientID', 'sampleDate'].includes(field)).length),
	};
	const captureProgress = (event) => {
		captureStageStatistics(statistics, event);
		onProgress?.(event);
	};
	const filtered = await filterPreparationData(typingRows, locationRows, settings, captureProgress);
	await pseudonymizePreparationData(filtered, { enabled: Boolean(settings.pseudonymize) }, captureProgress);
	// Keep the post-filter, post-pseudonymization rows available to CLI output
	// before matrix calculation consumes them.
	const filteredLists = {
		typing: filtered.typing,
		locations: filtered.locations,
	};
	const calculated = await calculatePreparationMatrices(filtered, settings, captureProgress);
	Object.assign(statistics, {
		typing_rows_output: calculated.summary.typingRows,
		typing_rows_filtered: typingRows.length - calculated.summary.typingRows,
		location_rows_output: calculated.summary.locationRows,
		location_rows_filtered: locationRows.length - calculated.summary.locationRows,
		shared_patients: calculated.summary.patients,
		allele_columns: calculated.summary.alleleColumns,
		date_pairs: calculated.summary.datePairs,
		matrixProcessingPairs_typings: calculated.summary.typingPairs,
		matrixProcessingPairs_clinics: calculated.summary.clinicPairs,
		matrixProcessingPairs_ward: calculated.summary.wardPairs,
		matrixProcessingPairs_room: calculated.summary.roomPairs,
		matrixProcessingTime_typings: seconds(calculated.matrixProcessingMs.typings),
		matrixProcessingTime_clinics: seconds(calculated.matrixProcessingMs.clinic),
		matrixProcessingTime_wards: seconds(calculated.matrixProcessingMs.ward),
		matrixProcessingTime_rooms: seconds(calculated.matrixProcessingMs.room),
	});
	return { ...calculated, filteredLists, statistics, typingHealth: filtered.typingHealth };
}
