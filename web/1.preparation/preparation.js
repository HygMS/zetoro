import { refreshLocalSourcesAvailable } from '../shared/settings.js?v=5';
import { drawOne, formatted, metric, relayChartRenderRequest, renderMetrics, renderTable } from '../shared/analysis.js?v=15';

let notify = () => {};
function showToast(message) { notify(message); }

let typingMatrixSummary = null;
let locationMatrixSummary = null;
let preparationGuide;
let preparationRun;
let preparationSummary;
let preparationSourceMetrics;
let preparationFilterTable;
let preparationTypingFilterMetrics;
let preparationLocationFilterMetrics;
let preparationPrivacyMetrics;
let preparationMatrixMetrics;
let typingHealthRows;
let typingHealthColumns;
let runProgress;
let runStep;
let runHeading;
let runPercent;
let downloadPreparedButton;
let continuePreparationButton;
let preparationStatus;
let preparationStatusProgress;
let preparationStatusComplete;
let preparationError;
let preparationHistogram;
let preparationHistogramChart;
let preparationWorker;
let activeRunId = null;
let activePrepareButton = null;
let pendingDownloadId = null;

function duration(value) {
	return value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(1)} s`;
}

function revealSummarySection(name) {
	preparationSummary.hidden = false;
	const section = preparationSummary.querySelector(`[data-preparation-summary-section="${name}"]`);
	if (section) section.hidden = false;
}

function renderSourceSummary(data) {
	renderMetrics(preparationSourceMetrics, [
		metric('Typing Source', formatted(data.typingRows), 'rows'),
		metric('Typing Range', formatted(data.typingAlleles), 'alleles'),
		metric('Location Source', formatted(data.locationRows), 'rows'),
	]);
	revealSummarySection('source');
}

function renderDateFilterSummary(data) {
	preparationFilterTable.replaceChildren();
	renderTable(preparationFilterTable, 'Date filter counts', ['Filter', 'typings', 'locations'], [
		['from', formatted(data.from?.removedTyping ?? 0), formatted(data.from?.removedLocations ?? 0)],
		['till', formatted(data.till?.removedTyping ?? 0), formatted(data.till?.removedLocations ?? 0)],
		['checks', formatted(data.checks?.removedTyping ?? 0), formatted(data.checks?.removedLocations ?? 0)],
	]);
	revealSummarySection('dateFilters');
}

function renderTypingFilterSummary(data) {
	renderMetrics(preparationTypingFilterMetrics, [
		metric('Typing Rows', data.rowThreshold > 0 ? formatted(data.rowsRemoved) : 'Not applied', data.rowThreshold > 0 ? `< ${formatted(data.rowThreshold)}% correct` : 'Typing filter'),
		metric('Typing Columns', data.columnThreshold > 0 ? formatted(data.columnsRemoved) : 'Not applied', data.columnThreshold > 0 ? `< ${formatted(data.columnThreshold)}% correct` : 'Typing filter'),
	]);
	revealSummarySection('typingFilters');
}

function renderLocationFilterSummary(data) {
	const locationFilterMetric = (label, value) => value.applied
		? metric(label, formatted(value.rowsRemoved), 'location rows')
		: metric(label, 'Not applied', 'Location filter');
	renderMetrics(preparationLocationFilterMetrics, [
		locationFilterMetric('Clinic Missing', data.clinic),
		locationFilterMetric('Ward Missing', data.ward),
		locationFilterMetric('Room Missing', data.room),
	]);
	revealSummarySection('locationFilters');
}

function renderPrivacySummary(data) {
	const labels = [
		['Patient IDs', 'patientID'], ['Sample IDs', 'sequenceID'], ['Location IDs', 'locationID'],
		['Clinic IDs', 'clinic'], ['Ward IDs', 'ward'], ['Room IDs', 'room'],
	];
	const metrics = data.applied
		? labels.map(([label, key]) => metric(label, formatted(data.pseudonymizedCounts?.[key] ?? 0), 'IDs pseudonymized'))
		: [metric('Pseudonymization', 'Not applied', 'Privacy filter')];
	if (data.applied) metrics.push(metric('Total IDs', formatted(data.replacedCount), `in ${duration(data.durationMs)}`));
	renderMetrics(preparationPrivacyMetrics, metrics);
	revealSummarySection('privacy');
}

function renderMatrixSummary() {
	const metrics = [];
	if (typingMatrixSummary) metrics.push(metric('Typing Distances', formatted(typingMatrixSummary.pairs), `pairs calculated in ${duration(typingMatrixSummary.durationMs)}`));
	if (locationMatrixSummary) {
		for (const [name, value] of [['Clinic Contacts', locationMatrixSummary.clinic], ['Ward Contacts', locationMatrixSummary.ward], ['Room Contacts', locationMatrixSummary.room]]) {
			metrics.push(metric(name, formatted(value.pairs), `pairs calculated in ${duration(value.durationMs)}`));
		}
	}
	if (metrics.length) {
		renderMetrics(preparationMatrixMetrics, metrics);
		revealSummarySection('matrices');
	}
}

function renderTypingHealth(target, counts, thresholds) {
	const table = document.createElement('table');
	table.className = 'prep-health-table';
	const head = document.createElement('thead');
	const headerRow = document.createElement('tr');
	for (const label of ['Type', ...thresholds.map((threshold) => `${threshold}%`)]) {
		const cell = document.createElement('th');
		cell.scope = 'col';
		cell.textContent = label;
		headerRow.append(cell);
	}
	head.append(headerRow);
	const body = document.createElement('tbody');
	for (const marker of ['MISS', 'FAIL', 'ANY']) {
		const row = document.createElement('tr');
		const label = document.createElement('th');
		label.scope = 'row';
		label.textContent = marker;
		row.append(label);
		for (const count of counts[marker] ?? []) {
			const cell = document.createElement('td');
			cell.textContent = formatted(count);
			row.append(cell);
		}
		body.append(row);
	}
	table.append(head, body);
	target.replaceChildren(table);
}

function renderPreparationSummaryUpdate(section, data) {
	if (section === 'dateFilters') renderDateFilterSummary(data);
	else if (section === 'typingHealth') {
		renderTypingHealth(typingHealthRows, data.rows, data.thresholds);
		renderTypingHealth(typingHealthColumns, data.columns, data.thresholds);
		revealSummarySection('typingHealth');
	}
	else if (section === 'typingFilters') renderTypingFilterSummary(data);
	else if (section === 'locationFilters') renderLocationFilterSummary(data);
	else if (section === 'privacy') renderPrivacySummary(data);
	else if (section === 'typingDistances') {
		typingMatrixSummary = data;
		renderMatrixSummary();
	} else if (section === 'locationDistances') {
		locationMatrixSummary = { ...locationMatrixSummary, ...data };
		renderMatrixSummary();
	}
}

function updateRunProgress(event) {
	if (event.runId !== activeRunId) return;
	if (event.type === 'preparation-summary') {
		renderPreparationSummaryUpdate(event.section, event.data ?? {});
		return;
	}
	if (event.type === 'files-loaded') {
		renderSourceSummary(event);
		runHeading.textContent = 'Source data loaded';
		runProgress.value = 100;
		runPercent.textContent = '100%';
		return;
	}
	if (event.type === 'stage-start') {
		runHeading.textContent = event.detail || event.label || 'Preparing data';
		if (Number.isFinite(event.step) && Number.isFinite(event.totalSteps)) runStep.textContent = `${event.step} of ${event.totalSteps}`;
		runProgress.max = 100;
		runProgress.value = 0;
		runPercent.textContent = '0%';
		return;
	}
	if (event.type === 'stage-progress') {
		if (event.label) runHeading.textContent = event.label;
		if (Number.isFinite(event.step) && Number.isFinite(event.totalSteps)) runStep.textContent = `${event.step} of ${event.totalSteps}`;
		runProgress.value = event.percent;
		runPercent.textContent = `${event.percent}%`;
		return;
	}
	if (event.type === 'stage-complete') {
		if (Number.isFinite(event.step) && Number.isFinite(event.totalSteps)) runStep.textContent = `${event.step} of ${event.totalSteps}`;
		runProgress.value = 100;
		runPercent.textContent = '100%';
		if (event.label) runHeading.textContent = event.label;
		return;
	}
	if (event.type === 'run-complete') {
		const { summary } = event;
		void refreshLocalSourcesAvailable();
		preparationRun.classList.add('is-complete');
		runProgress.value = 100;
		runPercent.textContent = '100%';
		if (Array.isArray(event.histogram) && preparationHistogram && preparationHistogramChart) {
			preparationHistogram.hidden = false;
			const series = [{ name: 'sample pairs', data: event.histogram.map(({ x, total }) => ({ x, y: total })) }];
			void drawOne(preparationHistogramChart, 'histogram', {
				mainTitle: event.organism || 'Unknown organism',
				maxDistance: summary.alleleColumns,
				pairKind: 'sample',
				filenamePrefix: 'typing.histogram',
			}, series, { limit: '100', scale: 'linear' }).catch((error) => {
				showToast(`Preparation finished, but the typing histogram could not be rendered: ${error.message}`);
			});
		}
		preparationStatusProgress.hidden = true;
		preparationStatusComplete.hidden = false;
		downloadPreparedButton.hidden = false;
		continuePreparationButton.hidden = false;
		preparationError.hidden = true;
		showToast('Preparation complete and saved locally.');
		finishPreparationRun();
		return;
	}
	if (event.type === 'run-error') {
		preparationRun.classList.add('has-error');
		preparationStatus.classList.add('has-error');
		preparationRun.querySelector('.canvas-label').textContent = 'PREPARATION STOPPED';
		runHeading.textContent = 'Preparation stopped';
		const message = event.message || 'Could not prepare these files.';
		preparationStatusProgress.hidden = true;
		preparationStatusComplete.hidden = true;
		preparationError.textContent = message;
		preparationError.hidden = false;
		finishPreparationRun();
	}
}

function handleWorkerMessage(event) {
	const message = event.data;
	if (message.type === 'chart-render-request') {
		void relayChartRenderRequest(preparationWorker, message);
		return;
	}
	if (message.type === 'download-ready') {
		if (message.requestId !== pendingDownloadId) return;
		pendingDownloadId = null;
		downloadPreparedButton.disabled = false;
		const url = URL.createObjectURL(message.blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = message.filename;
		document.body.append(anchor);
		anchor.click();
		anchor.remove();
		window.setTimeout(() => URL.revokeObjectURL(url), 1000);
		return;
	}
	if (message.type === 'download-error') {
		if (message.requestId !== pendingDownloadId) return;
		pendingDownloadId = null;
		downloadPreparedButton.disabled = false;
		showToast(message.message || 'Could not download the prepared matrices.');
		return;
	}
	updateRunProgress(message);
}

function downloadPreparedData() {
	if (!preparationWorker) return showToast('No saved preparation result is available.');
	pendingDownloadId = crypto.randomUUID();
	downloadPreparedButton.disabled = true;
	preparationWorker.postMessage({ type: 'download-prepared', requestId: pendingDownloadId });
}

function finishPreparationRun() {
	if (activePrepareButton) {
		activePrepareButton.disabled = false;
		activePrepareButton.removeAttribute('aria-busy');
	}
	activePrepareButton = null;
	activeRunId = null;
}

function getPreparationWorker() {
	if (preparationWorker) return preparationWorker;
	preparationWorker = new Worker(new URL('../lib/preparation-worker.js', import.meta.url), { type: 'module' });
	preparationWorker.addEventListener('message', handleWorkerMessage);
	preparationWorker.addEventListener('error', (event) => {
		if (!activeRunId) return;
		preparationWorker.terminate();
		preparationWorker = null;
		updateRunProgress({ type: 'run-error', runId: activeRunId, message: event.message || 'The preparation worker stopped unexpectedly.' });
	});
	preparationWorker.addEventListener('messageerror', () => {
		if (!activeRunId) return;
		updateRunProgress({ type: 'run-error', runId: activeRunId, message: 'The browser could not read a preparation worker message.' });
	});
	return preparationWorker;
}

function showPreparationRun() {
	preparationGuide.hidden = true;
	preparationRun.hidden = false;
}

function showPreparationStartError(message) {
	preparationStatus.hidden = false;
	preparationStatus.classList.add('has-error');
	preparationStatusProgress.hidden = true;
	preparationError.textContent = message;
	preparationError.hidden = false;
	preparationRun.querySelector('.canvas-label').textContent = 'PREPARATION STOPPED';
	runHeading.textContent = 'Preparation stopped';
}

async function prepareData(button) {
	showPreparationRun();
	const settingsContainer = document.querySelector('[data-settings="preparation"]');
	const typingInput = settingsContainer.querySelector('[name="typingFile"]');
	const locationInput = settingsContainer.querySelector('[name="locationFile"]');
	if (!typingInput || !locationInput) {
		showPreparationStartError('Preparation settings are still loading. Try again in a moment.');
		return;
	}
	const uploadedTypingFile = typingInput.files?.[0];
	const uploadedLocationFile = locationInput.files?.[0];
	if (!uploadedTypingFile || !uploadedLocationFile) {
		const missingFiles = !uploadedTypingFile && !uploadedLocationFile
			? 'your typing and patient stay TSVs'
			: uploadedTypingFile ? 'your patient stay TSV' : 'your typing TSV';
		showPreparationStartError(`Choose ${missingFiles} before starting Preparation.`);
		(!uploadedTypingFile ? typingInput : locationInput)
			.closest('.prep-source-row').querySelector('[data-trigger-file-picker]').focus();
		return;
	}

	const settings = Object.fromEntries(['from', 'till', 'row-filter', 'column-filter', 'germ-name'].map((name) => [name, settingsContainer.querySelector(`[name="${name}"]`).value]));
	for (const name of ['date-required', 'clinic-required', 'ward-required', 'room-required', 'pseudonymize']) settings[name] = settingsContainer.querySelector(`[name="${name}"]`).checked;
	settings['germ-name'] = settings['germ-name'].trim();
	settings['distance-count'] = [...settingsContainer.querySelectorAll('[name="distance-count"]:checked')].map((input) => input.value);
	preparationStatus.hidden = false;
	preparationStatus.classList.remove('has-error');
	preparationStatusProgress.hidden = false;
	preparationStatusComplete.hidden = true;
	preparationError.hidden = true;
	preparationHistogram.hidden = true;
	preparationHistogramChart.querySelector('.legacy-chart-plot')?.__apexChart?.destroy();
	preparationHistogramChart.replaceChildren();
	continuePreparationButton.hidden = true;
	preparationRun.classList.remove('has-error', 'is-complete');
	preparationRun.querySelector('.canvas-label').textContent = 'PREPARATION IN PROGRESS';
	typingMatrixSummary = null;
	locationMatrixSummary = null;
	preparationSummary.hidden = true;
	preparationSummary.querySelectorAll('[data-preparation-summary-section]').forEach((section) => { section.hidden = true; });
	preparationSourceMetrics.replaceChildren();
	preparationFilterTable.replaceChildren();
	preparationTypingFilterMetrics.replaceChildren();
	preparationLocationFilterMetrics.replaceChildren();
	preparationPrivacyMetrics.replaceChildren();
	preparationMatrixMetrics.replaceChildren();
	runHeading.textContent = 'Starting preparation';
	runProgress.max = 100;
	runProgress.value = 0;
	runPercent.textContent = '0%';
	downloadPreparedButton.hidden = true;
	button.disabled = true;
	button.setAttribute('aria-busy', 'true');
	activePrepareButton = button;
	activeRunId = crypto.randomUUID();
	try {
		getPreparationWorker().postMessage({
			type: 'run', runId: activeRunId, typingFile: uploadedTypingFile, locationFile: uploadedLocationFile, settings,
		});
	} catch (error) {
		updateRunProgress({ type: 'run-error', runId: activeRunId, message: error instanceof Error ? error.message : 'Could not start Preparation.' });
	}
}


function wirePreparationSettings(container) {
	container.querySelectorAll('input[type="checkbox"]').forEach((input) => {
		input.addEventListener('change', () => {
			const state = input.closest('[data-date-check-row], [data-pseudonymization-row]')?.querySelector('[data-date-check-state], [data-toggle-state]');
			if (state) state.textContent = input.checked ? 'On' : 'Off';
		});
	});
	container.querySelectorAll('.prep-source-row input[type="file"]').forEach((input) => {
		input.addEventListener('change', () => {
			const file = input.files?.[0];
			if (!file) return;
			const row = input.closest('.prep-source-row');
			const name = row.querySelector('.file-name');
			const action = row.querySelector('.upload-action');
			if (name) name.textContent = file.name;
			if (action) {
				action.textContent = file.name;
				action.title = file.name;
				action.setAttribute('aria-label', `Choose another file (current file: ${file.name})`);
			}
			showToast(`${file.name} selected`);
		});
	});
	container.querySelectorAll('[data-trigger-file-picker]').forEach((button) => {
		button.addEventListener('click', () => container.querySelector(`#${CSS.escape(button.dataset.triggerFilePicker)}`)?.click());
	});
	const dateGroups = [...container.querySelectorAll('[data-date-group]')];
	if (dateGroups.length) {
		const readDate = (group) => {
			const parts = Object.fromEntries([...group.querySelectorAll('[data-date-part]')].map((input) => [input.dataset.datePart, input.value]));
			if (parts.day.length !== 2 || parts.month.length !== 2 || parts.year.length !== 4) return null;
			const day = Number(parts.day);
			const month = Number(parts.month);
			const year = Number(parts.year);
			if (year < 1000 || month < 1 || month > 12) return null;
			const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
			const monthLengths = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
			if (day < 1 || day > monthLengths[month - 1]) return null;
			return `${parts.year}-${parts.month}-${parts.day}`;
		};
		const updateDates = (showIncompleteGroup = null) => {
			dateGroups.forEach((group) => {
				const inputs = [...group.querySelectorAll('[data-date-part]')];
				const hasAnyValue = inputs.some((input) => input.value.length > 0);
				const complete = inputs.every((input) => input.value.length === Number(input.maxLength));
				const iso = readDate(group);
				const error = group.querySelector('.date-error');
				const hidden = group.querySelector('input[type="hidden"]');
				hidden.value = iso || '';
				const invalidDate = complete && !iso;
				const incompleteDate = group === showIncompleteGroup && hasAnyValue && !complete;
				group.classList.toggle('has-error', invalidDate || incompleteDate);
				error.textContent = invalidDate ? 'Enter a valid calendar date.' : incompleteDate ? 'Complete the day, month, and year.' : '';
			});

			const from = container.querySelector('[name="from"]');
			const till = container.querySelector('[name="till"]');
			const tillGroup = dateGroups.find((group) => group.querySelector('[name="till"]'));
			const tillError = tillGroup.querySelector('.date-error');
			if (from.value && till.value && from.value > till.value) {
				tillGroup.classList.add('has-error');
				tillError.textContent = 'Choose an end date on or after the start date.';
			}
		};

		dateGroups.forEach((group) => {
			const parts = [...group.querySelectorAll('[data-date-part]')];
			parts.forEach((input, index) => {
				let previousLength = input.value.length;
				input.addEventListener('input', () => {
					input.value = input.value.replace(/\D/g, '').slice(0, Number(input.maxLength));
					updateDates();
					if (previousLength < Number(input.maxLength) && input.value.length === Number(input.maxLength) && parts[index + 1]) parts[index + 1].focus();
					previousLength = input.value.length;
				});
				input.addEventListener('keydown', (event) => {
					if (event.key === 'Backspace' && input.value === '' && parts[index - 1]) {
						parts[index - 1].focus();
						parts[index - 1].setSelectionRange(parts[index - 1].value.length, parts[index - 1].value.length);
					}
				});
			});
			group.addEventListener('focusout', (event) => {
				if (group.contains(event.relatedTarget)) return;
				updateDates(group);
				if (readDate(group)) showToast('Preparation date updated');
			});
		});
		updateDates();
	}

}

function cachePreparationElements(panel) {
	preparationGuide = panel.querySelector('[data-preparation-guide]');
	preparationRun = panel.querySelector('[data-preparation-run]');
	preparationSummary = panel.querySelector('[data-preparation-summary]');
	preparationSourceMetrics = panel.querySelector('[data-preparation-source-metrics]');
	preparationFilterTable = panel.querySelector('[data-preparation-filter-table]');
	preparationTypingFilterMetrics = panel.querySelector('[data-preparation-typing-filter-metrics]');
	preparationLocationFilterMetrics = panel.querySelector('[data-preparation-location-filter-metrics]');
	preparationPrivacyMetrics = panel.querySelector('[data-preparation-privacy-metrics]');
	preparationMatrixMetrics = panel.querySelector('[data-preparation-matrix-metrics]');
	typingHealthRows = panel.querySelector('[data-typing-health-rows]');
	typingHealthColumns = panel.querySelector('[data-typing-health-columns]');
	runProgress = panel.querySelector('[data-run-progress]');
	runStep = panel.querySelector('[data-preparation-step]');
	runHeading = panel.querySelector('[data-run-heading]');
	runPercent = panel.querySelector('[data-run-percent]');
	downloadPreparedButton = panel.querySelector('[data-download-prepared]');
	continuePreparationButton = panel.querySelector('[data-preparation-status-complete] [data-go-to="correlation"]');
	preparationStatus = panel.querySelector('[data-step-status="preparation"]');
	preparationStatusProgress = panel.querySelector('[data-preparation-status-progress]');
	preparationStatusComplete = panel.querySelector('[data-preparation-status-complete]');
	preparationError = panel.querySelector('[data-preparation-error]');
	preparationHistogram = panel.querySelector('[data-preparation-histogram]');
	preparationHistogramChart = panel.querySelector('[data-preparation-histogram-chart]');
}

export function initializePreparation(panel, showToastMessage) {
	notify = showToastMessage;
	cachePreparationElements(panel);
	wirePreparationSettings(panel.querySelector('[data-settings="preparation"]'));
	const prepareButton = panel.querySelector('[data-prepare]');
	prepareButton.addEventListener('click', () => prepareData(prepareButton));
	const exampleButton = panel.querySelector('[data-prepare-example]');
	exampleButton?.addEventListener('click', async () => {
		if (prepareButton.disabled) return;
		showPreparationRun();
		preparationRun.querySelector('.canvas-label').textContent = 'PREPARATION IN PROGRESS';
		runHeading.textContent = 'Loading fictional data';
		const errorMessage = panel.querySelector('[data-example-error]');
		errorMessage.hidden = true;
		exampleButton.disabled = true;
		prepareButton.disabled = true;
		exampleButton.setAttribute('aria-busy', 'true');
		try {
			const downloads = await Promise.all([...panel.querySelectorAll('a[data-example-for]')].map(async link => {
				const response = await fetch(link.href, { cache: 'no-cache' });
				if (!response.ok) throw new Error('Example file unavailable');
				const transfer = new DataTransfer();
				const filename = new URL(link.href).pathname.split('/').pop();
				transfer.items.add(new File([await response.blob()], filename, { type: 'text/tab-separated-values' }));
				return { input: panel.querySelector(`input[name="${link.dataset.exampleFor}"]`), files: transfer.files };
			}));
			for (const { input, files } of downloads) {
				input.files = files;
				input.dispatchEvent(new Event('change', { bubbles: true }));
			}
			await prepareData(prepareButton);
		} catch {
			errorMessage.textContent = 'Could not load the fictional files. Try the button again or download and select both TSVs.';
			errorMessage.hidden = false;
			showPreparationStartError(errorMessage.textContent);
		} finally {
			exampleButton.removeAttribute('aria-busy');
			exampleButton.disabled = false;
			prepareButton.disabled = Boolean(activeRunId);
		}
	});
	downloadPreparedButton?.addEventListener('click', downloadPreparedData);
	void refreshLocalSourcesAvailable();
}
