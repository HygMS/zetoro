function subtitleSpace(length = 8) { return '\u00a0'.repeat(length); }

function formatLocations(levels) {
	if (typeof levels === 'string' && /^[A-Z]+$/.test(levels.trim())) return levels.trim();
	const locations = Array.isArray(levels) ? levels : String(levels || '').split(',');
	return locations.map((level) => String(level).trim()[0]?.toUpperCase() ?? '').join('');
}

export function preparationHistogramChartOptions({ histogram, organism, schemaLength }) {
	return { histogram, organism, schemaLength, pairKind: 'sample' };
}

export function correlationChartOptions(result) {
	return {
		histogram: {
			histogram: result.histogram,
			organism: result.summary.organism,
			schemaLength: result.summary.schemaLength,
			sGap: result.parameters['s-gap'],
			pairKind: 'patient',
		},
		correlation: {
			organism: result.summary.organism,
			subtitle: `s{gap} = ${result.parameters['s-gap']}${subtitleSpace()}c{gap} = ${result.parameters['c-gap']}${subtitleSpace()}c{loc} = ${formatLocations(result.parameters['c-loc'])}`,
			correlation: result.correlation,
			tolerance: result.parameters['t-tol'],
		},
	};
}

export function thresholdChartOptions(result) {
	const chart = result.chart;
	const summary = result.summary;
	const parameter = (name) => chart.parameters?.[name] == null || chart.parameters[name] === '' ? 'unknown' : chart.parameters[name];
	const locations = chart.parameters?.['c-loc'];
	return {
		organism: summary.organism,
		subtitle: `S{gap} = ${parameter('s-gap')}${subtitleSpace()}C{gap} = ${parameter('c-gap')}${subtitleSpace()}C{loc} = ${locations == null || locations === '' ? 'unknown' : formatLocations(locations)}${subtitleSpace(16)}S{min} = ${summary.minimumPairs ?? 0}${subtitleSpace()}F{med} = ${summary.medianFactor ?? 0}${subtitleSpace()}F{mad} = ${summary.madFactor ?? 0}`,
		correlation: chart.correlation,
		tolerance: parameter('t-tol'),
		thresholdMarker: result.summary.jointThreshold,
		cutoffLines: [
			...result.thresholds.xMED,
			...result.thresholds.MEDxMAD,
		].map(({ key, cutOff }) => ({ seriesIndex: Number(key.slice('c_hop_'.length)), value: cutOff })),
	};
}
