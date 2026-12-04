import { expect, test } from 'bun:test';
import { renderCorrelationChart, renderCorrelationCharts, renderThresholdChart, renderTypingHistogramChart } from '../../lib/charts/render.js';
import { thresholdChartOptions } from '../../lib/charts/options.js';

function chartResult(columns = ['total', 'c_hop_0', 'c_hop_1', 'c_hop_2']) {
	return {
		histogram: [{ x: 1, total: 2 }],
		correlation: {
			columns,
			rows: [{ distance: 1, total: 2, c_hop_0: 1, c_hop_1: 1, c_hop_2: 0 }],
		},
		parameters: { 's-gap': 365, 'c-gap': -7, 'c-loc': ['clinic', 'ward', 'room'], 't-tol': 5 },
		summary: { organism: 'Fixture', schemaLength: 5 },
	};
}

function thresholdResult() {
	const result = chartResult();
	return {
		chart: { correlation: result.correlation, parameters: { ...result.parameters, 'c-loc': 'clinic,ward,room' } },
		summary: { organism: 'Fixture', minimumPairs: 20, medianFactor: 2, madFactor: 5 },
		thresholds: { xMED: [], MEDxMAD: [] },
	};
}

test('threshold chart uses canonical correlation parameters and distinguishes zero from missing data', () => {
	const result = thresholdResult();
	result.chart.parameters = { 's-gap': 0, 'c-gap': -7, 'c-loc': 'CWR', 't-tol': 0 };
	const options = thresholdChartOptions(result);
	expect(options.subtitle).toContain('S{gap} = 0');
	expect(options.subtitle).toContain('C{gap} = -7');
	expect(options.subtitle).toContain('C{loc} = CWR');
	expect(options.tolerance).toBe(0);
	result.chart.parameters = {};
	const missing = thresholdChartOptions(result);
	expect(missing.subtitle).toContain('S{gap} = unknown');
	expect(missing.subtitle).toContain('C{loc} = unknown');
	expect(missing.tolerance).toBe('unknown');
});

function attribute(tag, name) {
	return tag.match(new RegExp(`\\b${name}="([\\d.-]+)`))[1];
}

function textElement(svg, className) {
	return svg.match(new RegExp(`<text\\b[^>]*class="[^"]*${className}[^"]*"[^>]*>`))[0];
}

function svgTextWidth(text, fontSize = 12) {
	const widths = { ' ': 278, '=': 584, '0': 556, '1': 556, '5': 556, c: 500, h: 556, o: 556, p: 556, t: 278, l: 222, g: 556 };
	let width = 0;
	for (const token of text.matchAll(/\{([^{}]+)\}|([\s\S])/g)) {
		const content = token[1] ?? token[2];
		const scale = token[1] ? 0.75 : 1;
		for (const character of content) {
			if (character === '\u200b' || character === '\u200e') continue;
			width += (widths[character] ?? 556) / 1000 * fontSize * scale;
		}
	}
	return width;
}

function chartSpace(length) { return Array.from({ length }, () => '\u200e').join(' '); }

function legendItems(svg) {
	return [...svg.matchAll(/<g class="cli-correlation-legend-series"><circle cx="([\d.]+)" cy="[\d.]+" r="([\d.]+)" fill="([^"]+)"\/><text x="([\d.]+)" y="([\d.]+)"[^>]*>([\s\S]*?)<\/text><\/g>/g)].map((match) => ({
		left: Number(match[1]) - Number(match[2]),
		color: match[3],
		textX: Number(match[4]),
		baseline: Number(match[5]),
		label: match[6].replace(/<[^>]+>/g, ''),
	}));
}

test('CLI correlation SVG includes a portable SVG legend with matching series labels and colors', async () => {
	const { correlation, histogram } = await renderCorrelationCharts(chartResult());

	expect(correlation.match(/<svg\b/g)).toHaveLength(1);
	expect(correlation.match(/<\/svg>/g)).toHaveLength(1);
	expect(correlation.indexOf('</svg>')).toBe(correlation.length - '</svg>'.length);
	expect(correlation).not.toMatch(/<foreignObject\b|<div\b|<span\b/i);
	expect(histogram).not.toMatch(/<foreignObject\b|<div\b|<span\b/i);
	expect(correlation).toContain('width="1200"');
	expect(correlation).toContain('height="800"');
	expect(correlation).toContain('class="cli-correlation-legend"');
	expect(correlation).toContain('baseline-shift="sub" font-size="75%">hop</tspan> = 0');
	expect(correlation).toContain('baseline-shift="sub" font-size="75%">tol</tspan> = 5');
	expect(correlation).toContain('fill="#6495ED"');
	expect(correlation).toContain('fill="#90EE90"');
	expect(correlation).toContain('r="8" fill="#6495ED"');
	expect(correlation).toContain('cgMLST distance');
	expect(textElement(correlation, 'apexcharts-title-text')).toContain('font-size="20px"');
	expect(textElement(correlation, 'apexcharts-title-text')).toContain('font-weight="100"');
	expect(textElement(correlation, 'apexcharts-subtitle-text')).toContain('font-size="15px"');
	expect(textElement(correlation, 'apexcharts-subtitle-text')).toContain('font-weight="100"');
	expect(textElement(correlation, 'xaxis-title-text')).toContain('font-size="14px"');
	expect(textElement(correlation, 'xaxis-title-text')).toContain('font-weight="100"');
	expect(textElement(correlation, 'yaxis-title-text')).toContain('font-size="14px"');
	expect(textElement(correlation, 'yaxis-title-text')).toContain('font-weight="100"');
	expect(textElement(correlation, 'yaxis-label')).toContain('font-size="11px"');
	expect(textElement(correlation, 'yaxis-label')).toContain('font-weight="400"');
	expect(textElement(correlation, 'xaxis-label')).toContain('font-size="12px"');
	expect(textElement(correlation, 'xaxis-label')).toContain('font-weight="400"');
	expect(correlation).toContain('font-size="12px" font-family="IBM Plex Sans, sans-serif" font-weight="400"');
	const xTitle = correlation.match(/<text\b[^>]*class="[^"]*xaxis-title-text[^"]*"[^>]*>/)[0];
	const xTitleY = Number(attribute(xTitle, 'y'));
	const legendBaseline = Number(correlation.match(/class="cli-correlation-legend-series"><circle[^>]*\/><text[^>]*\by="([\d.]+)/)[1]);
	expect(legendBaseline - xTitleY).toBeGreaterThan(80);

	const yAxisX = Number(correlation.match(/<g class="apexcharts-yaxis"[^>]*transform="translate\(([\d.-]+)/)[1]);
	const yTitle = correlation.match(/<text\b[^>]*class="[^"]*yaxis-title-text[^"]*"[^>]*>/)[0];
	const yTitlePivotX = Number(yTitle.match(/transform="rotate\(-90 ([\d.-]+)/)[1]);
	const yTick = correlation.match(/<text\b[^>]*class="[^"]*yaxis-label [^"]*"[^>]*>/)[0];
	const yTickAnchorX = Number(attribute(yTick, 'x'));
	expect(yAxisX + yTitlePivotX).toBeLessThan(yAxisX + yTickAnchorX - 25);

	const entries = legendItems(correlation);
	const names = [
		`c{hop} = 0 ${chartSpace(5)}${chartSpace(5)}`,
		`c{hop} = 1 ${chartSpace(5)}t{tol} = 5 ${chartSpace(5)}${chartSpace(5)}`,
		`c{hop} = 2 ${chartSpace(5)}t{tol} = 5 ${chartSpace(5)}${chartSpace(5)}`,
	];
	const gaps = entries.slice(0, -1).map((entry, index) => entries[index + 1].left - entry.textX - svgTextWidth(names[index]));
	expect(gaps[0]).toBeCloseTo(gaps[1], 1);
	const right = entries[2].textX + svgTextWidth(names[2]);
	expect((entries[0].left + right) / 2).toBeCloseTo(600, 1);
});

test('CLI histogram SVG formats parameters and separates the y-axis title from tick labels', async () => {
	const { histogram } = await renderCorrelationCharts(chartResult());
	const subtitle = histogram.match(/<text\b[^>]*class="apexcharts-subtitle-text"[^>]*>([\s\S]*?)<\/text>/)[1];

	expect(histogram).toContain('width="1200"');
	expect(histogram).toContain('height="800"');
	expect(textElement(histogram, 'apexcharts-title-text')).toContain('font-size="20px"');
	expect(textElement(histogram, 'apexcharts-title-text')).toContain('font-weight="100"');
	expect(textElement(histogram, 'apexcharts-subtitle-text')).toContain('font-size="15px"');
	expect(textElement(histogram, 'apexcharts-subtitle-text')).toContain('font-weight="100"');
	expect(textElement(histogram, 'xaxis-title-text')).toContain('font-weight="100"');
	expect(textElement(histogram, 'xaxis-label')).toContain('font-size="12px"');
	expect(textElement(histogram, 'xaxis-label')).toContain('font-weight="400"');
	expect(textElement(histogram, 'yaxis-title-text')).toContain('font-weight="100"');
	expect(textElement(histogram, 'yaxis-label')).toContain('font-size="11px"');
	expect(textElement(histogram, 'yaxis-label')).toContain('font-weight="400"');
	expect(subtitle).toContain('s<tspan dy="4" font-size="0.75em">gap</tspan>');
	expect(subtitle).toContain('= 365');
	expect(subtitle).toContain('T<tspan dy="4" font-size="0.75em">len</tspan>');
	expect(subtitle).toContain('= 5');
	expect(subtitle).not.toContain('Typing pairs');
	expect(histogram.match(/<svg\b[^>]*\baria-label="([^"]*)"/)[1]).toContain('s_gap = 365');
	expect(histogram.match(/<svg\b[^>]*\baria-label="([^"]*)"/)[1]).not.toContain('{');

	const yTitle = histogram.match(/<text\b[^>]*class="[^"]*yaxis-title-text[^\"]*"[^>]*>/)[0];
	const yTitlePivotX = Number(yTitle.match(/transform="rotate\(-90 ([\d.-]+)/)[1]);
	const yTick = histogram.match(/<text\b[^>]*class="[^"]*yaxis-label [^"]*"[^>]*>/)[0];
	const yTickAnchorX = Number(yTick.match(/\bx="([\d.-]+)/)[1]);
	expect(yTickAnchorX - yTitlePivotX).toBeGreaterThanOrEqual(40);
});

test('CLI threshold SVG matches the 1200 by 800 chart style and renders a parameterized legend', async () => {
	const threshold = await renderThresholdChart(thresholdResult());
	const subtitle = threshold.match(/<text\b[^>]*class="apexcharts-subtitle-text"[^>]*>([\s\S]*?)<\/text>/)[1];

	expect(threshold).toContain('width="1200"');
	expect(threshold).toContain('height="800"');
	expect(textElement(threshold, 'apexcharts-title-text')).toContain('font-size="20px"');
	expect(textElement(threshold, 'apexcharts-title-text')).toContain('font-weight="100"');
	expect(textElement(threshold, 'apexcharts-subtitle-text')).toContain('font-size="15px"');
	expect(textElement(threshold, 'apexcharts-subtitle-text')).toContain('font-weight="100"');
	expect(textElement(threshold, 'xaxis-title-text')).toContain('font-size="14px"');
	expect(textElement(threshold, 'xaxis-title-text')).toContain('font-weight="100"');
	expect(textElement(threshold, 'yaxis-title-text')).toContain('font-weight="100"');
	expect(textElement(threshold, 'yaxis-label')).toContain('font-size="11px"');
	expect(textElement(threshold, 'yaxis-label')).toContain('font-weight="400"');
	expect(subtitle).toContain('S<tspan dy="4" font-size="0.75em">gap</tspan>');
	expect(subtitle).toContain('C<tspan dy="4" font-size="0.75em">gap</tspan>');
	expect(subtitle).toContain('C<tspan dy="4" font-size="0.75em">loc</tspan>');
	expect(subtitle).toContain('S<tspan dy="4" font-size="0.75em">min</tspan>');
	expect(subtitle).toContain('F<tspan dy="4" font-size="0.75em">med</tspan>');
	expect(subtitle).toContain('F<tspan dy="4" font-size="0.75em">mad</tspan>');
	expect(subtitle).toContain('= 365');
	expect(subtitle).toContain('= -7');
	expect(subtitle).toContain('= CWR');
	expect(subtitle).toContain('= 20');
	expect(subtitle).toContain('= 2');
	expect(subtitle).toContain('= 5');
	expect(subtitle.indexOf('S<tspan dy="4" font-size="0.75em">min</tspan>')).toBeGreaterThan(subtitle.indexOf('C<tspan dy="4" font-size="0.75em">loc</tspan>'));
	expect(subtitle).not.toContain('clinic,ward,room');
	expect(subtitle).not.toContain('Typing pairs');
	expect(threshold).toContain('baseline-shift="sub" font-size="75%">hop</tspan> = 0');
	expect(threshold).toContain('baseline-shift="sub" font-size="75%">tol</tspan> = 5');
	expect(threshold).toContain('class="cli-correlation-legend"');
	expect(threshold.match(/class="cli-correlation-legend-series"/g)).toHaveLength(3);
});

test('CLI correlation SVG omits an empty legend when there are no hop series', async () => {
	const { correlation } = await renderCorrelationCharts(chartResult(['total']));

	expect(correlation).not.toContain('cli-correlation-legend');
	expect(correlation).toContain('width="1200"');
	expect(correlation).toContain('height="800"');
	expect(correlation.match(/<svg\b/g)).toHaveLength(1);
	expect(correlation.match(/<\/svg>/g)).toHaveLength(1);
});

test('CLI correlation SVG wraps long legends onto additional rows with canvas space', async () => {
	const columns = ['total', ...Array.from({ length: 12 }, (_, index) => `c_hop_${index}`)];
	const { correlation } = await renderCorrelationCharts({
		...chartResult(columns),
		parameters: { ...chartResult().parameters, 't-tol': '50'.repeat(12) },
	});

	expect(correlation.match(/class="cli-correlation-legend-series"/g)).toHaveLength(12);
	expect(correlation.match(/<circle\b/g)).toHaveLength(12);
	expect(correlation).toContain('width="1200"');
	expect(correlation).toContain('height="800"');
	expect(correlation).not.toMatch(/<foreignObject\b|<div\b|<span\b/i);
});

test('shared SVG renderers apply web chart distance, height, and logarithmic settings', async () => {
	const correlation = await renderCorrelationChart({
		organism: 'Fixture',
		subtitle: 's{gap} = 5',
		correlation: {
			columns: ['total', 'c_hop_0'],
			rows: [0, 1, 2, 3].map((distance) => ({ distance, total: 2, c_hop_0: distance })),
		},
		maxDistance: 2,
		yMax: 60,
	});
	const xLabels = [...correlation.matchAll(/<text\b[^>]*class="[^"]*xaxis-label[^\"]*"[^>]*>([\s\S]*?)<\/text>/g)]
		.map((match) => Number(match[1].replace(/<[^>]+>/g, '')));
	const yLabels = [...correlation.matchAll(/<text\b[^>]*class="[^"]*yaxis-label[^\"]*"[^>]*>([\s\S]*?)<\/text>/g)]
		.map((match) => Number(match[1].replace(/<[^>]+>/g, '').replace('%', '')));
	const histogram = await renderTypingHistogramChart({
		histogram: [{ x: 0, total: 4 }, { x: 1, total: 2 }, { x: 2, total: 1 }],
		organism: 'Fixture', schemaLength: 2, maxDistance: 1, logarithmic: true,
	});

	expect(correlation).toContain('<svg');
	expect(correlation).not.toMatch(/<foreignObject\b|<div\b|<span\b/i);
	expect(Math.max(...xLabels)).toBeLessThanOrEqual(2);
	expect(Math.max(...yLabels)).toBe(60);
	expect(histogram).toContain('width="1200"');
	const xAxisGroup = histogram.match(/<g class="apexcharts-xaxis"[\s\S]*?<\/g>/)?.[0] ?? '';
	expect(xAxisGroup).not.toContain('<tspan>2</tspan>');
});
