import {
	contactPathHeader, contactSeries, createAnalysisRunner, downloadChart, drawOne, formatted, metric, renderMetrics, renderTable, subtitleSpace,
} from '../shared/analysis.js?v=15';
import { refreshLocalSourcesAvailable } from '../shared/settings.js?v=5';

const MATRIX_STAGES = new Set(['typingMatrix', 'locationMatrix']);
let matrixProgressEntries = new Map();
let completedStages = new Set();
let totalStages = 5;

function startCorrelationRun(panel) {
	const runView = panel.querySelector('[data-correlation-run]');
	panel.querySelector('[data-correlation-run-log]').replaceChildren();
	matrixProgressEntries = new Map();
	completedStages = new Set();
	totalStages = 5;
	panel.querySelector('[data-correlation-run-count]').textContent = `0 of ${totalStages} steps complete`;
	panel.querySelector('[data-result-status]').textContent = 'Loading correlation source';
	runView.hidden = false;
}

function updateCompletedCount(panel) {
	panel.querySelector('[data-correlation-run-count]').textContent = `${completedStages.size} of ${totalStages} steps complete`;
}

function appendCorrelationRunEntry(panel, title, detail) {
	const entry = document.createElement('li');
	entry.className = 'run-log-entry';
	const marker = document.createElement('span');
	marker.className = 'run-log-marker';
	marker.setAttribute('aria-hidden', 'true');
	marker.textContent = '✓';
	const copy = document.createElement('div');
	copy.className = 'run-log-copy';
	const heading = document.createElement('strong');
	heading.textContent = title;
	const summary = document.createElement('p');
	summary.textContent = detail;
	copy.append(heading, summary);
	entry.append(marker, copy);
	const log = panel.querySelector('[data-correlation-run-log]');
	log.append(entry);
	entry.scrollIntoView?.({ block: 'nearest' });
}

function startMatrixProgressEntry(panel, message) {
	const entry = document.createElement('li');
	entry.className = 'run-log-entry is-progress';
	entry.dataset.stage = message.stage;
	const marker = document.createElement('span');
	marker.className = 'run-log-marker';
	marker.setAttribute('aria-hidden', 'true');
	marker.textContent = '…';
	const copy = document.createElement('div');
	copy.className = 'run-log-copy';
	const heading = document.createElement('strong');
	heading.textContent = message.label || 'Building matrix';
	const summary = document.createElement('p');
	summary.textContent = message.detail || 'Starting matrix calculation.';
	const progressLine = document.createElement('div');
	progressLine.className = 'run-log-progress';
	const bar = document.createElement('progress');
	bar.max = 100;
	bar.value = 0;
	bar.setAttribute('aria-label', `${heading.textContent} progress`);
	const percent = document.createElement('span');
	percent.textContent = '0%';
	progressLine.append(bar, percent);
	copy.append(heading, summary, progressLine);
	entry.append(marker, copy);
	panel.querySelector('[data-correlation-run-log]').append(entry);
	matrixProgressEntries.set(message.stage, { entry, marker, summary, bar, percent });
	entry.scrollIntoView?.({ block: 'nearest' });
}

function updateMatrixProgress(panel, message, complete = false) {
	let item = matrixProgressEntries.get(message.stage);
	if (!item) {
		startMatrixProgressEntry(panel, message);
		item = matrixProgressEntries.get(message.stage);
	}
	const value = complete ? 100 : Math.max(0, Math.min(100, Number(message.percent) || 0));
	item.bar.value = value;
	item.percent.textContent = `${value}%`;
	if (complete) {
		item.entry.classList.remove('is-progress');
		item.entry.classList.add('is-complete');
		item.marker.textContent = '✓';
		item.summary.textContent = message.message || item.summary.textContent;
		completedStages.add(message.stage);
		updateCompletedCount(panel);
	} else if (message.type === 'stage-progress') {
		item.summary.textContent = Number.isFinite(message.current) && Number.isFinite(message.total)
			? `${formatted(message.current)} of ${formatted(message.total)} pairs processed.`
			: (message.detail || item.summary.textContent);
	}
}

function updateCorrelationRun(panel, message) {
	if (Number.isFinite(message.totalSteps)) totalStages = message.totalSteps;
	if (message.type === 'stage-start') {
		if (MATRIX_STAGES.has(message.stage)) updateMatrixProgress(panel, message);
		panel.querySelector('[data-result-status]').textContent = message.label || 'Correlation is running';
		return;
	}
	if (message.type !== 'stage-complete') {
		if (message.type === 'stage-progress' && MATRIX_STAGES.has(message.stage)) updateMatrixProgress(panel, message);
		if (message.type === 'stage-progress' && message.label) panel.querySelector('[data-result-status]').textContent = message.label;
		return;
	}

	const stats = message.stats ?? {};
	let detail = message.message || '';
	if (message.stage === 'loadData' && Number.isFinite(stats.sampleProfiles)) {
		detail = `${formatted(stats.sampleProfiles)} sample profiles · ${formatted(stats.possibleSamplePairs)} possible sample pairs`;
	} else if (message.stage === 'typingMatrix' && Number.isFinite(stats.samplePairsScanned)) {
		detail = `${formatted(stats.samplePairsScanned)} sample pairs scanned · ${formatted(stats.matchedPatientPairs)} patient pairs retained after s-gap`;
	} else if (message.stage === 'locationMatrix' && Number.isFinite(stats.locationPairsScanned)) {
		detail = `${formatted(stats.locationPairsScanned)} location pairs scanned · ${formatted(stats.locationPairs)} pairs retained after c-gap`;
	} else if (message.stage === 'correlate' && Number.isFinite(stats.patientPairsCompared)) {
		detail = `${formatted(stats.patientPairsCompared)} patient pairs compared · ${formatted(stats.qualifyingContactPairs)} qualifying contact pairs`;
	} else if (message.stage === 'saveResults') {
		detail = 'Correlation results saved for the Thresholds step.';
	}
	if (MATRIX_STAGES.has(message.stage)) updateMatrixProgress(panel, { ...message, message: detail }, true);
	else {
		appendCorrelationRunEntry(panel, message.label || 'Processing step complete', detail);
		completedStages.add(message.stage);
		updateCompletedCount(panel);
	}
	panel.querySelector('[data-result-status]').textContent = message.label || 'Correlation is running';
}

function finishCorrelationRun(panel) {
	panel.querySelector('[data-correlation-run]').hidden = true;
}

function gapDetail(symbol, value) {
	const detail = document.createDocumentFragment();
	const subscript = document.createElement('sub');
	subscript.textContent = 'gap';
	detail.append('for ', symbol, subscript, ` = ${value}`);
	return detail;
}

function displayCorrelation(panel, result) {
	const summary = result.summary;
	renderMetrics(panel.querySelector('[data-result-metrics]'), [
		metric('Typing Pairs', `${formatted(summary.possibleSamplePairs)} → ${formatted(summary.samplePairsWithinGap)}`, gapDetail('s', result.parameters?.['s-gap'] ?? 0)),
		metric('Typing Patient Pairs', `${formatted(summary.samplePairsWithinGap)} → ${formatted(summary.pairs)}`, 'after combining patients'),
		metric('Contact Pairs', `${formatted(summary.contactPairsBeforeGap)} → ${formatted(summary.contactPairsAfterGap)}`, gapDetail('c', result.parameters?.['c-gap'] ?? 0)),
	]);
	const rows = result.correlation.rows.map(({ distance, ...values }) => [distance, ...result.correlation.columns.map((column) => values[column])]);
	const headers = ['Typing distance', ...result.correlation.columns.map((column) => column === 'total' ? 'All pairs' : contactPathHeader(column.slice('c_hop_'.length)))];
	const tableContainer = panel.querySelector('[data-result-table]');
	tableContainer.replaceChildren();
	renderTable(tableContainer, 'Correlation counts', headers, rows, { showTitle: false });
	const exportHeaders = ['Typing distance', ...result.correlation.columns.map((column) => column === 'total' ? 'All pairs' : `c_hop=${column.slice('c_hop_'.length)}`)];
	panel.querySelector('[data-download-correlation-counts]').onclick = () => {
		const tsv = [exportHeaders, ...rows].map((row) => row.map((value) => value == null ? '' : String(value)).join('\t')).join('\n') + '\n';
		downloadChart('correlation-counts.tsv', new Blob([tsv], { type: 'text/tab-separated-values;charset=utf-8' }));
	};
	panel.querySelector('[data-result-status]').textContent = `${summary.organism} · ${formatted(summary.pairs)} patient ${summary.pairs === 1 ? 'pair' : 'pairs'} analyzed`;
}

function drawCorrelation(panel, result) {
	const metadata = {
		mainTitle: result.summary.organism,
		subTitle: `s{gap} = ${result.parameters?.['s-gap'] ?? 0}${subtitleSpace()}c{gap} = ${result.parameters?.['c-gap'] ?? 0}${subtitleSpace()}c{loc} = ${(result.parameters?.['c-loc'] ?? []).map((level) => level[0]?.toUpperCase()).join('')}`,
		parameters: { 't-tol': result.parameters?.['t-tol'] ?? 0 },
		correlation: result.correlation,
		maxDistance: result.summary.schemaLength,
		sGap: result.parameters?.['s-gap'] ?? 0,
	};
	const histogram = panel.querySelector('[data-result-chart="histogram"]');
	const connectivity = panel.querySelector('[data-result-chart="correlation"]');
	const histogramSeries = [{ name: 'patient pairs', data: result.histogram.map(({ x, total }) => ({ x, y: total })) }];
	return drawOne(histogram, 'histogram', {
		...metadata,
		subTitle: `s{gap} = ${result.parameters?.['s-gap'] ?? 0}${subtitleSpace()}T{len} = ${result.summary.schemaLength}`,
	}, histogramSeries, { limit: '100', scale: 'linear' }).then(() => drawOne(
		connectivity, 'correlation', metadata, contactSeries(result.correlation, metadata.parameters), { width: '100', height: '100' },
	));
}

export function initializeCorrelation() {
	createAnalysisRunner({
		step: 'correlation',
		buttonSelector: '[data-run-correlation]',
		workerUrl: new URL('../lib/correlation-worker.js', import.meta.url),
		settingNames: ['s-gap', 'c-gap', 'c-hop', 't-tol'],
		extraSettings(container) {
			const levels = [...container.querySelectorAll('[name="c-loc"]:checked')].map((input) => input.value);
			if (!levels.length) throw new Error('Select at least one contact location level.');
			return { 'c-loc': levels };
		},
		onRunStart: startCorrelationRun,
		onProgress: updateCorrelationRun,
		onResultReady: () => refreshLocalSourcesAvailable(),
		onRunComplete: finishCorrelationRun,
		renderResult: displayCorrelation,
		drawResult: drawCorrelation,
	});
}
