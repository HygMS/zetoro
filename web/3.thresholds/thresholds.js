import {
	contactPathHeader, contactSeries, createAnalysisRunner, drawOne, formatted, metric, renderMetrics, renderTable,
} from '../shared/analysis.js?v=15';
import { thresholdChartOptions } from '../../lib/charts/options.js?v=3';

function alleleCount(value) {
	return `${value} ${value === 1 ? 'allele' : 'alleles'}`;
}

export function jointThresholdDisplay(value, partialAgreement = null) {
	if (partialAgreement) {
		const { threshold, maxHop } = partialAgreement;
		const agreement = maxHop === 0
			? 'Both methods agree for direct contact only.'
			: `Both methods agree from direct contact through settings that allow up to ${maxHop} intermediary ${maxHop === 1 ? 'patient' : 'patients'}.`;
		return {
			value: `≤ ${alleleCount(threshold)}`,
			detail: `${agreement} Use this estimate to prioritize patient pairs only within that range of contact settings. Establishing transmission requires additional evidence.`,
		};
	}
	return Number.isFinite(value) && value >= 0
		? { value: `≤ ${alleleCount(value)}`, detail: 'Both methods agree across all contact settings shown. Use this estimate to prioritize patient pairs whose samples differ by this many alleles or fewer. Establishing transmission requires additional evidence.' }
		: { value: 'No agreed threshold', detail: 'The methods and contact settings shown do not yield a shared threshold. Review the individual estimates below to see where they differ before using genetic distance to prioritize pairs.' };
}

export function thresholdCellValue(value) {
	if (value === -1) return 'x';
	if (value === null) return 'Never drops below cutoff';
	return value;
}

function displayThresholds(panel, result) {
	const summary = result.summary;
	renderMetrics(panel.querySelector('[data-summary-metrics]'), [
		metric('Distances with enough pairs', formatted(summary.eligibleDistances), `At least ${formatted(summary.minimumPairs)} pairs per distance`),
		metric('Patient pairs at included distances', formatted(summary.totalTypingPairs), 'Across all included allele distances'),
		metric('Patient pairs at 0–20 alleles', formatted(summary.typingPairsTop20), 'At distances with enough pairs'),
	]);
	const tableContainer = panel.querySelector('[data-result-table]');
	tableContainer.replaceChildren();
	const fieldLabels = {
		median: 'Median connectivity',
		medianAbsoluteDeviation: 'MAD',
		cutOff: 'Connectivity cutoff',
		threshold: 'Threshold (alleles)',
	};
	for (const [title, rows, help] of [['Baseline-relative threshold', result.thresholds.xMED, 'baseline'], ['Hampel threshold', result.thresholds.MEDxMAD, 'hampel']]) {
		const fields = Object.keys(fieldLabels).filter((field) => rows.some((row) => Object.hasOwn(row, field)));
		const contactSettings = rows.map((row) => contactPathHeader(row.key.slice('c_hop_'.length)));
		renderTable(tableContainer, title, ['Metric', ...contactSettings], fields.map((field) => [fieldLabels[field], ...rows.map((row) => {
			const value = row[field];
			return field === 'threshold' ? thresholdCellValue(value) : value;
		})]));
		const block = tableContainer.lastElementChild;
		if (rows.some((row) => row.threshold === -1)) {
			const key = document.createElement('p');
			key.textContent = 'x means connectivity was already below the cutoff at the first distance with enough patient pairs.';
			block.append(key);
		}
		const heading = block.querySelector('h3');
		const headingRow = document.createElement('div');
		headingRow.className = 'chart-help-heading threshold-table-heading';
		heading.before(headingRow);
		headingRow.append(heading);
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'parameter-help-trigger';
		button.dataset.helpContent = `.${help}-threshold-help`;
		button.dataset.helpScope = '[data-analysis-output]';
		button.setAttribute('aria-haspopup', 'dialog');
		button.setAttribute('aria-expanded', 'false');
		button.setAttribute('aria-controls', 'parameter-help-dialog-thresholds-charts');
		button.setAttribute('aria-label', `Help for ${title.toLowerCase()}`);
		button.textContent = '?';
		headingRow.append(button);
	}
	const joint = jointThresholdDisplay(summary.jointThreshold, summary.partialAgreement);
	renderMetrics(panel.querySelector('[data-estimate-metrics]'), [
		Object.assign(metric('Estimated Threshold', joint.value, joint.detail), { className: `metric-card joint-threshold-card${summary.partialAgreement ? ' partial-agreed-threshold' : summary.jointThreshold === null ? ' no-agreed-threshold' : ''}` }),
	]);
	panel.querySelector('[data-result-status]').textContent = `${summary.organism} · threshold estimates calculated`;
	panel.querySelector('[data-result-badge]').textContent = 'COMPLETE';
}

function drawThresholds(panel, result) {
	const chartOptions = thresholdChartOptions(result);
	const metadata = {
		mainTitle: chartOptions.organism,
		subTitle: chartOptions.subtitle,
		parameters: { 't-tol': chartOptions.tolerance },
		thresholdMarker: chartOptions.thresholdMarker,
		cutoffLines: chartOptions.cutoffLines,
		correlation: chartOptions.correlation,
		maxDistance: result.chart.maxDistance ?? Math.max(...result.chart.distances, 0),
	};
	return drawOne(
		panel.querySelector('[data-result-chart]'), 'correlation', metadata,
		contactSeries(metadata.correlation, metadata.parameters), { width: '100', height: '100' },
	);
}

export function initializeThresholds(panel) {
	const runThresholds = createAnalysisRunner({
		step: 'thresholds',
		buttonSelector: '[data-run-thresholds]',
		workerUrl: new URL('../lib/thresholds-worker.js?v=7', import.meta.url),
		settingNames: ['s-min', 'f-med', 'f-mad'],
		onProgress(panel, message) {
			if (message.type === 'stage-start') {
				panel.querySelector('[data-result-status]').textContent = message.detail || message.label || 'Threshold calculation is running';
			} else if (message.type === 'stage-progress') {
				const label = message.label || 'Estimating thresholds';
				panel.querySelector('[data-result-status]').textContent = `${label} · ${message.percent ?? 0}%`;
			}
		},
		renderResult: displayThresholds,
		drawResult: drawThresholds,
	});
	const settings = panel.querySelector('[data-settings="thresholds"]');
	const syncStepButtons = (input) => {
		const value = Number(input.value);
		input.closest('.parameter-control-group')?.querySelectorAll('[data-step-adjust]').forEach((button) => {
			const delta = Number(button.dataset.stepAdjust);
			button.disabled = delta < 0 ? value <= Number(input.dataset.min) : value >= Number(input.dataset.max);
		});
	};
	settings.querySelectorAll('[data-numeric-control]').forEach((input) => {
		syncStepButtons(input);
		input.addEventListener('change', () => syncStepButtons(input));
	});
	settings.addEventListener('click', (event) => {
		const button = event.target.closest('[data-step-adjust]');
		if (!button) return;
		const input = button.closest('.parameter-control-group')?.querySelector('[data-numeric-control]');
		if (!input || input.value === '' || !/^\d+$/.test(input.value)) return;
		const min = Number(input.dataset.min);
		const max = Number(input.dataset.max);
		const value = Math.min(max, Math.max(min, Number(input.value) + Number(button.dataset.stepAdjust)));
		if (value === Number(input.value)) return;
		input.value = String(value);
		input.dispatchEvent(new Event('change', { bubbles: true }));
		void runThresholds();
	});
}
