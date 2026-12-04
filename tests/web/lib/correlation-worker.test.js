import { expect, test } from 'bun:test';

test('correlation worker reports invalid sources with the run identifier', async () => {
	const previous = globalThis.self;
	let handler;
	let complete;
	const result = new Promise((resolve) => { complete = resolve; });
	globalThis.self = {
		addEventListener(type, callback) { if (type === 'message') handler = callback; },
		postMessage(message) { if (message.type === 'run-error') complete(message); },
	};
	try {
		await import('../../../web/lib/correlation-worker.js');
		handler({ data: { type: 'run', runId: 'invalid-source', data: 'file' } });
		expect(await result).toEqual({ type: 'run-error', runId: 'invalid-source', message: 'Choose a ZIP or legacy TSV file first.' });
	} finally {
		if (previous === undefined) delete globalThis.self;
		else globalThis.self = previous;
	}
});
