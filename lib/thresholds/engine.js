import { cell, parseTableBundle, requireTables, serializeTable, THRESHOLD_SOURCE_TABLES } from '../tables/tables.js';

function median(values) {
	const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
	if (!sorted.length) return 0;
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function tableFromRows(name, columns, rows) {
	return serializeTable(name, columns, rows.map(({ key, ...values }) => [key, values]));
}

function round(value) { return Number(value.toFixed(2)); }

function estimate(values, cutoff) {
	for (let index = 0; index < values.length; index += 1) {
		if (values[index].value < cutoff) return index ? values[index - 1].distance : -1;
	}
	return null;
}

export function partialThresholdAgreement(baseline, hampel) {
	const first = baseline[0]?.threshold;
	if (baseline[0]?.key !== 'c_hop_0' || !Number.isFinite(first) || first < 0) return null;
	let lastHop = -1;
	for (let index = 0; index < baseline.length; index += 1) {
		const row = baseline[index];
		if (row.key !== `c_hop_${index}` || row.threshold !== first || hampel[index]?.key !== row.key || hampel[index].threshold !== first) break;
		lastHop = index;
	}
	return lastHop >= 0 ? { threshold: first, maxHop: lastHop } : null;
}

function readMetadata(tables, name) {
	return Object.fromEntries(Object.entries(tables[name]?.rows ?? {}).map(([key, row]) => [key, row.value]));
}

function emptyMetadataTable(name) {
	return { name, columns: ['value'], rows: Object.create(null) };
}

function normalizeThresholdTables(source) {
	const parsed = typeof source === 'string' ? parseTableBundle(source, 'Threshold source', THRESHOLD_SOURCE_TABLES) : source;
	const selected = requireTables(parsed, ['correlation'], 'Threshold source');
	const correlationParameters = parsed.correlationParameters ?? parsed.parameters;
	const preparationParameters = parsed.preparationParameters ?? (() => {
		const statistics = parsed.statistics?.rows ?? {};
		const rows = Object.create(null);
		if (statistics.organism) rows.MDRO = { value: statistics.organism.value ?? '' };
		if (statistics.t_len) rows.T_len = { value: statistics.t_len.value ?? '' };
		if (!rows.MDRO) rows.MDRO = { value: 'Unknown organism' };
		return { ...emptyMetadataTable('preparationParameters'), rows };
	})();
	return {
		...selected,
		statistics: parsed.statistics,
		correlationParameters: correlationParameters
			? { ...correlationParameters, name: 'correlationParameters' }
			: emptyMetadataTable('correlationParameters'),
		preparationParameters: { ...preparationParameters, name: 'preparationParameters' },
	};
}

export function calculateThresholds(source, parameters, onProgress) {
	const tables = normalizeThresholdTables(source);
	let correlation = tables.correlation;
	// Legacy threshold files store the correlation table transposed: distance
	// bins are columns and total/c_hop values are rows.
	if (!correlation.columns.includes('total') && Object.hasOwn(correlation.rows, 'total')) {
		const metricNames = Object.keys(correlation.rows);
		const rows = Object.create(null);
		for (const distance of correlation.columns) rows[distance] = Object.fromEntries(metricNames.map((metric) => [metric, correlation.rows[metric][distance] ?? '']));
		correlation = { name: 'correlation', columns: metricNames, rows };
	}
	if (!correlation.columns.includes('total')) throw new Error('Correlation table is missing the total column.');
	const hops = correlation.columns.filter((column) => /^c_hop_\d+$/.test(column)).sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)));
	if (!hops.length) throw new Error('Correlation table has no c_hop columns. Run correlation with at least one contact level.');
	const distances = Object.keys(correlation.rows).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
	if (!distances.length) throw new Error('Correlation table contains no distance rows.');
	const minCount = Math.max(0, Number(parameters['s-min']) || 0);
	const medianFactor = Math.max(0, Number(parameters['f-med']) || 0);
	const madFactor = Math.max(0, Number(parameters['f-mad']) || 0);
	const eligible = distances.filter((distance) => (cell(correlation, String(distance), 'total') ?? 0) >= minCount);
	if (!eligible.length) throw new Error(`No allele distances meet the minimum of ${minCount} patient pairs per distance. Check Minimum patient pairs per distance or choose a dataset with more pairs.`);
	const eligibleDistances = new Set(eligible);
	const cumulativeByHop = new Map(hops.map((hop) => [hop, []]));
	const contactRows = [];
	for (const distance of distances) {
		const row = { distance, total: cell(correlation, String(distance), 'total') ?? 0 };
		let cumulative = 0;
		for (const hop of hops) {
			cumulative += cell(correlation, String(distance), hop) ?? 0;
			row[hop] = row.total ? round(cumulative * 100 / row.total) : 0;
			if (eligibleDistances.has(distance)) cumulativeByHop.get(hop).push({ distance, value: row[hop] });
		}
		contactRows.push(row);
	}
	const thresholdRows = { xMED: [], MEDxMAD: [] };
	for (const [index, hop] of hops.entries()) {
		const values = cumulativeByHop.get(hop).map(({ value }) => value);
		const med = median(values);
		const mad = median(values.map((value) => Math.abs(value - med)));
		const medCutoff = med * medianFactor;
		const madCutoff = med + mad * madFactor;
		thresholdRows.xMED.push({ key: hop, median: `${round(med)}%`, cutOff: `${round(medCutoff)}%`, threshold: estimate(cumulativeByHop.get(hop), medCutoff) });
		thresholdRows.MEDxMAD.push({ key: hop, median: `${round(med)}%`, medianAbsoluteDeviation: `${round(mad)}%`, cutOff: `${round(madCutoff)}%`, threshold: estimate(cumulativeByHop.get(hop), madCutoff) });
		onProgress?.({ type: 'stage-progress', stage: 'thresholds', current: index + 1, total: hops.length, percent: Math.round((index + 1) / hops.length * 100), label: 'Estimate contact thresholds' });
	}
	const thresholdTables = [
		tableFromRows('xMED', hops, ['median', 'cutOff', 'threshold'].map((metric) => ({
			key: metric,
			...Object.fromEntries(thresholdRows.xMED.map((row) => [row.key, row[metric]])),
		}))),
		tableFromRows('MEDxMAD', hops, ['median', 'medianAbsoluteDeviation', 'cutOff', 'threshold'].map((metric) => ({
			key: metric,
			...Object.fromEntries(thresholdRows.MEDxMAD.map((row) => [row.key, row[metric]])),
		}))),
	];
	const correlationParameters = readMetadata(tables, 'correlationParameters');
	const thresholdsTSV = [
		tableFromRows('preparationParameters', ['value'], Object.entries(readMetadata(tables, 'preparationParameters')).map(([key, value]) => ({ key, value }))),
		...(Object.keys(correlationParameters).length ? [tableFromRows('correlationParameters', ['value'], Object.entries(correlationParameters).map(([key, value]) => ({ key, value })))] : []),
		`thresholdParameters\tvalue\ns-min\t${minCount}\nf-med\t${medianFactor}\nf-mad\t${madFactor}`,
		...thresholdTables,
		tableFromRows('correlation', correlation.columns, distances.map((distance) => ({ key: String(distance), ...Object.fromEntries(correlation.columns.map((column) => [column, correlation.rows[String(distance)][column]])) }))),
	].join('\n\n');
	const xMedThreshold = thresholdRows.xMED.find(({ key }) => key === 'c_hop_0')?.threshold ?? thresholdRows.xMED[0].threshold;
	const madThreshold = thresholdRows.MEDxMAD.find(({ key }) => key === 'c_hop_0')?.threshold ?? thresholdRows.MEDxMAD[0].threshold;
	const agreedThreshold = (rows) => {
		const values = hops.map((hop) => rows.find((row) => row.key === hop)?.threshold);
		return values.length > 0 && values.every((value) => Number.isFinite(value) && value >= 0 && value === values[0]) ? values[0] : null;
	};
	const baselineConsensusThreshold = agreedThreshold(thresholdRows.xMED);
	const hampelConsensusThreshold = agreedThreshold(thresholdRows.MEDxMAD);
	const jointThreshold = baselineConsensusThreshold !== null && baselineConsensusThreshold === hampelConsensusThreshold
		? baselineConsensusThreshold
		: null;
	const partialAgreement = jointThreshold === null ? partialThresholdAgreement(thresholdRows.xMED, thresholdRows.MEDxMAD) : null;
	const totalTypingPairs = eligible
		.reduce((total, distance) => total + (cell(correlation, String(distance), 'total') ?? 0), 0);
	const typingPairsTop20 = eligible
		.filter((distance) => distance <= 20)
		.reduce((total, distance) => total + (cell(correlation, String(distance), 'total') ?? 0), 0);
	const organism = readMetadata(tables, 'preparationParameters').MDRO || 'Unknown organism';
	const sampleProfileValue = tables.statistics?.rows?.sample_profiles?.value;
	const sampleProfiles = sampleProfileValue == null || String(sampleProfileValue).trim() === '' ? null : Number(sampleProfileValue);
	const statistics = {
		eligible_distance_bins: eligible.length,
		distance_bins: distances.length,
		minimum_pairs: minCount,
		median_factor: medianFactor,
		mad_factor: madFactor,
		median_threshold: xMedThreshold,
		median_plus_mad_threshold: madThreshold,
		organism,
	};
	for (const row of thresholdRows.xMED) {
		const prefix = row.key;
		const mad = thresholdRows.MEDxMAD.find((item) => item.key === prefix);
		statistics[`${prefix}_median_percent`] = row.median;
		statistics[`${prefix}_median_cutoff_percent`] = row.cutOff;
		statistics[`${prefix}_median_threshold_distance`] = row.threshold;
		statistics[`${prefix}_median_absolute_deviation_percent`] = mad.medianAbsoluteDeviation;
		statistics[`${prefix}_median_plus_mad_cutoff_percent`] = mad.cutOff;
		statistics[`${prefix}_median_plus_mad_threshold_distance`] = mad.threshold;
	}
	return {
		thresholdsTSV,
		thresholds: thresholdRows,
		statistics,
		chart: {
			distances,
			series: hops.map((hop) => ({ name: hop.replace('c_hop_', 'Up to '), data: contactRows.map((row) => row[hop]) })),
			cutoffs: [xMedThreshold, madThreshold].filter((value) => Number.isFinite(value) && value >= 0),
			correlation: {
				columns: ['total', ...hops],
				rows: contactRows.filter((row) => eligibleDistances.has(row.distance)).map((row) => ({
					distance: row.distance,
					total: row.total,
					...Object.fromEntries(hops.map((hop) => [hop, cell(correlation, String(row.distance), hop) ?? 0])),
				})),
			},
			parameters: readMetadata(tables, 'correlationParameters'),
			maxDistance: Number(readMetadata(tables, 'preparationParameters').T_len) || distances.at(-1) || 0,
		},
		summary: {
			eligibleDistances: eligible.length,
			minimumPairs: minCount,
			medianFactor,
			madFactor,
			xMedThreshold,
			madThreshold,
			baselineConsensusThreshold,
			hampelConsensusThreshold,
			jointThreshold,
			partialAgreement,
			totalTypingPairs,
		typingPairsTop20,
			organism,
			sampleProfiles: Number.isFinite(sampleProfiles) ? sampleProfiles : null,
		},
	};
}
