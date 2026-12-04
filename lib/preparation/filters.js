import { createProgressTicker, PROGRESS_CHECK_INTERVAL } from './progress.js';
import { summarizeTypingHealth, TYPING_HEALTH_THRESHOLDS } from './typing-health.js';
import { encodeAllele, TYPING_FIELDS, typingAlleleFields } from './alleles.js';

const REQUIRED_TYPING_FIELDS = [...TYPING_FIELDS];
const REQUIRED_LOCATION_FIELDS = ['locationID', 'patientID', 'from', 'till', 'clinic', 'ward', 'room'];

function isPresent(value) {
	return value !== undefined && value !== null && String(value).trim() !== '';
}

function isDecodedAllele(value) {
	if (!isPresent(value)) return false;
	const text = String(value).trim();
	return /^\d+$/.test(text);
}

function datePart(value) {
	if (!isPresent(value)) return null;
	const text = String(value).trim().slice(0, 10);
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
	if (!match) return null;
	const [, yearText, monthText, dayText] = match;
	const year = Number(yearText);
	const month = Number(monthText);
	const day = Number(dayText);
	const parsed = new Date(Date.UTC(year, month - 1, day));
	if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
	return text;
}

function emitProgress(onProgress, event) {
	onProgress?.(event);
}

async function validateRows(rows, requiredFields, idField, label, context, onProgress) {
	const isTyping = label === 'Typing';
	const detail = isTyping ? 'Checking typing columns, record IDs, and allele cells.' : 'Checking location columns and record IDs.';
	emitProgress(onProgress, { type: 'stage-start', ...context, detail });
	if (!Array.isArray(rows)) throw new TypeError(`${label} data must be an array of row objects.`);
	if (rows.length === 0) throw new Error(`${label} data has no records.`);
	const headers = new Set();
	const seenIDs = new Set();
	const ticker = createProgressTicker(onProgress);
	const total = rows.length * (isTyping ? 2 : 1);
	const reportProgress = (current) => ticker({ type: 'stage-progress', ...context, current, total, percent: Math.round(current / total * 100) }, current === total);
	for (let index = 0; index < rows.length; index += 1) {
		const row = rows[index];
		if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`${label} row ${index + 2} is not a record.`);
		for (const key of Object.keys(row)) headers.add(key);
		const id = String(row[idField] ?? '').trim();
		if (!id) throw new Error(`${label} row ${index + 2} has no ${idField}.`);
		if (seenIDs.has(id)) throw new Error(`${label} data contains duplicate ${idField} “${id}”.`);
		seenIDs.add(id);
		if ((index + 1) % PROGRESS_CHECK_INTERVAL === 0 || index + 1 === total) await reportProgress(index + 1);
	}
	const missing = requiredFields.filter((field) => !headers.has(field));
	if (missing.length) throw new Error(`${label} TSV is missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`);
	const alleleFields = isTyping ? typingAlleleFields(headers) : [];
	if (isTyping) {
		for (let index = 0; index < rows.length; index += 1) {
			for (const field of alleleFields) encodeAllele(rows[index][field], index, field);
			const current = rows.length + index + 1;
			if (current % PROGRESS_CHECK_INTERVAL === 0 || current === total) await reportProgress(current);
		}
	}
	emitProgress(onProgress, { type: 'stage-complete', ...context, message: `Validated ${new Intl.NumberFormat().format(rows.length)} ${label.toLowerCase()} records and required columns.`, typingRows: isTyping ? rows.length : undefined, locationRows: isTyping ? undefined : rows.length });
	return alleleFields;
}

async function filterWithProgress(rows, predicate, context, onProgress, { offset = 0, scale = 100 } = {}) {
	const kept = [];
	const ticker = createProgressTicker(onProgress);
	for (let index = 0; index < rows.length; index += 1) {
		const result = predicate(rows[index], index);
		if (result) kept.push(result === true ? rows[index] : result);
		if ((index + 1) % PROGRESS_CHECK_INTERVAL === 0 || index + 1 === rows.length) {
			const fraction = rows.length ? (index + 1) / rows.length : 1;
			await ticker({ type: 'stage-progress', ...context, current: index + 1, total: rows.length, percent: Math.min(100, Math.round(offset + fraction * scale)) }, index + 1 === rows.length);
		}
	}
	return kept;
}

function stageStart(onProgress, stage, step, totalSteps, label, detail, typingRows, locationRows) {
	emitProgress(onProgress, { type: 'stage-start', stage, step, totalSteps, label, detail, typingRows, locationRows });
}

function stageComplete(onProgress, stage, message, before, typing, locations, extra = {}) {
	emitProgress(onProgress, {
		type: 'stage-complete', stage, message,
		typingRows: typing.length, locationRows: locations.length,
		removedTyping: before.typingRows - typing.length,
		removedLocations: before.locationRows - locations.length,
		...extra,
	});
}

function meetsDateBound(value, bound, side) {
	const date = datePart(value);
	// The optional date check owns invalid or missing dates. Preserve those rows
	// here just as the legacy date-window filter did.
	return !date || (side === 'from' ? date >= bound : date <= bound);
}

function summarize(typing, locations) {
	return { typingRows: typing.length, locationRows: locations.length };
}

export { parseTSV, parseTSVStream } from './tsv.js';

function normalizeRows(rows) {
	if (!Array.isArray(rows)) return rows;
	return rows.map((row) => {
		if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
		return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]));
	});
}

/**
 * Apply preparation filters to row-array TSV data.
 * Progress events use stage-start, stage-progress, and stage-complete types.
 */
export async function filterPreparationData(typingRows, locationRows, settings = {}, onProgress) {
	const totalSteps = 11;
	let typing = normalizeRows(typingRows);
	let locations = normalizeRows(locationRows);
	const alleleFields = await validateRows(typing, REQUIRED_TYPING_FIELDS, 'sequenceID', 'Typing', { stage: 'validateTyping', step: 1, totalSteps, label: 'Validate typing data' }, onProgress);
	await validateRows(locations, REQUIRED_LOCATION_FIELDS, 'locationID', 'Location', { stage: 'validateLocations', step: 2, totalSteps, label: 'Validate location data' }, onProgress);
	const from = datePart(settings.from);
	const till = datePart(settings.till);
	if (!from || !till) throw new Error('Choose valid start and end dates.');
	if (from > till) throw new Error('The start date must be on or before the end date.');

	let before = summarize(typing, locations);
	stageStart(onProgress, 'dateFrom', 3, totalSteps, 'Apply start date', `Keeping sample and stay dates on or after ${from}.`, typing.length, locations.length);
	typing = await filterWithProgress(typing, (row) => meetsDateBound(row.sampleDate, from, 'from'), { stage: 'dateFrom', step: 3, totalSteps, label: 'Apply start date', workPerRow: 1 }, onProgress, { scale: 50 });
	locations = await filterWithProgress(locations, (row) => meetsDateBound(row.from, from, 'from') && meetsDateBound(row.till, from, 'from'), { stage: 'dateFrom', step: 3, totalSteps, label: 'Apply start date', workPerRow: 2 }, onProgress, { offset: 50, scale: 50 });
	stageComplete(onProgress, 'dateFrom', 'Applied the inclusive start date.', before, typing, locations);

	before = summarize(typing, locations);
	stageStart(onProgress, 'dateTill', 4, totalSteps, 'Apply end date', `Keeping sample and stay dates on or before ${till}.`, typing.length, locations.length);
	typing = await filterWithProgress(typing, (row) => meetsDateBound(row.sampleDate, till, 'till'), { stage: 'dateTill', step: 4, totalSteps, label: 'Apply end date', workPerRow: 1 }, onProgress, { scale: 50 });
	locations = await filterWithProgress(locations, (row) => meetsDateBound(row.from, till, 'till') && meetsDateBound(row.till, till, 'till'), { stage: 'dateTill', step: 4, totalSteps, label: 'Apply end date', workPerRow: 2 }, onProgress, { offset: 50, scale: 50 });
	stageComplete(onProgress, 'dateTill', 'Applied the inclusive end date; location stays must fit fully inside the date window.', before, typing, locations);

	before = summarize(typing, locations);
	stageStart(onProgress, 'validDates', 5, totalSteps, 'Check dates', settings['date-required'] ? 'Removing missing, invalid, or placeholder dates.' : 'Date checks are off; records with invalid or missing dates remain eligible.', typing.length, locations.length);
	if (settings['date-required']) {
		typing = await filterWithProgress(typing, (row) => {
			const date = datePart(row.sampleDate);
			return date !== null && !date.startsWith('4000-');
		}, { stage: 'validDates', step: 5, totalSteps, label: 'Check dates', workPerRow: 1 }, onProgress, { scale: 50 });
		locations = await filterWithProgress(locations, (row) => {
			const start = datePart(row.from);
			const end = datePart(row.till);
			return start !== null && end !== null && !start.startsWith('4000-') && !end.startsWith('4000-');
		}, { stage: 'validDates', step: 5, totalSteps, label: 'Check dates', workPerRow: 2 }, onProgress, { offset: 50, scale: 50 });
	}
	stageComplete(onProgress, 'validDates', settings['date-required'] ? 'Checked sample dates and both movement dates.' : 'Skipped date validity checks.', before, typing, locations);
	const rowHealth = summarizeTypingHealth(typing).rows;

	const rowThreshold = Number(settings['row-filter'] ?? 0);
	if (!Number.isFinite(rowThreshold) || rowThreshold < 0 || rowThreshold > 100) throw new Error('Rows filter must be between 0 and 100 percent.');
	before = summarize(typing, locations);
	stageStart(onProgress, 'typingRows', 6, totalSteps, 'Filter typing rows', `${rowThreshold}% minimum decoded allele calls per sample.`, typing.length, locations.length);
	if (rowThreshold > 0) {
		const minimumDecoded = Math.max(1, Math.ceil(alleleFields.length * rowThreshold / 100));
		typing = await filterWithProgress(typing, (row) => alleleFields.filter((field) => isDecodedAllele(row[field])).length >= minimumDecoded, { stage: 'typingRows', step: 6, totalSteps, label: 'Filter typing rows', workPerRow: alleleFields.length }, onProgress);
	}
	stageComplete(onProgress, 'typingRows', rowThreshold ? `Kept samples with at least ${rowThreshold}% decoded allele calls.` : 'No minimum row completeness threshold was applied.', before, typing, locations);
	const columnHealth = summarizeTypingHealth([], typing).columns;
	const typingHealth = { thresholds: TYPING_HEALTH_THRESHOLDS, rows: rowHealth, columns: columnHealth };

	const columnThreshold = Number(settings['column-filter'] ?? 0);
	if (!Number.isFinite(columnThreshold) || columnThreshold < 0 || columnThreshold > 100) throw new Error('Columns filter must be between 0 and 100 percent.');
	let retainedAlleleFields = [...alleleFields];
	before = summarize(typing, locations);
	stageStart(onProgress, 'typingColumns', 7, totalSteps, 'Filter allele columns', columnThreshold ? `${columnThreshold}% minimum decoded calls per allele column.` : 'Column filtering is off; keeping all allele columns.', typing.length, locations.length);
	if (columnThreshold > 0) {
		const minimumDecoded = Math.max(1, Math.ceil(typing.length * columnThreshold / 100));
		const counts = new Map(alleleFields.map((field) => [field, 0]));
		const ticker = createProgressTicker(onProgress);
		for (let index = 0; index < typing.length; index += 1) {
			for (const field of alleleFields) if (isDecodedAllele(typing[index][field])) counts.set(field, counts.get(field) + 1);
			if ((index + 1) % PROGRESS_CHECK_INTERVAL === 0 || index + 1 === typing.length) {
				await ticker({ type: 'stage-progress', stage: 'typingColumns', step: 7, totalSteps, label: 'Filter allele columns', current: index + 1, total: typing.length, percent: Math.round((index + 1) / typing.length * 50) }, index + 1 === typing.length);
			}
		}
		retainedAlleleFields = alleleFields.filter((field) => counts.get(field) >= minimumDecoded);
		const retained = new Set(retainedAlleleFields);
		typing = await filterWithProgress(typing, (row) => Object.fromEntries(Object.entries(row).filter(([field]) => TYPING_FIELDS.has(field) || retained.has(field))), { stage: 'typingColumns', step: 7, totalSteps, label: 'Filter allele columns', workPerRow: Object.keys(typing[0] ?? {}).length }, onProgress, { offset: 50, scale: 50 });
	}
	stageComplete(onProgress, 'typingColumns', columnThreshold ? `Retained ${new Intl.NumberFormat().format(retainedAlleleFields.length)} allele columns.` : `Kept all ${new Intl.NumberFormat().format(retainedAlleleFields.length)} allele columns.`, before, typing, locations, { alleleColumns: retainedAlleleFields.length, typingHealth });

	for (const [index, [field, setting]] of [['clinic', 'clinic-required'], ['ward', 'ward-required'], ['room', 'room-required']].entries()) {
		const stage = `location${field[0].toUpperCase()}${field.slice(1)}`;
		const step = 8 + index;
		before = summarize(typing, locations);
		stageStart(onProgress, stage, step, totalSteps, `Check ${field}`, settings[setting] ? `Requiring ${field} for each movement record.` : `The ${field} requirement is off.`, typing.length, locations.length);
		if (settings[setting]) locations = await filterWithProgress(locations, (row) => isPresent(row[field]), { stage, step, totalSteps, label: `Check ${field}`, workPerRow: 1 }, onProgress);
		stageComplete(onProgress, stage, settings[setting] ? `Applied the ${field} requirement.` : `Skipped the ${field} requirement.`, before, typing, locations);
	}

	before = summarize(typing, locations);
	stageStart(onProgress, 'sharedPatients', 11, totalSteps, 'Match patients', 'Keeping records only for patients present in both filtered datasets.', typing.length, locations.length);
	const typingPatients = new Set();
	const locationPatients = new Set();
	const scanTotal = typing.length + locations.length;
	const ticker = createProgressTicker(onProgress);
	let scanned = 0;
	for (const [rows, patientSet] of [[typing, typingPatients], [locations, locationPatients]]) {
		for (const row of rows) {
			if (isPresent(row.patientID)) patientSet.add(String(row.patientID).trim());
			scanned += 1;
			if (scanned % PROGRESS_CHECK_INTERVAL === 0 || scanned === scanTotal) {
				await ticker({ type: 'stage-progress', stage: 'sharedPatients', step: 11, totalSteps, label: 'Match patients', current: scanned, total: scanTotal, percent: Math.round(scanned / scanTotal * 50) }, scanned === scanTotal);
			}
		}
	}
	const sharedPatients = new Set([...typingPatients].filter((patientID) => locationPatients.has(patientID)));
	typing = await filterWithProgress(typing, (row) => sharedPatients.has(String(row.patientID ?? '').trim()), { stage: 'sharedPatients', step: 11, totalSteps, label: 'Match patients', workPerRow: 1 }, onProgress, { offset: 50, scale: 25 });
	locations = await filterWithProgress(locations, (row) => sharedPatients.has(String(row.patientID ?? '').trim()), { stage: 'sharedPatients', step: 11, totalSteps, label: 'Match patients', workPerRow: 1 }, onProgress, { offset: 75, scale: 25 });
	stageComplete(onProgress, 'sharedPatients', `Matched ${new Intl.NumberFormat().format(sharedPatients.size)} patients across both datasets.`, before, typing, locations, { patients: sharedPatients.size });
	if (!typing.length || !locations.length) throw new Error('No shared patient records remain after filtering. Check that patientID values match in both files, then check the date, completeness, and location filters.');

	return { typing, locations, typingHealth, summary: { ...summarize(typing, locations), patients: sharedPatients.size, alleleColumns: retainedAlleleFields.length } };
}
