import { publishedCorrelationArchiveUrl } from '../../lib/tables/analysis-sources.js';
import { parseTableFiles } from '../../lib/tables/tables.js';
import { readTableFiles } from './indexeddb.js';
import { receiveChartRenderResponse, requestChartRender } from './worker-client.js';
import { runThresholdWorkflow } from '../../lib/workflows/index.js';

function post(runId, message) { self.postMessage({ ...message, runId }); }

async function sourceText({ data, file }) {
	if (data === 'file') {
		if (!file) throw new Error('Choose a ZIP or legacy correlation TSV file first.');
		return file;
	}
	if (data === 'correlation') {
		return parseTableFiles(await readTableFiles('correlation'), 'Saved correlation source');
	}
	const url = publishedCorrelationArchiveUrl(data, import.meta.url);
	const response = await fetch(url);
	if (!response.ok) throw new Error(`Could not load the ${data.toUpperCase()} threshold dataset (${response.status}).`);
	return response.blob();
}

async function run(data) {
	const { runId } = data;
	try {
		post(runId, { type: 'stage-start', stage: 'loadData', step: 1, totalSteps: 2, label: 'Load threshold source', detail: 'Reading the selected correlation bundle.' });
		const source = await sourceText(data);
		post(runId, { type: 'stage-complete', stage: 'loadData', step: 1, totalSteps: 2, label: 'Source loaded', message: 'Correlation table is ready.' });
		post(runId, { type: 'stage-start', stage: 'thresholds', step: 2, totalSteps: 2, label: 'Estimate thresholds', detail: 'Filtering sparse distances and calculating median and MAD limits.' });
		const workflow = await runThresholdWorkflow({
			source,
			sourceLabel: data.data === 'correlation' ? 'Saved correlation source' : 'Threshold source',
			settings: data.settings,
			onProgress: (event) => post(runId, { ...event, step: 2, totalSteps: 2 }),
			renderers: { correlation: (options) => requestChartRender(runId, 'correlation', options) },
		});
		post(runId, { type: 'run-complete', totalSteps: 2, result: workflow.result, filename: 'zetoro-thresholds.zip', blob: new Blob([workflow.archive], { type: 'application/zip' }) });
	} catch (error) {
		post(runId, { type: 'run-error', message: error instanceof Error ? error.message : 'Could not calculate thresholds.' });
	}
}

self.addEventListener('message', ({ data }) => {
	if (receiveChartRenderResponse(data)) return;
	if (data?.type === 'run') run(data);
});
