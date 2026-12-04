import { expect, test } from 'bun:test';
import { filterPreparationData, parseTSV, parseTSVStream } from '../../../lib/preparation/filters.js';

const defaults = {
	from: '2024-01-01',
	till: '2024-01-31',
	'date-required': true,
	'row-filter': 0,
	'column-filter': 0,
	'clinic-required': false,
	'ward-required': false,
	'room-required': false,
};

const location = (locationID, patientID, overrides = {}) => ({
	locationID, patientID, from: '2024-01-01', till: '2024-01-31', clinic: 'Clinic', ward: 'Ward', room: 'Room', ...overrides,
});

test('date window includes both boundary dates and intersects patients across files', async () => {
	const typing = [
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', a: '1' },
		{ sequenceID: 's2', patientID: 'p1', sampleDate: '2024-01-31', a: '2' },
		{ sequenceID: 's3', patientID: 'p2', sampleDate: '2024-02-01', a: '3' },
	];
	const locations = [location('l1', 'p1'), location('l2', 'p2')];
	const events = [];
	const result = await filterPreparationData(typing, locations, defaults, (event) => events.push(event));
	expect(result.typing.map((row) => row.sequenceID)).toEqual(['s1', 's2']);
	expect(result.locations.map((row) => row.locationID)).toEqual(['l1']);
	expect(result.summary.patients).toBe(1);
	expect(Object.hasOwn(result, 'stages')).toBe(false);
	expect(typing.length).toBe(3); // the input rows are left untouched
	expect(events.filter((event) => event.type === 'stage-start').length).toBe(11);
	expect(events.some((event) => event.type === 'stage-progress' && event.percent > 0)).toBe(true);
	expect(events.some((event) => event.type === 'stage-complete' && event.stage === 'sharedPatients')).toBe(true);
});

test('typing health uses date-filtered rows and post-row-filter data for column drops', async () => {
	const typing = [
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-05', a: 'MISS', b: '1' },
		{ sequenceID: 's2', patientID: 'p1', sampleDate: '2024-01-06', a: '1', b: '2' },
		{ sequenceID: 's3', patientID: 'p1', sampleDate: '2023-12-31', a: 'MISS', b: 'FAIL' },
	];
	const result = await filterPreparationData(typing, [location('l1', 'p1')], { ...defaults, 'row-filter': 90 });
	expect(result.typingHealth.rows.ANY).toEqual([0, 1, 1, 1, 1]);
	expect(result.typingHealth.columns.ANY).toEqual([0, 0, 0, 0, 0]);
});

test('date validation, row completeness, column completeness, and location requirements are applied', async () => {
	const typing = [
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-05', a: '1', b: '2', c: 'MISS' },
		{ sequenceID: 's2', patientID: 'p1', sampleDate: '2024-01-06', a: '1', b: 'FAIL', c: '3' },
		{ sequenceID: 's3', patientID: 'p1', sampleDate: '4000-01-01', a: 'MISS', b: 'FAIL', c: 'MISS' },
	];
	const locations = [
		location('l1', 'p1'),
		location('l2', 'p1', { room: '  ' }),
	];
	const result = await filterPreparationData(typing, locations, {
		...defaults, 'row-filter': 66, 'column-filter': 100, 'room-required': true,
	});
	expect(result.typing.map((row) => row.sequenceID)).toEqual(['s1', 's2']);
	expect(result.summary.alleleColumns).toBe(1);
	expect(result.locations.map((row) => row.locationID)).toEqual(['l1']);
});

test('any positive row completeness threshold requires at least one decoded allele', async () => {
	const typing = [
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-05', a: 'MISS' },
		{ sequenceID: 's2', patientID: 'p1', sampleDate: '2024-01-06', a: '1' },
	];
	const result = await filterPreparationData(typing, [location('l1', 'p1')], { ...defaults, 'row-filter': 1 });
	expect(result.typing.map((row) => row.sequenceID)).toEqual(['s2']);
});

test('any positive column completeness threshold drops entirely missing alleles', async () => {
	const typing = [
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-05', missing: 'MISS', present: '1' },
		{ sequenceID: 's2', patientID: 'p1', sampleDate: '2024-01-06', missing: 'MISS', present: '2' },
	];
	const result = await filterPreparationData(typing, [location('l1', 'p1')], { ...defaults, 'column-filter': 1 });
	expect(result.summary.alleleColumns).toBe(1);
	expect(result.typing.every((row) => !Object.hasOwn(row, 'missing'))).toBe(true);
});

test('MISS and FAIL markers do not count as decoded calls for row or column completeness', async () => {
	const typing = [
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-05', a: 'MISS', b: '1', c: '2' },
		{ sequenceID: 's2', patientID: 'p1', sampleDate: '2024-01-06', a: '0', b: '2', c: '3' },
		{ sequenceID: 's3', patientID: 'p1', sampleDate: '2024-01-07', a: 'FAIL', b: '1', c: '2' },
	];
	const rows = await filterPreparationData(typing, [location('l1', 'p1')], { ...defaults, 'row-filter': 75 });
	expect(rows.typing.map((row) => row.sequenceID)).toEqual(['s2']);
	const columns = await filterPreparationData(typing, [location('l1', 'p1')], { ...defaults, 'column-filter': 100 });
	expect(columns.summary.alleleColumns).toBe(2);
	expect(columns.typing.every((row) => !Object.hasOwn(row, 'a'))).toBe(true);
});

test('row and column completeness thresholds round fractional call counts up at boundaries', async () => {
	const typing = [
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-05', a: '1', b: 'MISS', c: 'MISS' },
		{ sequenceID: 's2', patientID: 'p1', sampleDate: '2024-01-06', a: '1', b: '2', c: 'MISS' },
		{ sequenceID: 's3', patientID: 'p1', sampleDate: '2024-01-07', a: '1', b: '2', c: '3' },
	];
	const locations = [location('l1', 'p1')];
	const expectedRows = new Map([[0, ['s1', 's2', 's3']], [33, ['s1', 's2', 's3']], [34, ['s2', 's3']], [67, ['s3']], [100, ['s3']]]);
	for (const [threshold, expected] of expectedRows) {
		const result = await filterPreparationData(typing, locations, { ...defaults, 'row-filter': threshold });
		expect(result.typing.map((row) => row.sequenceID)).toEqual(expected);
	}
	const expectedColumns = new Map([[0, 3], [33, 3], [34, 2], [66, 2], [67, 1], [100, 1]]);
	for (const [threshold, expected] of expectedColumns) {
		const result = await filterPreparationData(typing, locations, { ...defaults, 'column-filter': threshold });
		expect(result.summary.alleleColumns).toBe(expected);
	}
});

test('date checks off preserves invalid-date records and partial stays remain outside the window', async () => {
	const typing = [{ sequenceID: 's1', patientID: 'p1', sampleDate: 'not-a-date', a: '0' }];
	const locations = [location('l1', 'p1', { from: '2023-12-31' }), location('l2', 'p1')];
	const result = await filterPreparationData(typing, locations, { ...defaults, 'date-required': false });
	expect(result.typing.length).toBe(1);
	expect(result.locations.map((row) => row.locationID)).toEqual(['l2']);
});

test('TSV parsing preserves blank cells and reports malformed headers and rows', () => {
	expect(parseTSV('\uFEFFid\tvalue\r\n1\t\r\n2\tx\r\n')).toEqual([
		{ id: '1', value: '' }, { id: '2', value: 'x' },
	]);
	expect(() => parseTSV('id\tid\n1\t2')).toThrow(/duplicate column/);
	expect(() => parseTSV('id\tvalue\n1\tx\textra')).toThrow(/more cells than the header/);
});

test('both TSV parsers trim cell boundaries and preserve internal whitespace', async () => {
	const text = ' id \t value \t blank\n 1 \t hello  world \t  \n';
	const expected = [{ id: '1', value: 'hello  world', blank: '' }];
	expect(parseTSV(text)).toEqual(expected);
	expect(await parseTSVStream(new Blob([text]))).toEqual(expected);
});

test('direct input rows are normalized without mutating callers and duplicates are detected', async () => {
	const typing = [{ sequenceID: ' s1 ', patientID: ' p1 ', sampleDate: ' 2024-01-05 ', a: ' 1 ' }];
	const locations = [location(' l1 ', 'p1', { clinic: ' A B ', room: ' ' })];
	const result = await filterPreparationData(typing, locations, defaults);
	expect(result.typing[0]).toEqual({ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-05', a: '1' });
	expect(result.locations[0]).toMatchObject({ locationID: 'l1', clinic: 'A B', room: '' });
	expect(typing[0].patientID).toBe(' p1 ');
	expect(locations[0].clinic).toBe(' A B ');
	await expect(filterPreparationData([...typing, { ...typing[0], sequenceID: 's1' }], locations, defaults)).rejects.toThrow(/duplicate sequenceID/);
	await expect(filterPreparationData(typing, [...locations, { ...locations[0], locationID: 'l1' }], defaults)).rejects.toThrow(/duplicate locationID/);
});

test('streaming TSV parsing matches text parsing without materializing the complete source string', async () => {
	const text = '\uFEFFsequenceID\tpatientID\tsampleDate\tallele\r\ns1\tp1\t2024-01-01\t1\r\n\r\ns2\tp2\t2024-01-02\t\r\n';
	const bytesRead = [];
	const streamed = await parseTSVStream(new Blob([text]), 'Typing', (bytes) => bytesRead.push(bytes));
	expect(streamed).toEqual(parseTSV(text, 'Typing'));
	expect(bytesRead.length).toBeGreaterThan(0);
	await expect(parseTSVStream(new Blob(['a\ta\nx\ty']), 'Typing')).rejects.toThrow(/duplicate column/);
	await expect(parseTSVStream(new Blob(['a\tb\nx\ty\tz']), 'Typing')).rejects.toThrow(/row 2 has more cells/);
});

test('required schema and duplicate record IDs produce actionable errors', async () => {
	const locations = [location('l1', 'p1')];
	await expect(filterPreparationData([{ sequenceID: 's1', patientID: 'p1' }], locations, defaults)).rejects.toThrow(/sampleDate/);
	await expect(filterPreparationData([
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-05', a: '0' },
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-06', a: '1' },
	], locations, defaults)).rejects.toThrow(/duplicate sequenceID/);
});

test('invalid allele cells stop preparation before date and completeness filters', async () => {
	const header = 'sequenceID\tpatientID\tsampleDate\tallele_A';
	const locations = [location('l1', 'p1')];
	for (const suffix of ['', '\t', '\t  ']) {
		const input = `${header}\ns1\tp1\t2024-01-05\t0\ns2\tp1\t2023-12-31${suffix}`;
		const rows = await parseTSVStream(new Blob([input]), 'Typing');
		await expect(filterPreparationData(rows, locations, defaults)).rejects.toThrow(/Typing row 3 has an empty allele cell in “allele_A”/);
	}
	const input = `${header}\ns1\tp1\t2024-01-05\t0\ns2\tp1\t2023-12-31\tempty`;
	await expect(filterPreparationData(parseTSV(input, 'Typing'), locations, defaults)).rejects.toThrow(/Typing row 3 has invalid allele value “empty” in “allele_A”/);
});

test('preparation stops with an actionable error when filters leave no shared patient data', async () => {
	const typing = [{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-05', a: '0' }];
	const locations = [location('l1', 'p2')];
	await expect(filterPreparationData(typing, locations, defaults)).rejects.toThrow(/No shared patient records remain/);
});
