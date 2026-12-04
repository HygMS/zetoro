import { expect, test } from 'bun:test';
import { calculatePreparationMatrices, pseudonymizePreparationData, serializePreparationBundle, serializePreparationBundleBlob, serializePreparationBundleChunks, serializePreparationTableFiles } from '../../../lib/preparation/matrices.js';

function tableValue(matrix, rowKey, columnKey) {
	if (Array.isArray(matrix.lines)) {
		const lines = matrix.lines;
		const columns = lines[0].split('\t').slice(1);
		const row = lines.find((line) => line.startsWith(`${rowKey}\t`));
		if (!row) return undefined;
		const value = row.split('\t')[columns.indexOf(columnKey) + 1];
		return value === '' ? undefined : Number(value);
	}
	const lines = matrix.tabline().split('\n');
	const columns = lines[0].split('\t');
	const row = lines.find((line, index) => index > 0 && line.startsWith(`${rowKey}\t`));
	if (!row) return undefined;
	const value = row.split('\t')[columns.indexOf(columnKey)];
	return value === '' || value === undefined ? undefined : Number(value);
}

function dateAt(day) {
	return new Date(Date.UTC(2024, 0, 1 + day)).toISOString().slice(0, 10);
}

function legacyMerge(existing, next) {
	if (existing === undefined || !Number.isFinite(existing) || existing === 0) return next;
	if (existing > 0 && next > 0) return existing + next;
	if (existing > 0 && next < 0) return existing;
	if (existing < 0 && next > 0) return next;
	if (existing < 0 && next < 0) return Math.max(existing, next);
	return existing;
}

function legacyLocationDistance(firstStays, secondStays, field) {
	const durationsByLocation = new Map();
	for (const first of firstStays) for (const second of secondStays) {
		if (!first[field] || first[field] !== second[field]) continue;
		const from1 = Date.parse(first.from.replace(' ', 'T')) / 1000;
		const till1 = Date.parse(first.till.replace(' ', 'T')) / 1000;
		const from2 = Date.parse(second.from.replace(' ', 'T')) / 1000;
		const till2 = Date.parse(second.till.replace(' ', 'T')) / 1000;
		const duration = Math.min(till1, till2) - Math.max(from1, from2);
		durationsByLocation.set(first[field], legacyMerge(durationsByLocation.get(first[field]), duration));
	}
	const best = Math.max(...durationsByLocation.values());
	return Number.isFinite(best) ? Math.round(best / 86400) : undefined;
}

test('pseudonymization preserves links across typing and location data and can be disabled', async () => {
	const data = {
		typing: [{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', a: '1' }],
		locations: [{ locationID: 'l1', patientID: 'p1', from: '2024-01-01', till: '2024-01-02', clinic: 'c1', ward: 'w1', room: '' }],
	};
	const typingRow = data.typing[0];
	const locationRow = data.locations[0];
	expect(await pseudonymizePreparationData(data, { enabled: true })).toBe(data);
	expect(data.typing[0]).toBe(typingRow);
	expect(data.locations[0]).toBe(locationRow);
	expect(data.typing[0].sequenceID).toMatch(/^seq\d{5}$/);
	expect(data.locations[0].locationID).toMatch(/^loc\d{5}$/);
	expect(data.typing[0].patientID).toMatch(/^pat\d{4}$/);
	expect(data.typing[0].patientID).toBe(data.locations[0].patientID);
	expect(data.locations[0].clinic).toMatch(/^c\d{3}$/);
	expect(data.locations[0].room).toBe('');

	const untouched = { typing: [{ sequenceID: 's2', patientID: 'p2' }], locations: [] };
	await pseudonymizePreparationData(untouched, { enabled: false });
	expect(untouched.typing[0].sequenceID).toBe('s2');
});

test('date, typing, and location matrices match legacy distance behavior and serialize legacy table names', async () => {
	const data = {
		typing: [
			{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', a: '1', b: 'MISS' },
			{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-03', a: '2', b: '9' },
			{ sequenceID: 's3', patientID: 'p3', sampleDate: '2024-01-05', a: '1', b: '9' },
		],
		locations: [
			{ locationID: 'l1', patientID: 'p1', from: '2024-01-01', till: '2024-01-10', clinic: 'c', ward: 'w', room: 'r' },
			{ locationID: 'l2', patientID: 'p2', from: '2024-01-05', till: '2024-01-15', clinic: 'c', ward: 'w', room: 'r' },
			{ locationID: 'l3', patientID: 'p3', from: '2024-01-13', till: '2024-01-15', clinic: 'c', ward: 'w', room: 'other' },
		],
	};
	const { bundle, summary } = await calculatePreparationMatrices(data, { 'distance-count': [], 'germ-name': 'Test organism' });
	expect(tableValue(bundle.dateMatrix, 's2', 's1')).toBe(2);
	expect(tableValue(bundle.typingMatrix, 's2', 's1')).toBe(1); // unweighted MISS does not add a difference
	expect(tableValue(bundle.typingMatrix, 's3', 's1') ?? 0).toBe(0);
	expect(tableValue(bundle.clinic, 'p2', 'p1')).toBe(5);
	expect(tableValue(bundle.ward, 'p3', 'p1')).toBe(-3);
	expect(tableValue(bundle.room, 'p3', 'p1')).toBeUndefined(); // different rooms do not make a room contact
	expect(summary.typingPairs).toBe(3);
	expect(summary.clinicPairs).toBe(3);
	expect(bundle.info.data.schemaLength.value).toBe(2);
	expect(bundle.info.data.germName.value).toBe('Test organism');
	const tsv = await serializePreparationBundle(bundle);
	for (const matrixName of ['dateMatrix', 'typingMatrix', 'sequencePatientMap', 'info', 'clinic', 'ward', 'room']) expect(tsv.includes(`${matrixName}\t`)).toBe(true);
	const chunks = [];
	for await (const chunk of serializePreparationBundleChunks(bundle)) chunks.push(chunk);
	expect(chunks.join('')).toBe(tsv);
	expect(await (await serializePreparationBundleBlob(bundle)).text()).toBe(tsv);
	const files = await serializePreparationTableFiles(bundle);
	expect(Object.keys(files).sort()).toEqual(['clinic', 'dateMatrix', 'info', 'room', 'sequencePatientMap', 'typingMatrix', 'ward']);
	for (const [name, file] of Object.entries(files)) expect(file.split('\n', 1)[0].startsWith(`${name}\t`)).toBe(true);
});

test('selected error-marker combinations contribute to typing distance while V-V mismatches always count', async () => {
	const data = {
		typing: [
			{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', vv: '1', vm: 'MISS', vf: 'FAIL', mm: 'MISS', mf: 'MISS', ff: 'FAIL' },
			{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-03', vv: '2', vm: '3', vf: '4', mm: 'MISS', mf: 'FAIL', ff: 'FAIL' },
		],
		locations: [],
	};
	const ignored = await calculatePreparationMatrices(data, { 'distance-count': [] });
	const counted = await calculatePreparationMatrices(data, { 'distance-count': ['CALL-MISS', 'CALL-FAIL', 'MISS-MISS', 'MISS-FAIL', 'FAIL-FAIL'] });
	expect(tableValue(ignored.bundle.typingMatrix, 's2', 's1')).toBe(1);
	expect(tableValue(counted.bundle.typingMatrix, 's2', 's1')).toBe(6);
	const selected = await calculatePreparationMatrices(data, { 'distance-count': ['CALL-MISS', 'MISS-FAIL'] });
	expect(tableValue(selected.bundle.typingMatrix, 's2', 's1')).toBe(3);
});

test('fractional marker weights sum across loci and round once per pair, with explicit zero overriding distanceCount', async () => {
	const data = {
		typing: [
			{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', vv: '1', vm: 'MISS', vf: 'FAIL', mm: 'MISS', mf: 'MISS', ff: 'FAIL' },
			{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-02', vv: '2', vm: '3', vf: '4', mm: 'MISS', mf: 'FAIL', ff: 'FAIL' },
		],
		locations: [],
	};
	const weighted = await calculatePreparationMatrices(data, {
		'distance-count': ['CALL-MISS', 'CALL-FAIL'],
		'call-miss': 0.5,
		'call-fail': 0.3,
		'miss-fail': 0.2,
		'miss-miss': 0.5,
		'fail-fail': 0.5,
	});
	// CALL-CALL is 1; marker totals add to 2.0 and are rounded once.
	expect(tableValue(weighted.bundle.typingMatrix, 's2', 's1')).toBe(3);
	const zeroOverride = await calculatePreparationMatrices(data, {
		'distance-count': ['CALL-MISS'],
		'call-miss': 0,
		'distance-weight-overrides': ['call-miss'],
	});
	expect(tableValue(zeroOverride.bundle.typingMatrix, 's2', 's1')).toBe(1);
});

test('MISS and FAIL input markers contribute according to selected combinations', async () => {
	const data = {
		typing: [
			{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', a: 'MISS', b: 'FAIL' },
			{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-02', a: '1', b: 'MISS' },
		],
		locations: [],
	};
	const result = await calculatePreparationMatrices(data, { 'distance-count': ['CALL-MISS', 'MISS-FAIL'] });
	expect(tableValue(result.bundle.typingMatrix, 's2', 's1')).toBe(2);
	const invalid = { typing: data.typing.map((row) => ({ ...row, b: 'unknown' })), locations: [] };
	await expect(calculatePreparationMatrices(invalid, { 'distance-count': [] })).rejects.toThrow(/Expected a nonnegative integer, MISS, or FAIL/);
});

test('shared-location indexing preserves multi-stay overlap sums and closest-gap results', async () => {
	const data = {
		typing: [
			{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', a: '1' },
			{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-02', a: '1' },
			{ sequenceID: 's3', patientID: 'p3', sampleDate: '2024-01-03', a: '1' },
			{ sequenceID: 's4', patientID: 'p4', sampleDate: '2024-01-04', a: '1' },
		],
		locations: [
			{ locationID: 'l1', patientID: 'p1', from: '2024-01-01', till: '2024-01-10', clinic: 'A', ward: '', room: '' },
			{ locationID: 'l2', patientID: 'p1', from: '2024-01-20', till: '2024-01-25', clinic: 'A', ward: '', room: '' },
			{ locationID: 'l3', patientID: 'p2', from: '2024-01-05', till: '2024-01-12', clinic: 'A', ward: '', room: '' },
			{ locationID: 'l4', patientID: 'p2', from: '2024-01-22', till: '2024-01-23', clinic: 'A', ward: '', room: '' },
			{ locationID: 'l5', patientID: 'p3', from: '2024-01-01', till: '2024-01-02', clinic: 'B', ward: '', room: '' },
			{ locationID: 'l6', patientID: 'p3', from: '2024-01-20', till: '2024-01-21', clinic: 'B', ward: '', room: '' },
			{ locationID: 'l7', patientID: 'p4', from: '2024-01-05', till: '2024-01-06', clinic: 'B', ward: '', room: '' },
			{ locationID: 'l8', patientID: 'p4', from: '2024-01-24', till: '2024-01-25', clinic: 'B', ward: '', room: '' },
		],
	};
	const { bundle } = await calculatePreparationMatrices(data, {});
	expect(tableValue(bundle.clinic, 'p2', 'p1')).toBe(6); // positive overlaps for the same clinic are summed
	expect(tableValue(bundle.clinic, 'p4', 'p3')).toBe(-3); // the closest of multiple gaps is retained
	expect(bundle.ward.pairCount()).toBe(0);
	expect(bundle.room.pairCount()).toBe(0);
});

test('location aggregation keeps the closest gap when some stay pairs only touch', async () => {
	const data = {
		typing: [
			{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', a: '1' },
			{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-02', a: '1' },
		],
		locations: [
			{ locationID: 'l1', patientID: 'p1', from: '2024-01-01', till: '2024-01-02', clinic: 'A', ward: '', room: '' },
			{ locationID: 'l2', patientID: 'p1', from: '2024-01-10', till: '2024-01-11', clinic: 'A', ward: '', room: '' },
			{ locationID: 'l3', patientID: 'p2', from: '2024-01-02', till: '2024-01-03', clinic: 'A', ward: '', room: '' },
			{ locationID: 'l4', patientID: 'p2', from: '2024-01-15', till: '2024-01-16', clinic: 'A', ward: '', room: '' },
		],
	};
	const { bundle } = await calculatePreparationMatrices(data, {});
	// The touching pair does not mask the nearest strictly negative gap (-4 days).
	expect(tableValue(bundle.clinic, 'p2', 'p1')).toBe(-4);
});

test('interval aggregation matches exhaustive legacy stay-pair results on deterministic edge cases', async () => {
	const cases = [
		[
			[[0, 8, 'A', 'W1', 'R1'], [12, 16, 'A', 'W2', 'R2']],
			[[3, 10, 'A', 'W1', 'R1'], [13, 15, 'A', 'W2', 'R2']],
		],
		[
			[[0, 1, 'A', 'W', 'R'], [9, 10, 'A', 'W', 'R']],
			[[1, 2, 'A', 'W', 'R'], [14, 15, 'A', 'W', 'R']],
		],
		[
			[[2, 7, 'A', 'W', 'R'], [2, 7, 'A', 'W', 'R'], [10, 12, 'B', 'W', 'R']],
			[[4, 9, 'A', 'W', 'R'], [4, 9, 'A', 'W', 'R'], [11, 13, 'B', 'W', 'R']],
		],
		[
			[[8, 3, 'A', 'W', 'R'], [14, 18, 'B', 'W', 'R']],
			[[5, 10, 'A', 'W', 'R'], [19, 15, 'B', 'W', 'R']],
		],
	];
	for (const [first, second] of cases) {
		const stays = (patient, definitions) => definitions.map(([from, till, clinic, ward, room], index) => ({
			locationID: `${patient}-l${index}`,
			patientID: patient,
			from: dateAt(from),
			till: dateAt(till),
			clinic,
			ward,
			room,
		}));
		const firstStays = stays('p1', first);
		const secondStays = stays('p2', second);
		const { bundle } = await calculatePreparationMatrices({
			typing: [
				{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', a: '1' },
				{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-02', a: '1' },
			],
			locations: [...firstStays, ...secondStays],
		}, {});
		for (const field of ['clinic', 'ward', 'room']) {
			expect(tableValue(bundle[field], 'p2', 'p1')).toBe(legacyLocationDistance(firstStays, secondStays, field));
		}
	}
});

test('typing matrices keep sorted lower-triangle output and handle invalid dates', async () => {
	const { bundle } = await calculatePreparationMatrices({
		typing: [
			{ sequenceID: 'z', patientID: 'p3', sampleDate: '2024-01-03', allele: 'MISS' },
			{ sequenceID: 'a', patientID: 'p1', sampleDate: '2024-01-01', allele: '1' },
			{ sequenceID: 'm', patientID: 'p2', sampleDate: 'invalid', allele: '2' },
		],
		locations: [],
	}, {});
	expect(bundle.typingMatrix.lines.join('\n')).toBe('typingMatrix\ta\tm\tz\na\t\t\t\nm\t1\t\t\nz\t0\t0\t');
	expect(tableValue(bundle.dateMatrix, 'z', 'a')).toBe(2);
	expect(tableValue(bundle.dateMatrix, 'm', 'a')).toBeUndefined();
	expect(tableValue(bundle.dateMatrix, 'z', 'm')).toBeUndefined();
});

test('direct matrix calculation reports a blank allele using the original row order', async () => {
	await expect(calculatePreparationMatrices({
		typing: [
			{ sequenceID: 'z', patientID: 'p1', sampleDate: '2024-01-01', allele: '0' },
			{ sequenceID: 'a', patientID: 'p2', sampleDate: '2024-01-02', allele: '' },
		],
		locations: [],
	})).rejects.toThrow(/Typing row 3 has an empty allele cell in “allele”/);
});

test('empty and single-sample typing inputs produce valid zero-pair matrices', async () => {
	const empty = await calculatePreparationMatrices({ typing: [], locations: [] }, {});
	expect(empty.bundle.dateMatrix.pairCount()).toBe(0);
	expect(empty.bundle.typingMatrix.pairCount()).toBe(0);
	expect(empty.bundle.dateMatrix.lines.join('\n')).toBe('dateMatrix\n');
	const single = await calculatePreparationMatrices({
		typing: [{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', allele: '1' }],
		locations: [],
	}, {});
	expect(single.bundle.dateMatrix.pairCount()).toBe(0);
	expect(single.bundle.typingMatrix.pairCount()).toBe(0);
	expect(single.bundle.typingMatrix.lines.join('\n')).toBe('typingMatrix\ts1\ns1\t');
});

test('invalid stay dates follow the legacy behavior and do not create contact distances', async () => {
	const data = {
		typing: [
			{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', a: '1' },
			{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-02', a: '1' },
		],
		locations: [
			{ locationID: 'l1', patientID: 'p1', from: 'invalid', till: '2024-01-02', clinic: 'A', ward: '', room: '' },
			{ locationID: 'l2', patientID: 'p2', from: '2024-01-01', till: '2024-01-02', clinic: 'A', ward: '', room: '' },
		],
	};
	const { bundle } = await calculatePreparationMatrices(data, {});
	expect(tableValue(bundle.clinic, 'p2', 'p1')).toBeUndefined();
});

test('matrix serialization keeps legacy table headers even when a distance type has no contact pairs', async () => {
	const data = {
		typing: [{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', a: '1' }],
		locations: [{ locationID: 'l1', patientID: 'p1', from: '2024-01-01', till: '2024-01-02', clinic: 'c', ward: 'w', room: '' }],
	};
	const { bundle } = await calculatePreparationMatrices(data, {});
	const tsv = await serializePreparationBundle(bundle);
	for (const [name, id] of [['dateMatrix', 's1'], ['typingMatrix', 's1'], ['clinic', 'p1'], ['ward', 'p1'], ['room', 'p1']]) {
		expect(tsv.includes(`${name}\t${id}`)).toBe(true); // remains parseable by the legacy table loader when it has no pairs
	}
});
