import { expect, test } from 'bun:test';
import { serializeTypingHealthTables, summarizeTypingHealth } from '../../../lib/preparation/typing-health.js';

test('typing health reports drops by completeness threshold and marker type', () => {
	const rows = [
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-01', a: 'MISS', b: 'FAIL', c: '', d: '1' },
		{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-02', a: 'MISS', b: '1', c: '2', d: '3' },
	];
	const health = summarizeTypingHealth(rows);
	expect(health).toEqual({
		thresholds: [50, 90, 95, 97, 99],
		rows: { MISS: [0, 2, 2, 2, 2], FAIL: [0, 1, 1, 1, 1], ANY: [1, 2, 2, 2, 2] },
		columns: { MISS: [1, 1, 1, 1, 1], FAIL: [0, 1, 1, 1, 1], ANY: [1, 3, 3, 3, 3] },
	});
});

test('typing health marker rows count only that marker while ANY includes empty cells', () => {
	const rows = Array.from({ length: 100 }, (_, index) => ({
		sequenceID: `s${index}`, patientID: `p${index}`, sampleDate: '2024-01-01',
		boundary: index === 0 ? 'MISS' : '1',
		above: index < 2 ? 'FAIL' : '1',
		blank: index < 4 ? '' : '1',
	}));
	const health = summarizeTypingHealth(rows);
	expect(health.columns.MISS).toEqual([0, 0, 0, 0, 0]);
	expect(health.columns.FAIL).toEqual([0, 0, 0, 0, 1]);
	expect(health.columns.ANY).toEqual([0, 0, 0, 1, 2]);
});

test('typing health stats export the completeness thresholds and ANY row', () => {
	const health = summarizeTypingHealth([{ a: 'MISS', b: '', c: '1' }]);
	const tables = serializeTypingHealthTables(health);
	expect(tables['typing.row.stats'].split('\n')[0]).toBe('typing.row.stats\t50%\t90%\t95%\t97%\t99%');
	expect(tables['typing.col.stats'].split('\n')[0]).toBe('typing.col.stats\t50%\t90%\t95%\t97%\t99%');
	expect(tables['typing.row.stats'].split('\n')[3]).toBe('ANY\t1\t1\t1\t1\t1');
});
