const number = (value) => new Intl.NumberFormat().format(value);

function summaryDetails(event) {
	const details = [];
	if (Number.isFinite(event.removedTyping) || Number.isFinite(event.removedLocations)) {
		details.push(`filtered out ${number(event.removedTyping ?? 0)} typing rows and ${number(event.removedLocations ?? 0)} location rows`);
	}
	if (Number.isFinite(event.patients)) details.push(`${number(event.patients)} shared patients`);
	if (Number.isFinite(event.alleleColumns)) details.push(`${number(event.alleleColumns)} allele columns`);
	const stats = event.stats ?? {};
	if (Number.isFinite(stats.sampleProfiles)) details.push(`${number(stats.sampleProfiles)} sample profiles (${number(stats.possibleSamplePairs)} possible sample pairs)`);
	if (Number.isFinite(stats.samplePairsScanned)) details.push(`${number(stats.samplePairsScanned)} sample pairs scanned; ${number(stats.matchedPatientPairs)} patient pairs matched`);
	if (Number.isFinite(stats.patientPairsCompared)) details.push(`${number(stats.patientPairsCompared)} patient pairs compared; ${number(stats.qualifyingContactPairs)} qualifying contact pairs`);
	if (Number.isFinite(stats.eligibleDistances)) details.push(`${number(stats.eligibleDistances)} eligible distance bins; minimum ${number(stats.minimumPairs)} pairs`);
	if (Number.isFinite(stats.xMedThreshold) || Number.isFinite(stats.madThreshold)) details.push(`median threshold ${stats.xMedThreshold ?? 'no estimate'}; median-plus-MAD threshold ${stats.madThreshold ?? 'no estimate'}`);
	if (Number.isFinite(event.bytes)) details.push(`${(event.bytes / 1024 / 1024).toFixed(1)} MB`);
	return details;
}

export function createCliProgressReporter({ stream = process.stderr } = {}) {
	let activeStage;
	let lastMilestone = 0;

	function line(message = '') {
		stream.write(`${message}\n`);
	}

	function phase(title, index, total) {
		activeStage = undefined;
		lastMilestone = 0;
		line(`\n${index && total ? `[${index}/${total}] ` : ''}${title}`);
	}

	function startStage(label, detail = '', stats = {}) {
		activeStage = { label, stage: 'cli', ...stats };
		lastMilestone = 0;
		const counts = [];
		if (Number.isFinite(stats.typingRows)) counts.push(`${number(stats.typingRows)} typing rows`);
		if (Number.isFinite(stats.locationRows)) counts.push(`${number(stats.locationRows)} location rows`);
		line(`  ${label}${detail ? ` — ${detail}` : ''}${counts.length ? ` (${counts.join(', ')})` : ''}`);
	}

	function updateProgress(event) {
		const percent = Math.max(0, Math.min(100, Math.round(Number(event.percent) || 0)));
		const nextMilestone = Math.floor(percent / 5) * 5;
		for (let milestone = lastMilestone + 5; milestone <= nextMilestone; milestone += 5) {
			line(`${milestone}% ready`);
		}
		lastMilestone = Math.max(lastMilestone, nextMilestone);
	}

	function completeStage(event = {}) {
		const label = event.label || activeStage?.label || 'Processing step complete';
		const message = event.message || '';
		const details = summaryDetails({ ...activeStage, ...event });
		if (lastMilestone < 100) line('100% ready');
		line(`  ✓ ${label}${message ? ` — ${message}` : ''}${details.length ? ` (${details.join('; ')})` : ''}`);
		line();
		activeStage = undefined;
		lastMilestone = 0;
	}

	function onProgress(event) {
		if (!event || typeof event !== 'object') return;
		if (event.type === 'stage-start') {
			startStage(event.label || event.stage || 'Processing', event.detail || '', event);
		} else if (event.type === 'stage-progress') {
			activeStage = { ...activeStage, ...event };
			updateProgress(event);
		} else if (event.type === 'stage-complete') {
			completeStage(event);
		}
	}

	function info(message) { line(`  ${message}`); }
	function finish() {}

	return { phase, startStage, onProgress, completeStage, info, finish };
}
