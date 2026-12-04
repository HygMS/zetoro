const PROGRESS_INTERVAL_MS = 100;
export const PROGRESS_CHECK_INTERVAL = 4096;

/** Rate-limit progress notifications while yielding long calculations to the worker. */
export function createProgressTicker(onProgress, intervalMs = PROGRESS_INTERVAL_MS) {
	let lastYieldAt = performance.now();
	return async (event, force = false) => {
		const now = performance.now();
		if (!force && now - lastYieldAt < intervalMs) return false;
		onProgress?.(event);
		if (force) return true;
		await new Promise((resolve) => setTimeout(resolve, 0));
		lastYieldAt = performance.now();
		return true;
	};
}
