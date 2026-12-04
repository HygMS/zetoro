export function stage(onProgress, type, stage, label, detail = '', stats) {
	const event = { type, stage, label };
	event[type === 'stage-start' ? 'detail' : 'message'] = detail;
	if (stats) event.stats = stats;
	onProgress?.(event);
}

export function progress(onProgress, stage, current, total, label) {
	onProgress?.({ type: 'stage-progress', stage, current, total, percent: total ? Math.round(current / total * 100) : 100, label });
}

export function progressAt(onProgress, stage, percent, label, detail) {
	onProgress?.({ type: 'stage-progress', stage, percent, label, detail });
}

export function pairKey(first, second) {
	return first > second ? `${first}\0${second}` : `${second}\0${first}`;
}

