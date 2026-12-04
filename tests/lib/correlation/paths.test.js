import { expect, test } from 'bun:test';
import { hasTwoEdgePath, hasThreeEdgePath, hasFourEdgePath } from '../../../lib/correlation/paths.js';

function graph(size, edges) {
	const result = Array.from({ length: size }, () => new Map());
	for (const [a, b, weight] of edges) { result[a].set(b, weight); result[b].set(a, weight); }
	return result;
}

test('two, three and four edge paths honor inclusive distance bounds', () => {
	const chain = graph(5, [[0, 1, 1], [1, 2, 2], [2, 3, 3], [3, 4, 4]]);
	expect(hasTwoEdgePath(0, 2, chain, 3, 3)).toBe(true);
	expect(hasTwoEdgePath(0, 2, chain, 4, 5)).toBe(false);
	expect(hasThreeEdgePath(0, 3, chain, new Map(), 6, 6)).toBe(true);
	expect(hasThreeEdgePath(0, 3, chain, new Map(), 0, 5)).toBe(false);
	expect(hasFourEdgePath(0, 4, chain, new Map(), 10, 10)).toBe(true);
	expect(hasFourEdgePath(0, 4, chain, new Map(), 11, 12)).toBe(false);
});

test('longer paths cannot reuse an intermediate patient', () => {
	const star = graph(5, [[0, 1, 1], [1, 2, 1], [1, 3, 1], [3, 4, 1]]);
	expect(hasThreeEdgePath(0, 2, star, new Map(), 0, 10)).toBe(false);
	expect(hasFourEdgePath(0, 2, star, new Map(), 0, 10)).toBe(false);
});
