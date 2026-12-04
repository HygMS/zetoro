import { calculateCorrelation } from '../correlation/engine.js';
import { correlationChartOptions, preparationHistogramChartOptions, thresholdChartOptions } from '../charts/options.js';
import { runPreparationPipeline } from '../preparation/pipeline.js';
import { serializePreparationTableFiles } from '../preparation/matrices.js';
import { serializeTypingHealthTables } from '../preparation/typing-health.js';
import { parsePreparationSource, parseThresholdSource } from '../tables/analysis-sources.js';
import {
	histogramFromCounts,
	parseTableBundle,
	renamePreparationArchiveFiles,
	serializeKeyValueTable,
	serializeStatisticsTable,
	serializeTableArchive,
	serializeTableFiles,
	serializeTypingHistogram,
} from '../tables/tables.js';
import { calculateThresholds } from '../thresholds/engine.js';

function makeArtifacts(files, charts) {
	return { files, charts, archive: serializeTableArchive({ ...files, ...charts }) };
}

async function renderWithAdapter(renderers, name, options) {
	if (renderers[name]) return renderers[name](options);
	const charts = await import('../charts/render.js');
	if (name === 'histogram') return charts.renderTypingHistogramChart(options);
	return charts.renderCorrelationChart(options);
}

function preparationParameterValues(settings) {
	return Object.fromEntries(Object.entries(settings).filter(([key]) => key !== 'germ-name' && key !== 'distance-weight-overrides'));
}

const PREPARATION_PARAMETER_STATISTIC_KEYS = new Set([
	'typing_rows_threshold',
	'typing_columns_threshold',
	'clinic_required',
	'ward_required',
	'room_required',
	'pseudonymization_enabled',
]);

function serializePreparationStatistics(values) {
	const entries = Object.entries(values)
		.filter(([key]) => !key.startsWith('stage_') && !PREPARATION_PARAMETER_STATISTIC_KEYS.has(key))
		.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
	return serializeStatisticsTable(Object.fromEntries(entries));
}

export function buildPreparationArtifacts({ tableFiles, parameters, statistics, histogram, histogramSvg, typingHealthTables = {} }) {
	const tables = Object.fromEntries(Object.entries(tableFiles).filter(([name]) => name !== 'parameters' && name !== 'statistics' && name !== 'typing.histogram' && name !== 'typing.histogram.svg'));
	if (typeof histogram === 'string') tables['typing.histogram'] = histogram;
	if (typeof parameters === 'string') tables.parameters = parameters;
	if (typeof statistics === 'string') tables.statistics = statistics;
	Object.assign(tables, typingHealthTables);
	const charts = typeof histogramSvg === 'string' && histogramSvg ? { 'typing.histogram.svg': histogramSvg } : {};
	return makeArtifacts(renamePreparationArchiveFiles(tables), charts);
}

export async function runPreparationWorkflow({ typingRows, locationRows, settings = {}, onProgress, onResultsStart, renderers = {} }) {
	const { bundle, summary, statistics, typingHistogram, filteredLists, typingHealth } = await runPreparationPipeline(typingRows, locationRows, settings, onProgress);
	const typingHealthTables = serializeTypingHealthTables(typingHealth);
	onResultsStart?.();
	const storedTableFiles = await serializePreparationTableFiles(bundle, onProgress);
	const histogram = histogramFromCounts(typingHistogram, summary.alleleColumns);
	const organism = settings['germ-name'] || 'unknown germ';
	const histogramOptions = preparationHistogramChartOptions({ histogram, organism, schemaLength: summary.alleleColumns });
	const histogramSvg = await renderWithAdapter(renderers, 'histogram', histogramOptions);
	const parameterTable = serializeKeyValueTable('parameters', preparationParameterValues(settings));
	const statisticsTable = serializePreparationStatistics(statistics);
	const artifacts = buildPreparationArtifacts({
		tableFiles: storedTableFiles,
		parameters: parameterTable,
		statistics: statisticsTable,
		histogram: serializeTypingHistogram(histogram),
		histogramSvg,
		typingHealthTables,
	});
	return {
		result: { summary, statistics, histogram, organism },
		filteredLists,
		...artifacts,
		storedFiles: {
			...storedTableFiles,
			parameters: parameterTable,
			statistics: statisticsTable,
			'typing.histogram': serializeTypingHistogram(histogram),
			'typing.histogram.svg': histogramSvg,
			...typingHealthTables,
		},
	};
}

function validateCorrelationTables(input) {
	for (const table of ['dateMatrix', 'typingMatrix', 'clinic', 'ward', 'room', 'sequencePatientMap']) {
		if (!input[table].columns.length || !Object.keys(input[table].rows).length) {
			throw new Error(`Correlation source table “${table}” is empty.`);
		}
	}
}

export async function runCorrelationWorkflow({ source, settings, onProgress, onSourceLoaded, onResultsStart, renderers = {}, includePairsJSON = false, pairDistanceLimit, intermediates }) {
	const input = await parsePreparationSource(source, 'Correlation source');
	validateCorrelationTables(input);
	onSourceLoaded?.(input);
	const result = calculateCorrelation(input, settings, onProgress, { includeIntermediateMatrices: true, includePairsJSON, pairDistanceLimit, intermediates });
	onResultsStart?.();
	const resultTables = parseTableBundle(result.correlationTSV, 'Correlation result');
	const files = {
		...serializeTableFiles({ correlation: resultTables.correlation }),
		'typing.histogram': result.histogramTSV,
		'typing.matrix': result.typingMatrixTSV,
		'location.matrix': result.locationMatrixTSV,
		parameters: serializeKeyValueTable('parameters', result.parameters),
		statistics: serializeStatisticsTable(result.statistics),
	};
	const chartOptions = correlationChartOptions(result);
	const charts = {
		'typing.histogram.svg': await renderWithAdapter(renderers, 'histogram', chartOptions.histogram),
		'correlation.svg': await renderWithAdapter(renderers, 'correlation', chartOptions.correlation),
	};
	const storedFiles = {
		...serializeTableFiles(resultTables),
		parameters: files.parameters,
		statistics: files.statistics,
	};
	return {
		result,
		input,
		...makeArtifacts(files, charts),
		storedFiles,
	};
}

export async function runThresholdWorkflow({ source, settings, sourceLabel = 'Threshold source', onSourceLoaded, onCalculationComplete, onChartsReady, onProgress, renderers = {} }) {
	const tables = await parseThresholdSource(source, sourceLabel);
	onSourceLoaded?.(tables);
	const result = calculateThresholds(tables, settings, onProgress);
	onCalculationComplete?.(result);
	const resultTables = parseTableBundle(result.thresholdsTSV, 'Threshold result');
	const files = {
		...serializeTableFiles({ xMED: resultTables.xMED, MEDxMAD: resultTables.MEDxMAD }),
		parameters: serializeKeyValueTable('parameters', {
			's-min': settings['s-min'],
			'f-med': settings['f-med'],
			'f-mad': settings['f-mad'],
		}),
		statistics: serializeStatisticsTable(result.statistics),
	};
	const charts = { 'thresholds.svg': await renderWithAdapter(renderers, 'correlation', thresholdChartOptions(result)) };
	onChartsReady?.(result);
	return { result, ...makeArtifacts(files, charts) };
}
