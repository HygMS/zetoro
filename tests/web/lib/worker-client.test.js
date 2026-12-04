import { expect, test } from 'bun:test';
import { receiveChartRenderResponse, requestChartRender } from '../../../web/lib/worker-client.js';

test('chart responses match both request and run and propagate errors', async () => {
	const previous = globalThis.self;
	const messages = [];
	globalThis.self = { postMessage: (message) => messages.push(message) };
	try {
		const first = requestChartRender('run-a', 'histogram', { width: 10 });
		const second = requestChartRender('run-b', 'correlation', {});
		expect(receiveChartRenderResponse({ type: 'other' })).toBe(false);
		expect(receiveChartRenderResponse({ type: 'chart-render-response', runId: 'wrong', requestId: messages[0].requestId, svg: 'wrong' })).toBe(true);
		receiveChartRenderResponse({ type: 'chart-render-response', runId: 'run-b', requestId: messages[1].requestId, error: 'render failed' });
		await expect(second).rejects.toThrow('render failed');
		receiveChartRenderResponse({ type: 'chart-render-response', runId: 'run-a', requestId: messages[0].requestId, svg: '<svg/>' });
		expect(await first).toBe('<svg/>');
	} finally {
		if (previous === undefined) delete globalThis.self;
		else globalThis.self = previous;
	}
});

test('chart request rejects if posting to the host fails', async () => {
	const previous = globalThis.self;
	globalThis.self = { postMessage() { throw new Error('host unavailable'); } };
	try { await expect(requestChartRender('run', 'histogram', {})).rejects.toThrow('host unavailable'); }
	finally { if (previous === undefined) delete globalThis.self; else globalThis.self = previous; }
});
