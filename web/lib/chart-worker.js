globalThis.global ??= globalThis;

const chartsReady = import('../../lib/charts/render.js').then(
	(module) => ({ module }),
	(error) => ({ error }),
);
let renderQueue = Promise.resolve();

async function renderChart({ id, kind, options }) {
	try {
		const { module, error } = await chartsReady;
		if (error) throw error;
		const { renderCorrelationChart, renderTypingHistogramChart } = module;
		let svg;
		if (kind === 'histogram') svg = await renderTypingHistogramChart(options);
		else if (kind === 'correlation') svg = await renderCorrelationChart(options);
		else throw new Error(`Unknown chart type: ${kind}`);
		self.postMessage({ id, svg });
	} catch (error) {
		self.postMessage({
			id,
			error: error instanceof Error ? error.message : String(error),
		});
	}
}

self.addEventListener('message', ({ data }) => {
	renderQueue = renderQueue.then(() => renderChart(data), () => renderChart(data));
});
