import { createProgressTicker, PROGRESS_CHECK_INTERVAL } from './progress.js';
import { report, progressEvent, TableMatrix } from './matrix-utils.js';

function mergeContactValue(existing, next) {
	if (existing === undefined) return next;
	if (!Number.isFinite(existing)) return next;
	if (existing === 0) return next;
	if (existing > 0 && next > 0) return existing + next;
	if (existing > 0 && next < 0) return existing;
	if (existing < 0 && next > 0) return next;
	if (existing < 0 && next < 0) return Math.max(existing, next);
	return existing;
}

function prepareLocationIntervals(stays) {
	const intervals = stays.map(({ from, till }) => ({ from, till })).sort((a, b) => a.from - b.from || a.till - b.till);
	const valid = intervals.every(({ from, till }) => Number.isFinite(from) && Number.isFinite(till) && from <= till);
	const events = valid
		? intervals.flatMap(({ from, till }) => [{ time: from, delta: 1 }, { time: till, delta: -1 }]).sort((a, b) => a.time - b.time)
		: null;
	return { intervals, events, valid };
}

/**
 * Match the legacy aggregation across every cross-patient stay pair without
 * enumerating the Cartesian product for valid intervals. Positive overlap is
 * the integral of both patients' active-stay counts; otherwise the closest
 * gap (or a touching zero) is retained, as before.
 */
function contactDuration(first, second) {
	const { intervals: firstIntervals, events: firstEvents, valid: firstValid } = first;
	const { intervals: secondIntervals, events: secondEvents, valid: secondValid } = second;
	if (!firstIntervals.length || !secondIntervals.length) return undefined;
	if (!firstValid || !secondValid) {
		let duration;
		for (const firstStay of firstIntervals) for (const secondStay of secondIntervals) {
			const next = Math.min(firstStay.till, secondStay.till) - Math.max(firstStay.from, secondStay.from);
			duration = mergeContactValue(duration, next);
		}
		return Number.isFinite(duration) ? duration : undefined;
	}

	let firstIndex = 0;
	let secondIndex = 0;
	let firstActive = 0;
	let secondActive = 0;
	let previousTime;
	let overlap = 0;
	while (firstIndex < firstEvents.length || secondIndex < secondEvents.length) {
		const time = Math.min(firstEvents[firstIndex]?.time ?? Infinity, secondEvents[secondIndex]?.time ?? Infinity);
		if (previousTime !== undefined) overlap += firstActive * secondActive * (time - previousTime);
		while (firstEvents[firstIndex]?.time === time) firstActive += firstEvents[firstIndex++].delta;
		while (secondEvents[secondIndex]?.time === time) secondActive += secondEvents[secondIndex++].delta;
		previousTime = time;
	}
	if (overlap > 0) return overlap;

	let closestGap = -Infinity;
	let touches = false;
	firstIndex = 0;
	secondIndex = 0;
	while (firstIndex < firstIntervals.length && secondIndex < secondIntervals.length) {
		const firstStay = firstIntervals[firstIndex];
		const secondStay = secondIntervals[secondIndex];
		const duration = Math.min(firstStay.till, secondStay.till) - Math.max(firstStay.from, secondStay.from);
		if (duration < 0) closestGap = Math.max(closestGap, duration);
		else if (duration === 0) touches = true;
		if (firstStay.till <= secondStay.till) firstIndex += 1;
		if (secondStay.till <= firstStay.till) secondIndex += 1;
	}
	if (Number.isFinite(closestGap)) return closestGap;
	return touches ? 0 : undefined;
}

export async function calculateLocationMatrices(rows, onProgress) {
	const totalSteps = 8;
	const stageFor = {
		clinic: { stage: 'calculateClinicMatrix', step: 5, label: 'Calculate clinic distance matrix' },
		ward: { stage: 'calculateWardMatrix', step: 6, label: 'Calculate ward distance matrix' },
		room: { stage: 'calculateRoomMatrix', step: 7, label: 'Calculate room distance matrix' },
	};
	const clinicStage = stageFor.clinic;
	report(onProgress, { type: 'stage-start', ...clinicStage, totalSteps, detail: 'Indexing location histories and calculating clinic distances.' });
	const patientIDs = new Set();
	const locationFields = ['clinic', 'ward', 'room'];
	const indexes = Object.fromEntries(locationFields.map((field) => [field, new Map()]));
	const ticker = createProgressTicker(onProgress);
	for (let index = 0; index < rows.length; index += 1) {
		const row = rows[index];
		if (row.patientID) {
			patientIDs.add(row.patientID);
			const stay = {
				from: Date.parse(String(row.from ?? '').replace(' ', 'T')) / 1000,
				till: Date.parse(String(row.till ?? '').replace(' ', 'T')) / 1000,
			};
			for (const field of locationFields) {
				const value = row[field];
				if (!value) continue;
				const patientsAtValue = indexes[field].get(value) ?? new Map();
				const patientStays = patientsAtValue.get(row.patientID) ?? [];
				patientStays.push(stay);
				patientsAtValue.set(row.patientID, patientStays);
				indexes[field].set(value, patientsAtValue);
			}
		}
		if ((index + 1) % PROGRESS_CHECK_INTERVAL === 0 || index + 1 === rows.length) {
			await ticker({ type: 'stage-progress', ...clinicStage, totalSteps, current: index + 1, total: rows.length, percent: Math.round((index + 1) / rows.length * 20), detail: `Indexed ${(index + 1).toLocaleString()} of ${rows.length.toLocaleString()} location stays.` }, index + 1 === rows.length);
		}
	}
	const patients = [...patientIDs].sort();
	const matrices = { clinic: new TableMatrix('clinic', true), ward: new TableMatrix('ward', true), room: new TableMatrix('room', true) };
	for (const patient of patients) for (const matrix of Object.values(matrices)) matrix.ensureKey(patient);
	const patientIndex = new Map(patients.map((patient, index) => [patient, index]));
	const contacts = { clinic: new Map(), ward: new Map(), room: new Map() };
	const workByField = Object.fromEntries(locationFields.map((field) => [field, { stayWork: 0, patientPairs: 0 }]));
	for (const field of locationFields) for (const patientsAtValue of indexes[field].values()) {
		const cohorts = [...patientsAtValue.values()];
		const patientCount = cohorts.length;
		const totalStays = cohorts.reduce((sum, stays) => sum + stays.length, 0);
		workByField[field].stayWork += 2 * Math.max(0, patientCount - 1) * totalStays;
		workByField[field].patientPairs += patientCount * (patientCount - 1) / 2;
	}
	const matrixDurations = {};
	for (const field of locationFields) {
		const { stage, step, label } = stageFor[field];
		if (field !== 'clinic') report(onProgress, { type: 'stage-start', stage, step, totalSteps, label, detail: `Computing ${field} contact distances.` });
		const fieldStartedAt = performance.now();
		const fieldWork = workByField[field];
		const totalWork = fieldWork.stayWork + fieldWork.patientPairs;
		let processedStayIntervals = 0;
		let patientPairs = 0;
		let workSinceCheck = 0;
		for (const [value, patientsAtValue] of indexes[field]) {
			const cohort = [...patientsAtValue.entries()].map(([patient, stays]) => [patient, prepareLocationIntervals(stays)]);
			for (let i = 0; i < cohort.length; i += 1) for (let j = i + 1; j < cohort.length; j += 1) {
				const [patient1, stays1] = cohort[i];
				const [patient2, stays2] = cohort[j];
				const index1 = patientIndex.get(patient1);
				const index2 = patientIndex.get(patient2);
				const pairKey = Math.min(index1, index2) * patients.length + Math.max(index1, index2);
				const duration = contactDuration(stays1, stays2);
				if (Number.isFinite(duration)) contacts[field].set(pairKey, Math.max(contacts[field].get(pairKey) ?? -Infinity, duration));
				processedStayIntervals += 2 * (stays1.intervals.length + stays2.intervals.length);
				workSinceCheck += 2 * (stays1.intervals.length + stays2.intervals.length);
				patientPairs += 1;
				if (workSinceCheck >= PROGRESS_CHECK_INTERVAL) {
					workSinceCheck = 0;
					const done = processedStayIntervals + patientPairs;
					const basePercent = field === 'clinic' ? 20 : 0;
					await ticker({ ...progressEvent(stage, step, label, done, totalWork, { pairs: fieldWork.patientPairs, stayComparisons: processedStayIntervals }), totalSteps, percent: basePercent + Math.round((100 - basePercent) * done / Math.max(totalWork, 1)), detail: `Processed ${processedStayIntervals.toLocaleString()} stay intervals across ${patientPairs.toLocaleString()} ${field} candidate pairs.` });
				}
			}
		}
		for (const [pairKey, best] of contacts[field]) {
			const index1 = Math.floor(pairKey / patients.length);
			const index2 = pairKey % patients.length;
			matrices[field].setPair(patients[index1], patients[index2], Math.round(best / 86400));
		}
		matrixDurations[field] = Math.round(performance.now() - fieldStartedAt);
		await ticker({ ...progressEvent(stage, step, label, totalWork, Math.max(totalWork, 1), { pairs: fieldWork.patientPairs, stayComparisons: processedStayIntervals }), totalSteps, percent: 100, detail: `Calculated ${matrices[field].pairCount().toLocaleString()} ${field} contact pairs.` }, true);
		const pairsKey = `${field}Pairs`;
		report(onProgress, {
			type: 'stage-complete', stage, step, totalSteps, label: `${field[0].toUpperCase()}${field.slice(1)} distance matrix complete`,
			message: `Calculated ${matrices[field].pairCount().toLocaleString()} ${field} contact pairs.`,
			[pairsKey]: matrices[field].pairCount(), matrixDurationMs: matrixDurations[field],
		});
	}
	const summary = Object.fromEntries(Object.entries(matrices).map(([type, matrix]) => [`${type}Pairs`, matrix.pairCount()]));
	return { ...matrices, summary, durations: matrixDurations };
}

