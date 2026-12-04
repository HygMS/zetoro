import { histogramFromValues, serializeTypingHistogram } from '../tables/tables.js';
import { stage, progress } from './progress.js';
import { makePatientTypingPairs, calculateCorrelationIntermediates } from './intermediates.js';
import { classifyPairHops, makeContactGraph, hasTwoEdgePath, hasThreeEdgePath, hasFourEdgePath } from './paths.js';
import { pairMatrixTSV, pairDistancesJSON, tableToTSV } from './serialization.js';

export { calculateTypingCorrelationIntermediate, restoreTypingCorrelationIntermediateFromTable, calculateContactCorrelationIntermediate, restoreContactCorrelationIntermediateFromTable, calculateCorrelationIntermediates } from './intermediates.js';

export function calculateCorrelation(input, settings, onProgress, { includeIntermediateMatrices = false, includePairsJSON = false, pairDistanceLimit, intermediates } = {}) {
	const stages = intermediates ?? calculateCorrelationIntermediates(input, settings, onProgress);
	const { typingMatrix, patientIndex, patientNames, sampleCount, sequencePairCount, scannedPairs, samplePairsWithinGap } = stages.typing;
	const pairs = typingMatrix.pairs;
	if (!pairs.size) throw new Error('No sample pairs remain after applying the sample day gap and patient mapping.');
	let maxDistance = Number(input.info.rows.schemaLength?.value) || 0;
	for (const pair of pairs.values()) maxDistance = Math.max(maxDistance, pair.distance);
	const maxHops = Math.max(0, Number(settings['c-hop']) || 0);
	const { levels } = stages;
	const locationMatrix = stages.location;
	stage(onProgress, 'stage-start', 'correlate', 'Compare typing and contact paths', 'Calculating contact paths across matched patient pairs.');
	const graph = makeContactGraph(typingMatrix, locationMatrix, patientIndex);
	const twoEdgeCache = new Map();
	const filteredHopByPair = new Map();
	const rows = Object.create(null);
	for (let distance = 0; distance <= maxDistance; distance += 1) {
		const row = { total: 0 };
		for (let hop = 0; hop <= maxHops; hop += 1) row[`c_hop_${hop}`] = 0;
		rows[distance] = row;
	}
	let index = 0;
	for (const [pairId, { a, b, distance }] of pairs) {
		const row = rows[distance] ??= { total: 0, ...Object.fromEntries(Array.from({ length: maxHops + 1 }, (_, hop) => [`c_hop_${hop}`, 0])) };
		row.total += 1;
		let hop = -1;
		if (graph[a].has(b)) hop = 0;
		else {
			const tolerance = Number(settings['t-tol']) || 0;
			const low = distance - tolerance;
			const high = distance + tolerance;
			if (maxHops >= 1 && hasTwoEdgePath(a, b, graph, low, high)) hop = 1;
			else if (maxHops >= 2 && hasThreeEdgePath(a, b, graph, twoEdgeCache, low, high)) hop = 2;
			else if (maxHops >= 3 && hasFourEdgePath(a, b, graph, twoEdgeCache, low, high)) hop = 3;
		}
		if (hop >= 0) {
			row[`c_hop_${hop}`] += 1;
			filteredHopByPair.set(pairId, hop);
		}
		if ((index & 255) === 0) progress(onProgress, 'correlate', index + 1, pairs.size, 'Compare typing and contact paths');
		index += 1;
	}
	const columns = ['total', ...Array.from({ length: maxHops + 1 }, (_, hop) => `c_hop_${hop}`)];
	const orderedRows = Object.entries(rows).sort((a, b) => Number(a[0]) - Number(b[0]));
	const correlationTSV = tableToTSV({ name: 'correlation', columns, rows });
	const contactPairs = Object.values(rows).reduce((total, row) => total + columns.slice(1).reduce((sum, column) => sum + row[column], 0), 0);
	const prep = input.info.rows;
	const schemaLength = Number(prep.schemaLength?.value) || maxDistance;
	const histogram = histogramFromValues([...pairs.values()].map(({ distance }) => distance), Math.max(schemaLength, maxDistance));
	const histogramTSV = serializeTypingHistogram(histogram);
	const organism = prep.germName?.value || 'Unknown organism';
	const statistics = {
		sample_profiles: sampleCount,
		possible_sample_pairs: sequencePairCount,
		sample_pairs_scanned: scannedPairs,
		sample_pair_total: sequencePairCount,
		patient_pairs_compared: pairs.size,
		matched_patient_pairs: pairs.size,
		qualifying_contact_pairs: contactPairs,
		contact_levels: levels.join(','),
		max_distance: maxDistance,
		distance_bins: Object.keys(rows).length,
		schema_length: schemaLength,
		organism,
	};
	const correlationParameters = [
		['s-gap', settings['s-gap']], ['c-gap', settings['c-gap']], ['c-loc', levels.map((level) => level[0].toUpperCase()).join('')],
		['c-hop', maxHops], ['t-tol', settings['t-tol']],
	];
	const metadataTSV = `preparationParameters\tvalue\nMDRO\t${organism}\nT_len\t${schemaLength}\n\ncorrelationParameters\tvalue\n${correlationParameters.map(([key, value]) => `${key}\t${value}`).join('\n')}`;
	const result = {
		correlationTSV: `${metadataTSV}\n\n${correlationTSV}`,
		histogramTSV,
		statistics,
		correlation: { name: 'correlation', columns, rows: orderedRows.map(([distance, row]) => ({ distance: Number(distance), ...row })) },
		parameters: { ...settings },
		summary: {
			pairs: pairs.size,
			possibleSamplePairs: sequencePairCount,
			samplePairsWithinGap,
			contactPairs,
			contactPairsBeforeGap: locationMatrix.pairsBeforeCutoff.size,
			contactPairsAfterGap: locationMatrix.pairs.size,
			maxDistance, schemaLength, organism, levels, rows: Object.keys(rows).length,
		},
		histogram,
	};
	if (includeIntermediateMatrices) {
		result.typingMatrixTSV = pairMatrixTSV('typing.matrix', typingMatrix.ids, typingMatrix.pairs, 'distance');
		result.locationMatrixTSV = pairMatrixTSV('location.matrix', locationMatrix.ids, locationMatrix.pairs, 'days');
	}
	if (includePairsJSON) {
		const allTypingMatrix = Number(settings['s-gap']) > 0 ? makePatientTypingPairs(input, 0).typingMatrix : typingMatrix;
		let allMaxDistance = Number(input.info.rows.schemaLength?.value) || 0;
		for (const pair of allTypingMatrix.pairs.values()) allMaxDistance = Math.max(allMaxDistance, pair.distance);
		const allHopByPair = allTypingMatrix === typingMatrix
			? filteredHopByPair
			: classifyPairHops(allTypingMatrix.pairs, locationMatrix, patientIndex, maxHops, Number(settings['t-tol']) || 0);
		result.pairsJSON = pairDistancesJSON(allTypingMatrix.pairs, allHopByPair, allMaxDistance, maxHops);
		result.filteredPairsJSON = pairDistancesJSON(pairs, filteredHopByPair, maxDistance, maxHops);
		if (Number.isSafeInteger(pairDistanceLimit)) {
			result.limitedPairsJSON = pairDistancesJSON(allTypingMatrix.pairs, allHopByPair, Math.min(pairDistanceLimit, allMaxDistance), maxHops);
			result.limitedFilteredPairsJSON = pairDistancesJSON(pairs, filteredHopByPair, Math.min(pairDistanceLimit, maxDistance), maxHops);
		}
	}
	stage(onProgress, 'stage-complete', 'correlate', 'Correlation complete', `Compared ${pairs.size.toLocaleString()} patient pairs; ${contactPairs.toLocaleString()} had a qualifying contact path.`, {
		patientPairsCompared: pairs.size,
		qualifyingContactPairs: contactPairs,
	});
	return result;
}

