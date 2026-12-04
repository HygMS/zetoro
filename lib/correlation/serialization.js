import { serializeTable } from '../tables/tables.js';
import { pairKey } from './progress.js';

export function pairMatrixTSV(name, ids, pairs, valueKey) {
	const orderedIds = [...new Set(ids)].sort();
	const rows = Object.fromEntries(orderedIds.map((id) => [id, Object.create(null)]));
	for (const pair of pairs.values()) {
		const { first, second, [valueKey]: value } = pair;
		if (first === second || !Object.hasOwn(rows, first) || !Object.hasOwn(rows, second)) continue;
		const [row, column] = String(first) > String(second) ? [first, second] : [second, first];
		rows[row][column] = value;
	}
	return serializeTable(name, orderedIds, orderedIds.map((id) => [id, rows[id]]));
}

export function pairDistancesJSON(typingPairs, hopByPair, maximumDistance, maximumHops) {
	const distances = Object.create(null);
	for (let distance = 0; distance <= maximumDistance; distance += 1) {
		distances[String(distance)] = Object.fromEntries([
			['none', []],
			...Array.from({ length: maximumHops + 1 }, (_, hop) => [String(hop), []]),
		]);
	}
	for (const { first, second, distance } of typingPairs.values()) {
		const group = distances[String(distance)];
		if (!group) continue;
		const firstId = String(first);
		const secondId = String(second);
		const [left, right] = firstId <= secondId ? [firstId, secondId] : [secondId, firstId];
		const hop = hopByPair.get(pairKey(first, second));
		group[hop === undefined ? 'none' : String(hop)].push([left, right]);
	}
	for (const group of Object.values(distances)) {
		for (const pairList of Object.values(group)) {
			pairList.sort(([leftA, rightA], [leftB, rightB]) => leftA < leftB ? -1 : leftA > leftB ? 1 : rightA < rightB ? -1 : rightA > rightB ? 1 : 0);
		}
	}
	return `${JSON.stringify(distances, null, '\t')}\n`;
}

export function tableToTSV(table) {
	return serializeTable(table.name, table.columns, Object.entries(table.rows));
}

