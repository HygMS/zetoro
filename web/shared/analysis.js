import { svgToPng } from '../../lib/charts/svg-to-png.js';
import { svgToPdf } from '../../lib/charts/svg-to-pdf.js';

const active = new Map();
const pendingChartRenders = new Map();
const PNG_DOWNLOAD_URL_LIFETIME_MS = 60_000;
let chartWorker;
let nextChartRenderId = 0;
const chartChoices = {
	width: ['20', '100', '500', 'full'],
	height: ['60', '80', '100'],
	limit: ['20', '100', '500', 'full'],
	scale: ['linear', 'logarithmic'],
};

export function formatted(value) { return new Intl.NumberFormat().format(value); }
export function chartSpace(length) { return Array.from({ length }, () => '\u200e').join(' '); }
export function subtitleSpace(length = 8) { return '\u00a0'.repeat(length); }

function failPendingChartRenders(worker, message) {
	if (chartWorker !== worker) return;
	chartWorker = undefined;
	worker.terminate();
	for (const [id, pending] of pendingChartRenders) {
		pendingChartRenders.delete(id);
		pending.reject(new Error(message));
	}
}

function getChartWorker() {
	if (chartWorker) return chartWorker;
	const worker = new Worker(new URL('../lib/chart-worker.js?v=6', import.meta.url), { type: 'module' });
	worker.addEventListener('message', ({ data }) => {
		const pending = pendingChartRenders.get(data.id);
		if (!pending) return;
		pendingChartRenders.delete(data.id);
		if (data.error) pending.reject(new Error(data.error));
		else pending.resolve(data.svg);
	});
	worker.addEventListener('error', (event) => {
		event.preventDefault();
		failPendingChartRenders(worker, event.message || 'The chart rendering worker stopped unexpectedly.');
	});
	worker.addEventListener('messageerror', () => {
		failPendingChartRenders(worker, 'The chart rendering worker returned an unreadable response.');
	});
	chartWorker = worker;
	return worker;
}

function renderChartInWorker(kind, options) {
	const id = ++nextChartRenderId;
	return new Promise((resolve, reject) => {
		pendingChartRenders.set(id, { resolve, reject });
		try {
			getChartWorker().postMessage({ id, kind, options });
		} catch (error) {
			pendingChartRenders.delete(id);
			reject(error);
		}
	});
}

export async function relayChartRenderRequest(worker, message, render = renderChartInWorker) {
	try {
		const svg = await render(message.kind, message.options);
		worker.postMessage({ type: 'chart-render-response', runId: message.runId, requestId: message.requestId, svg });
	} catch (error) {
		worker.postMessage({
			type: 'chart-render-response',
			runId: message.runId,
			requestId: message.requestId,
			error: error instanceof Error ? error.message : String(error),
		});
	}
}

export function contactSeries(correlation, parameters = {}) {
	const { rows, columns } = correlation;
	const hops = columns.filter((column) => column.startsWith('c_hop_'));
	return hops.map((hop) => ({
		name: `c{hop} = ${hop.slice(6)} ${chartSpace(5)}${Number(hop.slice(6)) > 0 ? `t{tol} = ${parameters['t-tol'] ?? 0} ${chartSpace(5)}` : ''}${chartSpace(5)}`,
		data: rows.map((row) => ({ x: row.distance, y: row.total ? Number(((row[hop] / row.total) * 100).toFixed(2)) : 0 })),
	}));
}

export function metric(label, value, detail) {
	const card = document.createElement('div');
	card.className = 'metric-card';
	const title = document.createElement('span'); title.className = 'metric-label'; title.textContent = label;
	const number = document.createElement('strong'); number.textContent = value;
	const caption = document.createElement('small');
	if (typeof Node !== 'undefined' && detail instanceof Node) caption.append(detail);
	else caption.textContent = detail;
	card.append(title, number, caption);
	return card;
}
export function renderMetrics(container, values) { container.replaceChildren(...values); container.hidden = false; }
export function contactPathHeader(hop) {
	const label = document.createDocumentFragment();
	const subscript = document.createElement('sub');
	subscript.textContent = 'hop';
	label.append('c', subscript, `=${hop}`);
	return label;
}
export function renderTable(container, caption, columns, rows, { showTitle = true } = {}) {
	const wrapper = document.createElement('section'); wrapper.className = 'result-table-block';
	const table = document.createElement('table'); table.className = 'result-table';
	if (showTitle) {
		const title = document.createElement('h3'); title.textContent = caption;
		wrapper.append(title);
	} else table.setAttribute('aria-label', caption);
	const head = document.createElement('thead'); const header = document.createElement('tr');
	for (const value of columns) {
		const cell = document.createElement('th');
		if (value instanceof Node) cell.append(value);
		else cell.textContent = value;
		header.append(cell);
	}
	head.append(header);
	const body = document.createElement('tbody');
	for (const row of rows) { const tr = document.createElement('tr'); for (const value of row) { const cell = document.createElement('td'); cell.textContent = value == null ? '' : String(value); tr.append(cell); } body.append(tr); }
	table.append(head, body); wrapper.append(table); container.append(wrapper);
}

function controlGroup(label, choices, selected, attribute, onSelect) {
	const group = document.createElement('div');
	group.className = `legacy-chart-control ${attribute}`;
	group.setAttribute('role', 'group');
	group.setAttribute('aria-label', label);
	for (const choice of choices) {
		const button = document.createElement('button');
		button.type = 'button';
		button.textContent = choice;
		button.dataset[attribute] = choice;
		button.setAttribute('aria-pressed', String(choice === selected));
		if (choice === selected) button.classList.add('selected');
		button.addEventListener('click', () => {
			for (const option of group.querySelectorAll('button')) {
				const isSelected = option === button;
				option.classList.toggle('selected', isSelected);
				option.setAttribute('aria-pressed', String(isSelected));
			}
			onSelect(attribute, choice);
		});
		group.append(button);
	}
	return group;
}

export async function drawOne(container, kind, metadata, series, state) {
	container.replaceChildren();
	container.dataset.chartHost = '';
	const frame = document.createElement('div');
	frame.className = 'legacy-chart-frame';
	const plot = document.createElement('div');
	plot.className = 'legacy-chart-plot';
	frame.append(plot);
	const controls = document.createElement('div');
	let currentSvg = '';
	let currentObjectUrl = '';
	let renderQueue;
	const render = async () => {
		const maxRaw = kind === 'histogram'
			? (state.limit === 'full' ? Math.max(...(series[0]?.data.map(({ x }) => x) ?? [0])) : Number(state.limit))
			: (state.width === 'full' ? metadata.maxDistance : Number(state.width));
		const xMax = Math.max(0, maxRaw > 1000 ? Math.ceil(maxRaw / 100) * 100 : maxRaw);
		const yMax = kind === 'histogram' ? undefined : Number(state.height);
		const width = Math.max(320, Math.min(1200, Math.round(container.getBoundingClientRect().width || 1200)));
		const height = Math.round(width * 2 / 3);
		currentSvg = kind === 'histogram'
			? await renderChartInWorker('histogram', {
				histogram: series[0]?.data.map(({ x, y }) => ({ x, total: y })) ?? [],
				organism: metadata.mainTitle,
				schemaLength: metadata.maxDistance,
				sGap: metadata.sGap,
				pairKind: metadata.pairKind ?? 'patient',
				maxDistance: xMax,
				logarithmic: state.scale === 'logarithmic',
				width,
				height,
			})
			: await renderChartInWorker('correlation', {
				organism: metadata.mainTitle,
				subtitle: metadata.subTitle,
				correlation: metadata.correlation,
				tolerance: metadata.parameters?.['t-tol'] ?? 0,
				thresholdMarker: metadata.thresholdMarker,
				cutoffLines: metadata.cutoffLines,
				maxDistance: xMax,
				yMax,
				width,
				height,
			});
		const blob = new Blob([currentSvg], { type: 'image/svg+xml;charset=utf-8' });
		const nextObjectUrl = URL.createObjectURL(blob);
		const previousObjectUrl = currentObjectUrl;
		const image = document.createElement('img');
		image.className = 'analysis-chart-svg';
		image.alt = `${metadata.mainTitle} ${kind === 'histogram' ? 'typing distance histogram' : 'pair connectivity chart'}`;
		image.onload = () => { if (previousObjectUrl) URL.revokeObjectURL(previousObjectUrl); };
		image.onerror = () => { URL.revokeObjectURL(nextObjectUrl); };
		image.src = nextObjectUrl;
		plot.replaceChildren(image);
		currentObjectUrl = nextObjectUrl;
		exportGroup.dataset.filename = kind === 'histogram' ? `${metadata.filenamePrefix || 'histogram'}.${xMax}` : `correlation.${xMax}x${yMax}`;
		exportGroup.dataset.xMax = String(xMax);
		exportGroup.dataset.yMax = String(yMax ?? '');
		exportGroup._visibleSeries = series.map((item) => ({ ...item, data: item.data.filter(({ x }) => x <= xMax) }));
	};
	const selectOption = (key, value) => {
		state[key] = value;
		renderQueue = (renderQueue ?? Promise.resolve()).catch(() => {}).then(render);
		return renderQueue.catch((error) => {
			const panel = container.closest('[data-analysis-results]');
			if (panel) setError(panel, `The chart could not be updated: ${error.message}`);
		});
	};
	controls.className = 'legacy-chart-controls';
	if (kind === 'histogram') {
		controls.append(controlGroup('Distance limit', chartChoices.limit, state.limit, 'limit', selectOption));
		controls.append(controlGroup('Scale type', chartChoices.scale, state.scale, 'scale', selectOption));
	} else {
		controls.append(controlGroup('Chart width', chartChoices.width, state.width, 'width', selectOption));
		controls.append(controlGroup('Chart height', chartChoices.height, state.height, 'height', selectOption));
	}
	const exportGroup = document.createElement('div');
	exportGroup.className = 'legacy-chart-control export';
	exportGroup.setAttribute('role', 'group');
	exportGroup.setAttribute('aria-label', 'Export chart');
	for (const format of ['tsv', 'svg', 'png', 'pdf']) {
		const button = document.createElement('button');
		button.type = 'button';
		button.textContent = format;
		button.addEventListener('click', async () => {
			const filename = exportGroup.dataset.filename || 'chart';
			try {
				if (format === 'tsv') {
					const rows = exportGroup._visibleSeries ?? series;
					const distances = [...new Set(rows.flatMap((item) => item.data.map(({ x }) => x)))].sort((a, b) => a - b);
					const tsv = ['distance\t' + rows.map((item) => item.name.replace(/[{}]/g, '')).join('\t'), ...distances.map((distance) => [distance, ...rows.map((item) => item.data.find((point) => point.x === distance)?.y ?? 0)].join('\t'))].join('\n');
					downloadChart(`${filename}.tsv`, new Blob([tsv], { type: 'text/tab-separated-values;charset=utf-8' }));
				} else if (format === 'svg') {
					downloadChart(`${filename}.svg`, new Blob([currentSvg], { type: 'image/svg+xml;charset=utf-8' }));
				} else if (format === 'pdf') {
					const pdf = await svgToPdf(currentSvg);
					downloadChart(`${filename}.pdf`, new Blob([pdf], { type: 'application/pdf' }), PNG_DOWNLOAD_URL_LIFETIME_MS);
				} else {
					const png = await svgToPng(currentSvg, 2);
					downloadChart(`${filename}.png`, new Blob([png], { type: 'image/png' }), PNG_DOWNLOAD_URL_LIFETIME_MS);
				}
			} catch (error) {
				const panel = container.closest('[data-analysis-results]');
				if (panel) setError(panel, `The chart could not be exported: ${error.message}`);
			}
		});
		exportGroup.append(button);
	}
	controls.append(exportGroup);
	container.append(frame, controls);
	renderQueue = render();
	await renderQueue;
}

export function downloadChart(filename, blob, revokeAfterMs = 1000) {
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = filename;
	document.body.append(anchor);
	anchor.click();
	anchor.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), revokeAfterMs);
}

function updateProgress(status, message) {
	const progress = status.querySelector('[data-status-progress]');
	progress.hidden = false;
	status.querySelector('[data-status-error]').hidden = true;
	if (Number.isFinite(message.step) && Number.isFinite(message.totalSteps)) {
		status.querySelector('[data-progress-step]').textContent = `${message.step} of ${message.totalSteps}`;
	}
	if (message.type === 'stage-start') {
		status.querySelector('[data-progress-bar]').value = 0;
		status.querySelector('[data-progress-percent]').textContent = '0%';
	} else if (message.type === 'stage-progress') {
		status.querySelector('[data-progress-bar]').value = message.percent ?? 0;
		status.querySelector('[data-progress-percent]').textContent = `${message.percent ?? 0}%`;
	} else if (message.type === 'stage-complete') {
		status.querySelector('[data-progress-bar]').value = 100;
		status.querySelector('[data-progress-percent]').textContent = '100%';
	}
}

export function setError(panel, status, message) {
	if (typeof status === 'string') { message = status; status = null; }
	status ??= panel.closest('.step-panel')?.querySelector('.step-status');
	const error = panel.querySelector('[data-analysis-error]');
	error.textContent = message; error.hidden = false;
	panel.querySelector('[data-result-status]').textContent = 'The calculation could not finish. Correct the issue and try again.';
	const badge = panel.querySelector('[data-result-badge]');
	if (badge) badge.textContent = 'ERROR';
	status.querySelector('[data-status-progress]').hidden = true;
	status.querySelector('[data-status-complete]').hidden = true;
	const statusError = status.querySelector('[data-status-error]');
	statusError.textContent = message;
	statusError.hidden = false;
}

function selectedSource(step) {
	const popup = document.querySelector(`#${step}-source-dialog`);
	const selected = popup?.querySelector('.source-option[aria-pressed="true"][data-source]');
	const file = popup?.querySelector('input[type="file"]')?.files?.[0] ?? null;
	return { data: selected?.dataset.source ?? '', file };
}

function readSettings(step, names, extraSettings) {
	const container = document.querySelector(`[data-settings="${step}"]`);
	const settings = Object.fromEntries(names.map((name) => {
		const control = container.querySelector(`[name="${name}"]:checked`) || container.querySelector(`[name="${name}"]`);
		const raw = control?.value ?? '';
		if (!/^-?\d+$/.test(raw)) throw new Error(`Enter a valid whole number for ${name}.`);
		return [name, Number(raw)];
	}));
	return { ...settings, ...(extraSettings?.(container) ?? {}) };
}

function saveDownload(button, filename, content) {
	const blob = content instanceof Blob ? content : new Blob([content], { type: filename.endsWith('.zip') ? 'application/zip' : 'text/tab-separated-values;charset=utf-8' });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename;
	document.body.append(anchor); anchor.click(); anchor.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000); button.disabled = false;
}

export function createAnalysisRunner({ step, buttonSelector, workerUrl, settingNames, extraSettings, renderResult, drawResult, downloadText, onRunStart, onProgress, onResultReady, onRunComplete }) {
	const button = document.querySelector(buttonSelector);
	if (!button) return;
	const run = () => {
		const panel = document.querySelector(`[data-analysis-results="${step}"]`);
		const status = document.querySelector(`[data-step-status="${step}"]`);
		const help = document.querySelector(`[data-analysis-help="${step}"]`);
		const nextStepButton = status.querySelector('[data-go-to]');
		const startError = help.querySelector('[data-analysis-start-error]');
		const hasResults = panel.dataset.hasResults === 'true';
		help.hidden = true;
		panel.hidden = false;
		const reportStartError = (message) => {
			status.hidden = false;
			setError(panel, status, message);
			if (!hasResults) { startError.textContent = message; startError.hidden = false; }
		};
		startError.textContent = ''; startError.hidden = true;
		const previous = active.get(step); previous?.worker?.terminate();
		let settings, source;
		try {
			settings = readSettings(step, settingNames, extraSettings); source = selectedSource(step);
			if (!source.data) throw new Error('Choose a data source.');
			if (source.data === 'file' && !source.file) throw new Error('Choose a ZIP or legacy TSV file in the data source picker.');
		} catch (error) { reportStartError(error.message); return; }
		const runId = crypto.randomUUID();
		let worker;
		let workerStartupTimeout;
		const clearWorkerStartupTimeout = () => {
			window.clearTimeout(workerStartupTimeout);
			workerStartupTimeout = undefined;
		};
		try { worker = new Worker(workerUrl, { type: 'module' }); }
		catch (error) { reportStartError(error instanceof Error ? error.message : 'Could not start the calculation worker.'); return; }
		active.set(step, { runId, worker }); button.disabled = true; button.setAttribute('aria-busy', 'true');
		worker.addEventListener('message', async ({ data: message }) => {
			if (message.runId !== runId || active.get(step)?.runId !== runId) return;
			clearWorkerStartupTimeout();
			if (message.type === 'chart-render-request') {
				void relayChartRenderRequest(worker, message);
				return;
			}
			if (['stage-start', 'stage-progress', 'stage-complete'].includes(message.type)) {
				updateProgress(status, message);
				onProgress?.(panel, message);
				return;
			}
			if (message.type === 'run-error') {
				clearWorkerStartupTimeout();
				button.disabled = false; button.removeAttribute('aria-busy');
				if (active.get(step)?.runId === runId) active.delete(step);
				setError(panel, status, message.message || 'Calculation failed.'); worker.terminate(); return;
			}
			if (message.type === 'run-complete') {
				clearWorkerStartupTimeout();
				const result = message.result;
				status.querySelector('[data-status-progress]').hidden = true;
				status.querySelector('[data-status-error]').hidden = true;
				panel.querySelector('[data-analysis-output]').hidden = false;
				panel.dataset.hasResults = 'true';
				renderResult(panel, result);
				const download = status.querySelector('[data-download-result]');
				download.hidden = false;
				status.querySelector('[data-status-complete]').hidden = false;
				if (nextStepButton) nextStepButton.hidden = false;
				download.onclick = () => saveDownload(download, message.filename, message.blob || (downloadText ? downloadText(message, result) : message.tsv || ''));
				try {
					await onResultReady?.(panel, result);
					await drawResult(panel, result);
				}
				catch (error) { setError(panel, status, `Results were calculated, but the chart could not be rendered: ${error.message}`); }
				finally { onRunComplete?.(panel, result); }
				button.disabled = false; button.removeAttribute('aria-busy');
				if (active.get(step)?.runId === runId) active.delete(step);
				worker.terminate();
			}
		});
		worker.addEventListener('error', (event) => {
			if (active.get(step)?.runId !== runId) return;
			clearWorkerStartupTimeout();
			active.delete(step);
			button.disabled = false; button.removeAttribute('aria-busy');
			setError(panel, status, event.message || 'The calculation worker stopped unexpectedly.'); worker.terminate();
		});
		worker.addEventListener('messageerror', () => {
			if (active.get(step)?.runId !== runId) return;
			clearWorkerStartupTimeout();
			active.delete(step);
			button.disabled = false; button.removeAttribute('aria-busy');
			setError(panel, status, 'The calculation worker returned an unreadable message. Reload the app and try again.');
			worker.terminate();
		});
		panel.querySelector('[data-analysis-error]').hidden = true;
		const output = panel.querySelector('[data-analysis-output]');
		output.hidden = true;
		panel.dataset.hasResults = 'false';
		panel.querySelectorAll('[data-result-metrics], [data-summary-metrics], [data-estimate-metrics]').forEach((metrics) => {
			metrics.replaceChildren();
			metrics.hidden = true;
		});
		panel.querySelectorAll('[data-result-chart]').forEach((chart) => chart.replaceChildren());
		panel.querySelector('[data-result-table]').replaceChildren();
		status.hidden = false;
		status.querySelector('[data-status-progress]').hidden = false;
		status.querySelector('[data-status-complete]').hidden = true;
		status.querySelector('[data-status-error]').hidden = true;
		status.querySelector('[data-download-result]').hidden = true;
		if (nextStepButton) nextStepButton.hidden = true;
		const badge = panel.querySelector('[data-result-badge]');
		if (badge) badge.textContent = 'RUNNING';
		panel.querySelector('[data-result-status]').textContent = 'Calculation is running in a background worker.';
		onRunStart?.(panel, { hasResults });
		try {
			worker.postMessage({ type: 'run', runId, ...source, settings });
			workerStartupTimeout = window.setTimeout(() => {
				if (active.get(step)?.runId !== runId) return;
				active.delete(step);
				button.disabled = false; button.removeAttribute('aria-busy');
				setError(panel, status, 'The calculation worker did not respond. Reload the app and try again.');
				worker.terminate();
			}, 15000);
		}
		catch (error) {
			clearWorkerStartupTimeout();
			button.disabled = false; button.removeAttribute('aria-busy'); worker.terminate(); active.delete(step);
			reportStartError(error instanceof Error ? error.message : 'Could not start the calculation worker.');
		}
	};
	button.addEventListener('click', run);
	return run;
}
