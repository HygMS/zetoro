import { publishedPreparationArchiveUrl } from '../../lib/tables/analysis-sources.js';
import { parseTableFiles, PREPARATION_TABLES } from '../../lib/tables/tables.js';
import { readTableFiles, replaceTableFiles } from './indexeddb.js';
import { receiveChartRenderResponse, requestChartRender } from './worker-client.js';
import { runCorrelationWorkflow } from '../../lib/workflows/index.js';

const TOTAL_STEPS = 5;
const CALCULATION_STEPS = { typingMatrix: 2, locationMatrix: 3, correlate: 4 };

function post(runId, message) { self.postMessage({ ...message, runId }); }

async function sourceData({ data, file }) {
	if (data === 'file') {
		if (!file) throw new Error('Choose a ZIP or legacy TSV file first.');
		return file;
	}
	if (data === 'prep') {
		const saved = await readTableFiles('preparation');
		return parseTableFiles(saved, 'Saved preparation source', PREPARATION_TABLES);
	}
	if (!['coli', 'mrsa', 'vre'].includes(data)) throw new Error('Choose a valid correlation data source.');
	const url = publishedPreparationArchiveUrl(data, import.meta.url);
	const response = await fetch(url);
	if (!response.ok) throw new Error(`Could not load the ${data.toUpperCase()} dataset (${response.status}).`);
	return response.blob();
}

async function run(data) {
	const { runId } = data;
	try {
		post(runId, { type: 'stage-start', stage: 'loadData', step: 1, totalSteps: TOTAL_STEPS, label: 'Load correlation source', detail: 'Reading the selected matrix bundle.' });
		const source = await sourceData(data);
		const workflow = await runCorrelationWorkflow({
			source,
			settings: data.settings,
			onSourceLoaded: (input) => {
				const sampleProfiles = Object.keys(input.typingMatrix.rows).length;
				post(runId, {
					type: 'stage-complete', stage: 'loadData', step: 1, totalSteps: TOTAL_STEPS, label: 'Source loaded',
					message: `Loaded ${sampleProfiles.toLocaleString()} sample profiles.`,
					stats: { sampleProfiles, possibleSamplePairs: sampleProfiles * (sampleProfiles - 1) / 2 },
				});
			},
			onResultsStart: () => post(runId, { type: 'stage-start', stage: 'saveResults', step: 5, totalSteps: TOTAL_STEPS, label: 'Save correlation results', detail: 'Saving the result for the thresholds step.' }),
			onProgress: (event) => post(runId, {
				...event,
				step: CALCULATION_STEPS[event.stage],
				totalSteps: TOTAL_STEPS,
			}),
			renderers: {
				histogram: (options) => requestChartRender(runId, 'histogram', options),
				correlation: (options) => requestChartRender(runId, 'correlation', options),
			},
		});
		const { result } = workflow;
		await replaceTableFiles('correlation', workflow.storedFiles);
		post(runId, {
			type: 'stage-complete', stage: 'saveResults', step: 5, totalSteps: TOTAL_STEPS, label: 'Correlation saved',
			message: 'Correlation data is ready for threshold calculation.',
			stats: { patientPairs: result.summary.pairs, qualifyingContactPairs: result.summary.contactPairs },
		});
		post(runId, { type: 'run-complete', totalSteps: TOTAL_STEPS, result: { summary: result.summary, correlation: result.correlation, histogram: result.histogram, parameters: result.parameters }, filename: 'zetoro-correlation.zip', blob: new Blob([workflow.archive], { type: 'application/zip' }), saved: true });
	} catch (error) {
		post(runId, { type: 'run-error', message: error instanceof Error ? error.message : 'Could not calculate correlation.' });
	}
}

self.addEventListener('message', ({ data }) => {
	if (receiveChartRenderResponse(data)) return;
	if (data?.type === 'run') run(data);
});
