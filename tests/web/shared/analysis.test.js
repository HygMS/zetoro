import { expect, test } from 'bun:test';
import { relayChartRenderRequest } from '../../../web/shared/analysis.js';

test('relays a chart render request and returns the SVG to its requesting worker', async () => {
	const messages = [];
	const request = { type: 'chart-render-request', runId: 'run-1', requestId: 7, kind: 'histogram', options: { width: 320 } };

	await relayChartRenderRequest({ postMessage: (message) => messages.push(message) }, request, async (kind, options) => {
		expect(kind).toBe('histogram');
		expect(options).toEqual({ width: 320 });
		return '<svg></svg>';
	});

	expect(messages).toEqual([{
		type: 'chart-render-response', runId: 'run-1', requestId: 7, svg: '<svg></svg>',
	}]);
});

test('returns chart rendering failures to the requesting worker', async () => {
	const messages = [];
	const request = { type: 'chart-render-request', runId: 'run-2', requestId: 8, kind: 'histogram', options: {} };

	await relayChartRenderRequest({ postMessage: (message) => messages.push(message) }, request, async () => {
		throw new Error('Chart render failed.');
	});

	expect(messages).toEqual([{
		type: 'chart-render-response', runId: 'run-2', requestId: 8, error: 'Chart render failed.',
	}]);
});

test('contact series computes percentages and handles empty bins', async () => {
	const { contactSeries } = await import('../../../web/shared/analysis.js');
	const result = contactSeries({ columns: ['total', 'c_hop_0', 'c_hop_1'], rows: [
		{ distance: 0, total: 3, c_hop_0: 1, c_hop_1: 2 },
		{ distance: 1, total: 0, c_hop_0: 0, c_hop_1: 0 },
	] }, { 't-tol': 2 });
	expect(result.map((series) => series.data)).toEqual([
		[{ x: 0, y: 33.33 }, { x: 1, y: 0 }],
		[{ x: 0, y: 66.67 }, { x: 1, y: 0 }],
	]);
	expect(result[1].name).toContain('t{tol} = 2');
});
