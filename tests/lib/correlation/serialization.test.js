import { expect, test } from 'bun:test';
import { pairDistancesJSON, pairMatrixTSV } from '../../../lib/correlation/serialization.js';
import { pairKey } from '../../../lib/correlation/progress.js';
import { parseTableFiles } from '../../../lib/tables/tables.js';

test('pair distance JSON sorts pairs, groups hops and excludes distances beyond the limit', () => {
	const pairs = new Map([
		['a', { first: 'z', second: 'a', distance: 1 }],
		['b', { first: 'c', second: 'b', distance: 1 }],
		['c', { first: 'd', second: 'a', distance: 0 }],
		['d', { first: 'e', second: 'f', distance: 3 }],
	]);
	const hops = new Map([[pairKey('z', 'a'), 1], [pairKey('d', 'a'), 0]]);
	expect(JSON.parse(pairDistancesJSON(pairs, hops, 2, 1))).toEqual({
		'0': { none: [], '0': [['a', 'd']], '1': [] },
		'1': { none: [['b', 'c']], '0': [], '1': [['a', 'z']] },
		'2': { none: [], '0': [], '1': [] },
	});
});

test('pair matrix sorts and deduplicates identifiers and ignores invalid pairs', () => {
	const pairs = new Map([
		['a', { first: 'b', second: 'a', distance: 0 }],
		['b', { first: 'a', second: 'a', distance: 9 }],
		['c', { first: 'c', second: 'missing', distance: 4 }],
	]);
	const matrix = parseTableFiles({ matrix: pairMatrixTSV('matrix', ['c', 'a', 'b', 'a'], pairs, 'distance') }).matrix;
	expect(matrix.columns).toEqual(['a', 'b', 'c']);
	expect(matrix.rows.b.a).toBe('0');
	expect(matrix.rows.a.a ?? '').toBe('');
	expect(matrix.rows.c.missing).toBeUndefined();
});
