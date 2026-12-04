import ApexCharts from '../external/apexcharts.ssr.esm.min.js';
import { correlationChartOptions, thresholdChartOptions } from './options.js';

const COLORS = ['#6495ED', '#90EE90', '#F0E68C'];
const CHART_WIDTH = 1200;
const CHART_HEIGHT = 720;
const HISTOGRAM_WIDTH = 1200;
const HISTOGRAM_HEIGHT = 800;
const CORRELATION_WIDTH = 1200;
const CORRELATION_HEIGHT = 800;
const CORRELATION_LEGEND_GAP = 42;
const CORRELATION_LEGEND_ROW_HEIGHT = 22;
const CORRELATION_LEGEND_FONT_SIZE = 12;
const CORRELATION_LEGEND_MARKER_SIZE = 16;
const CORRELATION_LEGEND_ICON_LABEL_GAP = 7;
const CORRELATION_LEGEND_ITEM_GAP = 24;
const MAX_DISTANCE = 100;

function contactChartSeries(correlation, tolerance = 0, maxDistance = MAX_DISTANCE) {
	const rowsByDistance = new Map(correlation.rows.map((row) => [Number(row.distance), row]));
	return correlation.columns.filter((column) => column.startsWith('c_hop_')).map((hop) => ({
		name: `c{hop} = ${hop.slice(6)} ${chartSpace(5)}${Number(hop.slice(6)) > 0 ? `t{tol} = ${tolerance} ${chartSpace(5)}` : ''}${chartSpace(5)}`,
		data: Array.from({ length: maxDistance + 1 }, (_, distance) => {
			const row = rowsByDistance.get(distance);
			return { x: distance, y: row?.total ? Number(((row[hop] / row.total) * 100).toFixed(2)) : 0 };
		}),
	}));
}

function chartSpace(length) { return Array.from({ length }, () => '\u200e').join(' '); }
function subtitleSpace(length = 8) { return '\u00a0'.repeat(length); }

function baseOptions({ title, subtitle, series, kind, pairKind = 'patient', maxDistance = MAX_DISTANCE, logarithmic = false }) {
	const histogram = kind === 'histogram';
	const titleWeight = histogram ? 100 : 400;
	const seriesLegend = series.map((item, index) => `${item.name} ${COLORS[index % COLORS.length]}`).join(' · ');
	return {
		series,
		chart: {
			type: 'bar', stacked: true, fontFamily: 'IBM Plex Sans, sans-serif', animations: { enabled: false }, toolbar: { show: false },
		},
		colors: COLORS,
		fill: { opacity: 1 },
		stroke: { lineCap: 'round' },
		dataLabels: { enabled: false },
		legend: { show: false },
		title: { text: title, align: 'center', style: { fontSize: '20px', fontWeight: titleWeight } },
		subtitle: { text: `${subtitle}${!histogram && seriesLegend ? ` · ${seriesLegend}` : ''}`, align: 'center', style: { fontSize: histogram ? '15px' : '13px', fontWeight: titleWeight } },
		xaxis: {
			type: histogram ? 'numeric' : 'category', min: 0, max: maxDistance, tickAmount: maxDistance < 1000 ? 20 : maxDistance / 100,
			tickPlacement: 'on', decimalsInFloat: 0,
			labels: { rotate: 0, hideOverlappingLabels: false, showDuplicates: false, trim: false },
			axisBorder: { show: true }, axisTicks: { show: true },
			title: { text: 'cgMLST distance', style: { fontSize: '14px', fontWeight: histogram ? 100 : 400 } },
		},
		yaxis: {
			min: 0, max: histogram ? undefined : 100, tickAmount: histogram ? 10 : 20, logarithmic: histogram && logarithmic, logBase: 3,
			labels: { formatter: histogram ? undefined : (value) => `${Number(value).toFixed(0)}%`, hideOverlappingLabels: false },
			title: {
				text: histogram ? `number of ${pairKind}-pairs` : 'pair connectivity',
				...(histogram ? { offsetX: -32 } : {}),
				style: { fontSize: '14px', fontWeight: histogram ? 100 : 400 },
			},
		},
	};
}

async function renderSvg(options, width = CHART_WIDTH, height = CHART_HEIGHT) {
	const svg = await ApexCharts.renderToString(options, { width, height });
	return stabilizeSvgIds(svg.replace(/<foreignObject\b[^>]*(?:\/>|>[\s\S]*?<\/foreignObject>)/gi, ''));
}

function stabilizeSvgIds(svg) {
	const ids = [...new Set([...svg.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]))];
	return ids.reduce((output, id, index) => {
		const stableId = `zetoro-chart-${index + 1}`;
		return output.replaceAll(`id="${id}"`, `id="${stableId}"`).replaceAll(`#${id}`, `#${stableId}`);
	}, svg);
}

function correlationOptions({ title, subtitle, series, maxDistance = MAX_DISTANCE, yMax = 100, thresholdMarker, cutoffLines = [] }) {
	const yaxisAnnotations = cutoffLines.flatMap(({ seriesIndex, value }) => {
		const y = typeof value === 'number' ? value : Number.parseFloat(value);
		const color = COLORS[seriesIndex];
		return Number.isFinite(y) && color ? [{ y, borderColor: color, borderWidth: 1.33, opacity: 0.5, strokeDashArray: 0 }] : [];
	});
	return {
		series,
		...(yaxisAnnotations.length || (Number.isFinite(thresholdMarker) && thresholdMarker >= 0) ? {
			annotations: {
				...(Number.isFinite(thresholdMarker) && thresholdMarker >= 0 ? {
					xaxis: [{ x: thresholdMarker + 0.5, borderColor: '#d1495b', strokeDashArray: 0, borderWidth: 2 }],
				} : {}),
				...(yaxisAnnotations.length ? { yaxis: yaxisAnnotations } : {}),
			},
		} : {}),
		chart: {
			type: 'bar', stacked: true, width: '100%', height: '100%', fontFamily: 'IBM Plex Sans, sans-serif',
			zoom: { enabled: false }, animations: { enabled: false }, toolbar: { show: false },
		},
		colors: COLORS,
		fill: { opacity: 1 },
		stroke: { lineCap: 'round' },
		dataLabels: { enabled: false },
		legend: { position: 'bottom', formatter: (seriesName) => seriesName, itemMargin: { vertical: 10 } },
		title: { text: title, align: 'center', style: { fontSize: '20px', fontWeight: 100 } },
		subtitle: { text: subtitle, align: 'center', style: { fontSize: '15px', fontWeight: 100 } },
		xaxis: {
			type: 'category', min: 0, max: maxDistance, tickAmount: maxDistance < 1000 ? 20 : maxDistance / 100,
			tickPlacement: 'on', decimalsInFloat: 0,
			labels: { rotate: 0, hideOverlappingLabels: false, showDuplicates: false, trim: false },
			axisBorder: { show: true }, axisTicks: { show: true },
			title: { text: 'cgMLST distance', style: { fontSize: '14px', fontWeight: 100 } },
		},
		yaxis: {
			min: 0, max: yMax, tickAmount: yMax / 5,
			labels: { formatter: (value) => `${Number(value).toFixed(0)}%`, hideOverlappingLabels: false, showDuplicates: false, trim: false },
			title: { text: 'pair connectivity', offsetX: -24, style: { fontSize: '14px', fontWeight: 100 } },
		},
	};
}

function applyChartSubscripts(svg) {
	return svg
		.replace(/<svg\b[^>]*>/, (tag) => tag.replace(/\{([^{}]+)\}/g, '_$1'))
		.replace(/(<text[^>]*class="apexcharts-subtitle-text"[^>]*>)([\s\S]*?)(<\/text>)/, (_, open, text, close) =>
			`${open}${text.replaceAll('{', '<tspan dy="4" font-size="0.75em">').replaceAll('}', '</tspan><tspan dy="-4">\u200B</tspan>')}${close}`);
}

function escapeSvgText(text) {
	return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

const HELVETICA_WIDTHS = {
	' ': 278, '!': 278, '"': 355, '#': 556, '$': 556, '%': 889, '&': 667, "'": 191,
	'(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278,
	'0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556,
	':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556, '@': 1015,
	'A': 667, 'B': 667, 'C': 722, 'D': 722, 'E': 667, 'F': 611, 'G': 778, 'H': 722, 'I': 278, 'J': 500,
	'K': 667, 'L': 556, 'M': 833, 'N': 722, 'O': 778, 'P': 667, 'Q': 778, 'R': 722, 'S': 667, 'T': 611,
	'U': 722, 'V': 667, 'W': 944, 'X': 667, 'Y': 667, 'Z': 611, '[': 278, '\\': 278, ']': 278, '^': 469,
	'_': 556, '`': 333, a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222,
	k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500,
	w: 722, x: 500, y: 500, z: 500, '{': 333, '|': 260, '}': 333, '~': 584,
};

function estimatedTextWidth(text, fontSize) {
	let width = 0;
	for (const token of text.matchAll(/\{([^{}]+)\}|([\s\S])/g)) {
		const content = token[1] ?? token[2];
		const scale = token[1] ? 0.75 : 1;
		for (const character of content) {
			if (character === '\u200b' || character === '\u200e') continue;
			width += (HELVETICA_WIDTHS[character] ?? 556) / 1000 * fontSize * scale;
		}
	}
	return width;
}

function correlationLegendLayout(series, width) {
	if (!series.length) return null;
	const maxRowWidth = width - 40;
	const items = series.map((item, index) => {
		return {
			...item,
			color: COLORS[index % COLORS.length],
			labelWidth: estimatedTextWidth(item.name, CORRELATION_LEGEND_FONT_SIZE),
			width: CORRELATION_LEGEND_MARKER_SIZE + CORRELATION_LEGEND_ICON_LABEL_GAP + estimatedTextWidth(item.name, CORRELATION_LEGEND_FONT_SIZE),
		};
	});
	const rows = [];
	for (const item of items) {
		let row = rows.at(-1);
		const nextWidth = (row?.width ?? 0) + (row?.items.length ? CORRELATION_LEGEND_ITEM_GAP : 0) + item.width;
		if (!row || (nextWidth > maxRowWidth && row.items.length)) {
			row = { items: [], width: 0 };
			rows.push(row);
		}
		row.items.push(item);
		row.width += item.width + (row.items.length > 1 ? CORRELATION_LEGEND_ITEM_GAP : 0);
	}

	return { rows };
}

function correlationLegendMarkup(layout, width, outputHeight) {
	const lastBaseline = outputHeight - 18;
	const markup = `<g class="cli-correlation-legend" aria-label="Chart legend">${layout.rows.map((row, rowIndex) => {
		let x = (width - row.width) / 2;
		const baseline = lastBaseline - (layout.rows.length - 1 - rowIndex) * CORRELATION_LEGEND_ROW_HEIGHT;
		return row.items.map((item) => {
			const markerY = baseline - 13;
			const label = escapeSvgText(item.name).replace(/\{([^{}]+)\}/g, '<tspan baseline-shift="sub" font-size="75%">$1</tspan>');
			const group = `<g class="cli-correlation-legend-series"><circle cx="${x + CORRELATION_LEGEND_MARKER_SIZE / 2}" cy="${markerY + CORRELATION_LEGEND_MARKER_SIZE / 2}" r="${CORRELATION_LEGEND_MARKER_SIZE / 2}" fill="${item.color}"/><text x="${x + CORRELATION_LEGEND_MARKER_SIZE + CORRELATION_LEGEND_ICON_LABEL_GAP}" y="${baseline}" dominant-baseline="auto" font-size="${CORRELATION_LEGEND_FONT_SIZE}px" font-family="IBM Plex Sans, sans-serif" font-weight="400" fill="#373d3f" xml:space="preserve">${label}</text></g>`;
			x += item.width + CORRELATION_LEGEND_ITEM_GAP;
			return group;
		}).join('');
	}).join('')}</g>`;
	return markup;
}

function addCorrelationLegend(svg, layout, width = CORRELATION_WIDTH, height = CORRELATION_HEIGHT) {
	if (!layout) return svg;
	const markup = correlationLegendMarkup(layout, width, height);
	return svg.replace(/(<svg\b[^>]*\bheight=")[^"]+("[^>]*>)/, `$1${height}$2`).replace('</svg>', `${markup}</svg>`);
}

export async function renderTypingHistogramChart({ histogram, organism, schemaLength, sGap, pairKind = 'patient', maxDistance = MAX_DISTANCE, logarithmic = false, width = HISTOGRAM_WIDTH, height = HISTOGRAM_HEIGHT }) {
	const histogramSeries = [{
		name: pairKind === 'sample' ? 'Sample pairs' : 'Patient pairs',
		data: histogram.filter(({ x }) => x <= maxDistance).map(({ x, total }) => ({ x, y: total })),
	}];
	const subtitle = sGap === undefined ? `T{len} = ${schemaLength}` : `s{gap} = ${sGap}${subtitleSpace()}T{len} = ${schemaLength}`;
	return applyChartSubscripts(await renderSvg(baseOptions({
		title: organism,
		subtitle,
		series: histogramSeries,
		kind: 'histogram',
		pairKind,
		maxDistance,
		logarithmic,
	}), width, height));
}

export async function renderCorrelationChart({ organism, subtitle, correlation, tolerance = 0, maxDistance = MAX_DISTANCE, yMax = 100, width = CORRELATION_WIDTH, height = CORRELATION_HEIGHT, thresholdMarker, cutoffLines }) {
	const series = contactChartSeries(correlation, tolerance, maxDistance);
	const legendLayout = correlationLegendLayout(series, width);
	const legendHeight = legendLayout
		? CORRELATION_LEGEND_GAP + (legendLayout.rows.length - 1) * CORRELATION_LEGEND_ROW_HEIGHT
		: 0;
	const plotHeight = height - legendHeight;
	const chartSvg = applyChartSubscripts(await renderSvg(correlationOptions({
		title: organism,
		series,
		subtitle,
		maxDistance,
		yMax,
		thresholdMarker,
		cutoffLines,
	}), width, plotHeight));
	return addCorrelationLegend(chartSvg, legendLayout, width, height);
}

export async function renderCorrelationCharts(result, renderers = {}) {
	const options = correlationChartOptions(result);
	const histogram = await (renderers.histogram ?? renderTypingHistogramChart)(options.histogram);
	const correlation = await (renderers.correlation ?? renderCorrelationChart)(options.correlation);
	return { histogram, correlation };
}

export async function renderThresholdChart(result, renderCorrelation = renderCorrelationChart) {
	return renderCorrelation(thresholdChartOptions(result));
}
