import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { renderCorrelationChart } from '../../../lib/charts/render.js';
import { unzipSync } from '../../../lib/external/fflate.min.js';
import { runThresholdWorkflow } from '../../../lib/workflows/index.js';

test('browser threshold worker completes published ZIPs and emits the CLI artifact bundle', async () => {
	const messages = [];
	const originalSelf = globalThis.self;
	const originalFetch = globalThis.fetch;
	let onMessage;
	let finishRun;
	globalThis.self = {
		addEventListener(type, handler) { if (type === 'message') onMessage = handler; },
		postMessage(message) {
			messages.push(message);
			if (message.type === 'run-complete' || message.type === 'run-error') finishRun?.(message);
			if (message.type === 'chart-render-request') {
				void renderCorrelationChart(message.options).then((svg) => onMessage({ data: {
					type: 'chart-render-response', runId: message.runId, requestId: message.requestId, svg,
				} }));
			}
		},
	};
	globalThis.fetch = async (url) => {
		const dataset = new URL(url).pathname.includes('/coli/') ? 'coli' : 'mrsa';
		return new Response(await readFile(new URL(`../../../_data/${dataset}/2.correlation.zip`, import.meta.url)), { status: 200 });
	};

	try {
		await import(`../../../web/lib/thresholds-worker.js?workflow-test=${Date.now()}`);
		for (const dataset of ['coli', 'mrsa']) {
			messages.length = 0;
			const complete = new Promise((resolve) => { finishRun = resolve; });
			onMessage({ data: {
				type: 'run', runId: dataset, data: dataset,
				settings: { 's-min': 20, 'f-med': 3, 'f-mad': 7 },
			} });
			const result = await complete;
			finishRun = undefined;
			expect(result.type).toBe('run-complete');
			const browserArchive = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
			const cliContract = await runThresholdWorkflow({
				source: new Blob([await readFile(new URL(`../../../_data/${dataset}/2.correlation.zip`, import.meta.url))]),
				settings: { 's-min': 20, 'f-med': 3, 'f-mad': 7 },
			});
			const cliArchive = unzipSync(cliContract.archive);
			expect(Object.keys(browserArchive).sort()).toEqual(Object.keys(cliArchive).sort());
			for (const name of Object.keys(cliArchive)) expect(Buffer.compare(browserArchive[name], cliArchive[name])).toBe(0);
		}
	} finally {
		if (originalSelf === undefined) delete globalThis.self;
		else globalThis.self = originalSelf;
		globalThis.fetch = originalFetch;
	}
});
