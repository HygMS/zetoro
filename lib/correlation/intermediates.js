import { cell, iteratePairEntries } from '../tables/tables.js';
import { stage, progress, progressAt, pairKey } from './progress.js';

export function makePatientTypingPairs(input, maxSampleGap, onProgress) {
	stage(onProgress, 'stage-start', 'typingMatrix', 'Build patient typing matrix', 'Applying s-gap and matching qualifying sample pairs to distinct patients.');
	const dates = input.dateMatrix;
	const seqToPatient = new Map(Object.entries(input.sequencePatientMap.rows).map(([sequence, row]) => [sequence, row.patientID]));
	const patientNames = [...new Set([...seqToPatient.values()].filter(Boolean))];
	const patientIndex = new Map(patientNames.map((patient, index) => [patient, index]));
	const seqToPatientIndex = new Map([...seqToPatient].map(([sequence, patient]) => [sequence, patientIndex.get(patient)]));
	const pairs = new Map();
	let samplePairsWithinGap = 0;
	const sampleCount = input.typingMatrix.columns.length;
	const sequencePairCount = sampleCount * (sampleCount - 1) / 2;
	let scannedPairs = 0;
	for (const [sequenceA, sequenceB, distance] of iteratePairEntries(input.typingMatrix)) {
		scannedPairs += 1;
		let withinDateGap = true;
		if (maxSampleGap > 0) {
			const dayGap = cell(dates, sequenceA, sequenceB) ?? cell(dates, sequenceB, sequenceA);
			withinDateGap = dayGap !== undefined && dayGap <= maxSampleGap;
		}
		if (withinDateGap) {
			const first = seqToPatient.get(sequenceA);
			const second = seqToPatient.get(sequenceB);
			const patientA = seqToPatientIndex.get(sequenceA);
			const patientB = seqToPatientIndex.get(sequenceB);
			if (patientA !== undefined && patientB !== undefined) {
				samplePairsWithinGap += 1;
				if (patientA !== patientB) {
					const key = pairKey(first, second);
					const prior = pairs.get(key);
					if (prior === undefined || distance < prior.distance) pairs.set(key, { first, second, a: patientA, b: patientB, distance });
				}
			}
		}
		if ((scannedPairs & 4095) === 0) progress(onProgress, 'typingMatrix', scannedPairs, sequencePairCount, 'Build patient typing matrix');
	}
	progress(onProgress, 'typingMatrix', scannedPairs, sequencePairCount, 'Build patient typing matrix');
	stage(onProgress, 'stage-complete', 'typingMatrix', 'Patient typing matrix complete', `Matched ${pairs.size.toLocaleString()} patient pairs after s-gap.`, {
		samplePairsScanned: scannedPairs,
		samplePairTotal: sequencePairCount,
		samplePairsWithinGap,
		matchedPatientPairs: pairs.size,
	});
	return {
		typingMatrix: { ids: patientNames, pairs },
		patientIndex, patientNames, sampleCount, sequencePairCount, scannedPairs, samplePairsWithinGap,
	};
}

function makeLocationMatrix(input, levels, cutoff, fallbackIds, onProgress) {
	stage(onProgress, 'stage-start', 'locationMatrix', 'Build location matrix', `Merging ${levels.join(', ') || 'no selected location levels'} and applying c-gap.`);
	const pairs = new Map();
	const pairsBeforeCutoff = new Set();
	const ids = new Set(fallbackIds);
	const rowTotal = levels.reduce((sum, level) => sum + Object.keys(input[level].rows).length, 0);
	let countedRows = 0;
	let total = 0;
	for (const level of levels) {
		for (const [rowKey, row] of Object.entries(input[level].rows)) {
			for (const [column, raw] of Object.entries(row)) {
				if (rowKey !== column && Number.isFinite(Number(raw))) total += 1;
			}
			countedRows += 1;
			if ((countedRows & 127) === 0 || countedRows === rowTotal) {
				const percent = rowTotal ? Math.round(countedRows / rowTotal * 20) : 20;
				progressAt(onProgress, 'locationMatrix', percent, 'Build location matrix', `Counting location matrix rows: ${countedRows.toLocaleString()} of ${rowTotal.toLocaleString()}.`);
			}
		}
	}
	let processed = 0;
	for (const level of levels) {
		for (const [first, second, value] of iteratePairEntries(input[level])) {
			processed += 1;
			ids.add(first);
			ids.add(second);
			pairsBeforeCutoff.add(pairKey(first, second));
			if (value > cutoff) {
				const key = pairKey(first, second);
				const prior = pairs.get(key);
				if (prior === undefined || value > prior.days) pairs.set(key, { first, second, days: value });
			}
			if ((processed & 4095) === 0) {
				const percent = total ? 20 + Math.round(processed / total * 80) : 100;
				progressAt(onProgress, 'locationMatrix', percent, 'Build location matrix', `Processed ${processed.toLocaleString()} of ${total.toLocaleString()} location pairs.`);
			}
		}
	}
	progressAt(onProgress, 'locationMatrix', 100, 'Build location matrix', `Processed ${processed.toLocaleString()} of ${total.toLocaleString()} location pairs.`);
	stage(onProgress, 'stage-complete', 'locationMatrix', 'Location matrix complete', `Kept ${pairs.size.toLocaleString()} patient pairs across selected locations.`, {
		locationPairsScanned: processed,
		locationPairTotal: total,
		locationPairs: pairs.size,
		selectedLocationLevels: levels.join(','),
	});
	return { ids: [...ids], pairs, pairsBeforeCutoff };
}

export function calculateTypingCorrelationIntermediate(input, sGap, onProgress) {
	const typing = makePatientTypingPairs(input, Number(sGap) || 0, onProgress);
	if (!typing.typingMatrix.pairs.size) throw new Error('No sample pairs remain after applying the sample day gap and patient mapping.');
	return typing;
}

export function restoreTypingCorrelationIntermediateFromTable(table, input, metadata = {}) {
	if (!table?.columns?.length) throw new Error('Cached s-gap typing matrix is incomplete.');
	const seqToPatient = new Map(Object.entries(input.sequencePatientMap.rows).map(([sequence, row]) => [sequence, row.patientID]));
	const patientNames = [...new Set([...seqToPatient.values()].filter(Boolean))];
	const patientIndex = new Map(patientNames.map((patient, index) => [patient, index]));
	const pairs = new Map();
	for (const [row, column, distance] of iteratePairEntries(table)) {
		const a = patientIndex.get(row), b = patientIndex.get(column);
		if (a === undefined || b === undefined) throw new Error('Cached s-gap matrix contains an unknown patient.');
		pairs.set(pairKey(row, column), { first: row, second: column, a, b, distance });
	}
	const numeric = ['sampleCount', 'sequencePairCount', 'scannedPairs', 'samplePairsWithinGap'].map((key) => Number(metadata[key] ?? 0));
	if (numeric.some((value) => !Number.isFinite(value) || value < 0)) throw new Error('Cached s-gap metadata is invalid.');
	return {
		typingMatrix: { ids: table.columns, pairs }, patientIndex, patientNames,
		sampleCount: numeric[0], sequencePairCount: numeric[1], scannedPairs: numeric[2], samplePairsWithinGap: numeric[3],
	};
}

export function calculateContactCorrelationIntermediate(input, settings, patientNames, onProgress) {
	const levels = ['clinic', 'ward', 'room'].filter((level) => settings['c-loc'].includes(level));
	return { levels, location: makeLocationMatrix(input, levels, Number(settings['c-gap']) || 0, patientNames, onProgress) };
}

export function restoreContactCorrelationIntermediateFromTable(table, settings, pairsBeforeCutoff = undefined) {
	if (!table?.columns?.length) throw new Error('Cached contact matrix is incomplete.');
	const pairs = new Map();
	for (const [first, second, days] of iteratePairEntries(table)) pairs.set(pairKey(first, second), { first, second, days });
	const levels = ['clinic', 'ward', 'room'].filter((level) => settings['c-loc'].includes(level));
	const beforeCutoff = pairsBeforeCutoff === undefined ? pairs.size : Number(pairsBeforeCutoff);
	if (!Number.isFinite(beforeCutoff) || beforeCutoff < 0) throw new Error('Cached contact metadata is invalid.');
	return { levels, location: { ids: table.columns, pairs, pairsBeforeCutoff: { size: beforeCutoff } } };
}

export function calculateCorrelationIntermediates(input, settings, onProgress) {
	const typing = calculateTypingCorrelationIntermediate(input, settings['s-gap'], onProgress);
	return { typing, ...calculateContactCorrelationIntermediate(input, settings, typing.patientNames, onProgress) };
}

