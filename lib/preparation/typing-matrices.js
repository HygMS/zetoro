import { createProgressTicker, PROGRESS_CHECK_INTERVAL } from './progress.js';
import { encodeAllele, FAIL_MARKER, MISS_MARKER } from './alleles.js';
import { report, progressEvent, SerializedPairMatrix } from './matrix-utils.js';

const COUNT_COMBINATIONS = new Set(['CALL-MISS', 'CALL-FAIL', 'MISS-MISS', 'MISS-FAIL', 'FAIL-FAIL']);

export async function calculateTypingMatrices(rows, alleleFields, { count = [], weights = {}, weightOverrides = [], onProgress }) {
	if (!Array.isArray(count) || count.some((combination) => !COUNT_COMBINATIONS.has(combination)) || new Set(count).size !== count.length) {
		throw new Error('Count must be a unique array of supported combinations: CALL-MISS, CALL-FAIL, MISS-MISS, MISS-FAIL, FAIL-FAIL.');
	}
	const legacyWeights = { 'CALL-MISS': 'call-miss', 'CALL-FAIL': 'call-fail', 'MISS-FAIL': 'miss-fail', 'MISS-MISS': 'miss-miss', 'FAIL-FAIL': 'fail-fail' };
	const overrides = new Set(weightOverrides);
	const combinationWeights = Object.fromEntries(Object.entries(legacyWeights).map(([combination, key]) => {
		const configuredWeight = weights[key] ?? 0;
		if (!Number.isFinite(configuredWeight) || configuredWeight < 0) throw new Error(`Weight ${key} must be a finite nonnegative number.`);
		return [combination, overrides.has(key) || configuredWeight !== 0 ? configuredWeight : count.includes(combination) ? 1 : 0];
	}));
	const startedAt = performance.now();
	const stage = 'calculateTypingMatrices';
	const step = 4;
	const label = 'Calculate sample-date and typing matrices';
	report(onProgress, { type: 'stage-start', stage, step, totalSteps: 8, label, detail: 'Computing sample-date gaps and allelic distances.' });
	const sortedIndices = rows.map((_, index) => index).sort((a, b) => {
		const first = rows[a].sequenceID;
		const second = rows[b].sequenceID;
		return first < second ? -1 : first > second ? 1 : 0;
	});
	const ids = sortedIndices.map((index) => rows[index].sequenceID);
	const pairTotal = ids.length * (ids.length - 1) / 2;
	const ticker = createProgressTicker(onProgress);
	const profiles = new Array(rows.length);
	const dateValues = new Float64Array(rows.length);
	for (let index = 0; index < sortedIndices.length; index += 1) {
		const rowIndex = sortedIndices[index];
		const row = rows[rowIndex];
		dateValues[index] = Date.parse(String(row.sampleDate ?? '').replace(' ', 'T')) / 1000;
		const profile = new Uint32Array(alleleFields.length);
		for (let allele = 0; allele < alleleFields.length; allele += 1) profile[allele] = encodeAllele(row[alleleFields[allele]], rowIndex, alleleFields[allele]);
		profiles[index] = profile;
		if ((index + 1) % PROGRESS_CHECK_INTERVAL === 0 || index + 1 === rows.length) {
			await ticker({ ...progressEvent(stage, step, label, index + 1, rows.length), totalSteps: 8, percent: Math.round((index + 1) / rows.length * 5), detail: `Prepared ${(index + 1).toLocaleString()} of ${rows.length.toLocaleString()} profiles.` }, index + 1 === rows.length);
		}
	}
	const dateLines = [[ 'dateMatrix', ...ids].join('\t')];
	const typingLines = [[ 'typingMatrix', ...ids].join('\t')];
	let pairIndex = 0;
	let datePairCount = 0;
	let typingPairCount = 0;
	const typingHistogram = new Map();
	let lastProgress = 10;
	const currentProgress = (detail = '') => ({ ...progressEvent(stage, step, label, pairIndex, pairTotal, { pairs: pairTotal }), totalSteps: 8, percent: pairTotal ? 5 + Math.round(pairIndex / pairTotal * 95) : 100, detail });
	await ticker(currentProgress(`Computing sample-date gaps and allelic distances for ${pairTotal.toLocaleString()} sequence pairs.`), true);
	for (let i = 0; i < ids.length; i += 1) {
		const id = ids[i];
		const dateValuesRow = new Array(ids.length + 1);
		const typingValuesRow = new Array(ids.length + 1);
		dateValuesRow[0] = id;
		typingValuesRow[0] = id;
		for (let j = 0; j < i; j += 1) {
			const dateDistance = Math.abs(dateValues[i] - dateValues[j]) / 86400;
			if (Number.isFinite(dateDistance)) {
				dateValuesRow[j + 1] = dateDistance;
				datePairCount += 1;
			}
			let differences = 0;
			const first = profiles[i];
			const second = profiles[j];
			for (let allele = 0; allele < alleleFields.length; allele += 1) {
				const a = first[allele], b = second[allele];
				if (a < MISS_MARKER && b < MISS_MARKER) {
					if (a !== b) differences += 1;
				} else if (a === MISS_MARKER && b === MISS_MARKER) differences += combinationWeights['MISS-MISS'];
				else if (a === FAIL_MARKER && b === FAIL_MARKER) differences += combinationWeights['FAIL-FAIL'];
				else if (a >= MISS_MARKER && b >= MISS_MARKER) differences += combinationWeights['MISS-FAIL'];
				else if (a === MISS_MARKER || b === MISS_MARKER) differences += combinationWeights['CALL-MISS'];
				else differences += combinationWeights['CALL-FAIL'];
			}
			differences = Math.round(differences);
			// Rows are sorted by ID, so both outputs retain the legacy lower triangle.
			typingValuesRow[j + 1] = differences;
			typingPairCount += 1;
			typingHistogram.set(differences, (typingHistogram.get(differences) ?? 0) + 1);
			pairIndex += 1;
			if (pairIndex % PROGRESS_CHECK_INTERVAL === 0) {
				await ticker(currentProgress(`Calculated ${pairIndex.toLocaleString()} of ${pairTotal.toLocaleString()} sequence pairs.`));
			}
		}
		dateLines.push(dateValuesRow.join('\t'));
		typingLines.push(typingValuesRow.join('\t'));
		if ((i + 1) % 32 === 0 || i + 1 === ids.length) {
			const percent = pairTotal ? 5 + Math.round(pairIndex / pairTotal * 95) : 100;
			if (percent !== lastProgress || i + 1 === ids.length) {
				await ticker({ ...currentProgress(`Calculated and formatted ${pairIndex.toLocaleString()} of ${pairTotal.toLocaleString()} sequence pairs.`), percent }, i + 1 === ids.length);
				lastProgress = percent;
			}
		}
	}
	if (!ids.length) { dateLines.push(''); typingLines.push(''); }
	if (!pairTotal) report(onProgress, { ...progressEvent(stage, step, label, 0, 0, { pairs: 0 }), totalSteps: 8, percent: 100 });
	const durationMs = performance.now() - startedAt;
	report(onProgress, { type: 'stage-complete', stage, step, totalSteps: 8, label: 'Typing distance matrix complete', message: `Calculated ${datePairCount.toLocaleString()} sample-date pairs and ${typingPairCount.toLocaleString()} typing pairs.`, datePairs: datePairCount, typingPairs: typingPairCount, durationMs });
	return {
		dateMatrix: new SerializedPairMatrix('dateMatrix', ids, dateLines, datePairCount),
		typingMatrix: new SerializedPairMatrix('typingMatrix', ids, typingLines, typingPairCount),
		typingHistogram,
		durationMs,
	};
}

