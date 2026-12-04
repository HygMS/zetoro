import { renderCorrelationChart, renderTypingHistogramChart } from '../../lib/charts/render.js';

const renderers = {
	histogram: renderTypingHistogramChart,
	correlation: renderCorrelationChart,
};

function maximumSourceDistance(kind, options) {
	const values = kind === 'histogram'
		? options.histogram.map(({ x }) => Number(x))
		: options.correlation.rows.map(({ distance }) => Number(distance));
	return Math.max(0, ...values.filter(Number.isFinite));
}

export async function addChartRangeVariants(charts, definitions, pngRanges, svgRanges, pdfRanges) {
	const requested = [...new Set([
		...(Array.isArray(pngRanges) ? pngRanges : []),
		...(Array.isArray(svgRanges) ? svgRanges : []),
		...(Array.isArray(pdfRanges) ? pdfRanges : []),
	])];
	for (const range of requested) {
		for (const { name, kind, options } of definitions) {
			const maxDistance = range === 'all' ? maximumSourceDistance(kind, options) : Number(range);
			const svg = await renderers[kind]({ ...options, maxDistance });
			charts[`${name}.${range}.svg`] = svg;
		}
	}
	return charts;
}
