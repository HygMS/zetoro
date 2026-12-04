const pending = new Map();
let nextRequestId = 0;

export function requestChartRender(runId, kind, options) {
	const requestId = ++nextRequestId;
	return new Promise((resolve, reject) => {
		pending.set(requestId, { runId, resolve, reject });
		try {
			self.postMessage({ type: 'chart-render-request', runId, requestId, kind, options });
		} catch (error) {
			pending.delete(requestId);
			reject(error);
		}
	});
}

export function receiveChartRenderResponse(message) {
	if (message?.type !== 'chart-render-response') return false;
	const request = pending.get(message.requestId);
	if (!request) return true;
	if (request.runId !== message.runId) return true;
	pending.delete(message.requestId);
	if (message.error) request.reject(new Error(message.error));
	else request.resolve(message.svg);
	return true;
}
