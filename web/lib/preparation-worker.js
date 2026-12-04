import { parseTSVStream } from '../../lib/preparation/filters.js';
import { hasCompleteTableFiles, readTableFiles, replaceTableFiles } from './indexeddb.js';
import { PREPARATION_TABLES, serializeTableArchive } from '../../lib/tables/tables.js';
import { receiveChartRenderResponse, requestChartRender } from './worker-client.js';
import { buildPreparationArtifacts, runPreparationWorkflow } from '../../lib/workflows/index.js';

const TOTAL_STEPS = 8;

function send(runId, event) {
	self.postMessage({ ...event, runId });
}

async function runPreparation({ runId, typingFile, locationFile, settings }) {
	const runStartedAt = performance.now();
	const stageStartedAt = new Map();
	try {
		const totalBytes = typingFile.size + locationFile.size;
		let bytesRead = 0;
		let lastReadProgressAt = performance.now();
		send(runId, { type: 'stage-start', stage: 'loadFiles', step: 1, totalSteps: TOTAL_STEPS, label: 'Read input files', detail: 'Streaming the selected TSV files in the preparation worker.' });
		const onBytesRead = (bytes) => {
			bytesRead += bytes;
			const now = performance.now();
			if (now - lastReadProgressAt < 100) return;
			lastReadProgressAt = now;
			send(runId, { type: 'stage-progress', stage: 'loadFiles', step: 1, totalSteps: TOTAL_STEPS, label: 'Read input files', current: bytesRead, total: totalBytes, percent: totalBytes ? Math.round(bytesRead / totalBytes * 100) : 100, detail: `Read ${(bytesRead / 1024 / 1024).toFixed(1)} MB of ${(totalBytes / 1024 / 1024).toFixed(1)} MB.` });
		};
		const [typingRows, locationRows] = await Promise.all([
			parseTSVStream(typingFile, 'Typing', onBytesRead),
			parseTSVStream(locationFile, 'Location', onBytesRead),
		]);
		send(runId, { type: 'stage-complete', stage: 'loadFiles', step: 1, totalSteps: TOTAL_STEPS, label: 'Input files read', message: `Read ${(totalBytes / 1024 / 1024).toFixed(1)} MB from both TSV files.` });
		const typingAlleles = Math.max(0, Object.keys(typingRows[0] ?? {}).filter((field) => !['sequenceID', 'patientID', 'sampleDate'].includes(field)).length);
		send(runId, { type: 'files-loaded', typingRows: typingRows.length, typingAlleles, locationRows: locationRows.length, totalSteps: TOTAL_STEPS });
		const groups = {
			validateTyping: ['validateInputs', 0, 2, 2, 'Validate inputs'], validateLocations: ['validateInputs', 1, 2, 2, 'Validate inputs'],
			dateFrom: ['filterInputs', 0, 9, 3, 'Filter inputs'], dateTill: ['filterInputs', 1, 9, 3, 'Filter inputs'],
			validDates: ['filterInputs', 2, 9, 3, 'Filter inputs'], typingRows: ['filterInputs', 3, 9, 3, 'Filter inputs'],
			typingColumns: ['filterInputs', 4, 9, 3, 'Filter inputs'], locationClinic: ['filterInputs', 5, 9, 3, 'Filter inputs'],
			locationWard: ['filterInputs', 6, 9, 3, 'Filter inputs'], locationRoom: ['filterInputs', 7, 9, 3, 'Filter inputs'],
			sharedPatients: ['filterInputs', 8, 9, 3, 'Filter inputs'],
			pseudonymize: ['pseudonymize', 0, 1, 3, 'Pseudonymize identifiers'],
			calculateTypingMatrices: ['calculateTypingMatrices', 0, 1, 4, 'Calculate sample-date and typing matrices'],
		};
		let activeGroup;
		let groupProgress = 0;
		let segmentProgress = new Map();
		const filterResults = {};
		const publishFilterSummary = (event) => {
			if (event.type !== 'stage-complete') return;
			if (event.stage === 'typingColumns') send(runId, { type: 'preparation-summary', section: 'typingHealth', data: event.typingHealth });
			if (['dateFrom', 'dateTill', 'validDates'].includes(event.stage)) filterResults[event.stage] = event;
			if (event.stage === 'validDates') {
				send(runId, { type: 'preparation-summary', section: 'dateFilters', data: { from: filterResults.dateFrom, till: filterResults.dateTill, checks: event } });
			}
			if (event.stage === 'typingColumns') {
				send(runId, { type: 'preparation-summary', section: 'typingFilters', data: {
					rowsRemoved: filterResults.typingRows?.removedTyping ?? 0,
					columnsRemoved: Math.max(0, typingAlleles - (event.alleleColumns ?? typingAlleles)),
					rowThreshold: Number(settings['row-filter'] ?? 0),
					columnThreshold: Number(settings['column-filter'] ?? 0),
				} });
			}
			if (event.stage === 'typingRows') filterResults.typingRows = event;
			if (['locationClinic', 'locationWard', 'locationRoom'].includes(event.stage)) filterResults[event.stage] = event;
			if (event.stage === 'locationRoom') {
				send(runId, { type: 'preparation-summary', section: 'locationFilters', data: {
					clinic: { applied: Boolean(settings['clinic-required']), rowsRemoved: filterResults.locationClinic?.removedLocations ?? 0 },
					ward: { applied: Boolean(settings['ward-required']), rowsRemoved: filterResults.locationWard?.removedLocations ?? 0 },
					room: { applied: Boolean(settings['room-required']), rowsRemoved: event.removedLocations ?? 0 },
				} });
			}
		};
		const publishStageSummary = (event) => {
			if (event.type !== 'stage-complete') return;
			if (event.stage === 'pseudonymize') send(runId, { type: 'preparation-summary', section: 'privacy', data: { applied: Boolean(settings.pseudonymize), replacedCount: event.replacedCount ?? 0, pseudonymizedCounts: event.pseudonymizedCounts ?? {}, durationMs: event.durationMs ?? 0 } });
			if (event.stage === 'calculateTypingMatrices') send(runId, { type: 'preparation-summary', section: 'typingDistances', data: { pairs: event.typingPairs ?? 0, durationMs: event.durationMs ?? 0 } });
			const locationStages = {
				calculateClinicMatrix: ['clinic', 'clinicPairs'],
				calculateWardMatrix: ['ward', 'wardPairs'],
				calculateRoomMatrix: ['room', 'roomPairs'],
			};
			const locationStage = locationStages[event.stage];
			if (locationStage) {
				const [field, pairsKey] = locationStage;
				send(runId, { type: 'preparation-summary', section: 'locationDistances', data: {
					[field]: { pairs: event[pairsKey] ?? 0, durationMs: event.matrixDurationMs ?? event.durationMs ?? 0 },
				} });
			}
		};
		const postProgress = (event) => {
			publishFilterSummary(event);
			const mapping = groups[event.stage];
			if (mapping) {
				const [group, segment, segmentCount, step, label] = mapping;
				if (group !== activeGroup) {
					activeGroup = group; groupProgress = 0; segmentProgress = new Map(); stageStartedAt.set(group, performance.now());
					send(runId, { type: 'stage-start', stage: group, step, totalSteps: TOTAL_STEPS, label, detail: event.detail || label });
				}
				const raw = event.type === 'stage-complete' ? 100 : Number(event.percent) || 0;
				segmentProgress.set(segment, Math.max(segmentProgress.get(segment) || 0, raw));
				const percent = Math.max(groupProgress, Math.round(([...Array(segmentCount).keys()].reduce((sum, i) => sum + (segmentProgress.get(i) ?? (i < segment ? 100 : 0)), 0)) / segmentCount));
				groupProgress = percent;
				if (event.type === 'stage-complete' && segment === segmentCount - 1) {
					const completedEvent = { ...event, type: 'stage-complete', stage: group, step, totalSteps: TOTAL_STEPS, label: `${label} complete`, durationMs: Math.round(performance.now() - stageStartedAt.get(group)) };
					send(runId, completedEvent);
					publishStageSummary(completedEvent);
					activeGroup = undefined;
				} else {
					send(runId, { ...event, type: 'stage-progress', stage: group, step, totalSteps: TOTAL_STEPS, label, percent });
				}
				return;
			}
			if (event.type === 'stage-start') stageStartedAt.set(event.stage, performance.now());
			if (event.type === 'stage-complete') event = { ...event, durationMs: Math.round(performance.now() - (stageStartedAt.get(event.stage) ?? performance.now())) };
			send(runId, { ...event, totalSteps: TOTAL_STEPS });
			publishStageSummary(event);
		};
		let workflow;
		workflow = await runPreparationWorkflow({
			typingRows,
			locationRows,
			settings,
			onProgress: postProgress,
			onResultsStart: () => postProgress({ type: 'stage-start', stage: 'saveResults', step: 8, totalSteps: TOTAL_STEPS, label: 'Save prepared data', detail: 'Writing the completed matrices to browser-local storage for the correlation step.' }),
			renderers: { histogram: (options) => requestChartRender(runId, 'histogram', options) },
		});
		const encoder = new TextEncoder();
		const bytes = Object.values(workflow.storedFiles).reduce((sum, text) => sum + encoder.encode(text).byteLength, 0);
		postProgress({ type: 'stage-progress', stage: 'saveResults', step: 8, totalSteps: TOTAL_STEPS, label: 'Save prepared data', current: 90, total: 100, percent: 90, detail: `Writing ${(bytes / 1024 / 1024).toFixed(1)} MB to browser-local storage.` });
		await replaceTableFiles('preparation', workflow.storedFiles);
		postProgress({ type: 'stage-complete', stage: 'saveResults', step: 8, totalSteps: TOTAL_STEPS, label: 'Preparation saved', message: `Saved the complete matrix bundle locally (${(bytes / 1024 / 1024).toFixed(1)} MB).`, bytes });
		send(runId, {
			type: 'run-complete', totalSteps: TOTAL_STEPS, ...workflow.result,
			saved: true, durationMs: Math.round(performance.now() - runStartedAt),
		});
	} catch (error) {
		send(runId, { type: 'run-error', message: error instanceof Error ? error.message : 'Could not prepare these files.' });
	}
}

self.addEventListener('message', async ({ data }) => {
	if (receiveChartRenderResponse(data)) return;
	if (data?.type === 'run') {
		await runPreparation(data);
		return;
	}
	if (data?.type === 'check-local-sources') {
		try {
			const [preparation, correlation] = await Promise.all([
				readTableFiles('preparation'),
				readTableFiles('correlation'),
			]);
			const hasPreparation = hasCompleteTableFiles(preparation, 'preparation');
			const hasCorrelation = hasCompleteTableFiles(correlation, 'correlation');
			self.postMessage({ type: 'local-sources-availability', requestId: data.requestId, preparation: hasPreparation, correlation: hasCorrelation });
		} catch (error) {
			self.postMessage({ type: 'local-sources-availability', requestId: data.requestId, preparation: false, correlation: false, error: error instanceof Error ? error.message : 'Could not check local Zetoro storage.' });
		}
		return;
	}
	if (data?.type === 'download-prepared') {
		try {
			const files = await readTableFiles('preparation');
			if (!hasCompleteTableFiles(files, 'preparation')) throw new Error('No complete saved preparation result is available.');
			const artifacts = buildPreparationArtifacts({
				tableFiles: Object.fromEntries(PREPARATION_TABLES.map((name) => [name, files[name]])),
				parameters: files.parameters,
				statistics: files.statistics,
				histogram: files['typing.histogram'],
				histogramSvg: files['typing.histogram.svg'],
				typingHealthTables: Object.fromEntries(['typing.row.stats', 'typing.col.stats'].filter((name) => files[name]).map((name) => [name, files[name]])),
			});
			const archive = artifacts.archive;
			self.postMessage({ type: 'download-ready', requestId: data.requestId, filename: 'zetoro-preparation.zip', blob: new Blob([archive], { type: 'application/zip' }) });
		} catch (error) {
			self.postMessage({ type: 'download-error', requestId: data.requestId, message: error instanceof Error ? error.message : 'Could not prepare the download.' });
		}
	}
});
