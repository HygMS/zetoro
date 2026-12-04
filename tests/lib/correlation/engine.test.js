import { expect, test } from 'bun:test';
import { strToU8, zipSync } from '../../../lib/external/fflate.min.js';
import { calculateCorrelation } from '../../../lib/correlation/engine.js';
import { parseTableBundle, parseTableBundleInput, parseTableBundleStream, parseTableArchive, requireTables, serializeTableArchive, serializeTableFiles, PREPARATION_TABLES } from '../../../lib/tables/tables.js';
import { calculateThresholds } from '../../../lib/thresholds/engine.js';

function fixture() {
	const text = [
		'dateMatrix\ts1\ts2\ns2\t2',
		'typingMatrix\ts1\ts2\ns2\t1',
		'sequencePatientMap\tpatientID\ns1\tp1\ns2\tp2',
		'info\tvalue\nschemaLength\t2\ngermName\tFixture',
		'clinic\tp1\tp2\np2\t1',
		'ward\tp1\tp2\np2\t',
		'room\tp1\tp2\np2\t',
	].join('\n\n');
	return requireTables(parseTableBundle(text), PREPARATION_TABLES);
}

function lowerTriangleTable(name, ids, valueAt) {
	const lines = [[name, ...ids].join('\t')];
	for (let row = 0; row < ids.length; row += 1) {
		const values = ids.map((_, column) => column < row ? valueAt(row, column) ?? '' : '');
		lines.push([ids[row], ...values].join('\t'));
	}
	return lines.join('\n');
}

function generatedCorrelationInput(seed, count = 5) {
	const ids = Array.from({ length: count }, (_, index) => `p${index}`);
	const distances = new Map();
	const hasTypingEdge = (first, second) => (first + second + seed) % 4 !== 0;
	const hasContactEdge = (first, second) => {
		const row = Math.max(first, second);
		const column = Math.min(first, second);
		return row !== column && (row * 3 + column * 2 + seed) % 4 !== 0;
	};
	const typingMatrix = lowerTriangleTable('typingMatrix', ids, (row, column) => {
		if (!hasTypingEdge(row, column)) return undefined;
		const distance = (row * 7 + column * 3 + seed) % 5;
		distances.set(`${ids[row]}\0${ids[column]}`, distance);
		return distance;
	});
	const contactMatrix = lowerTriangleTable('clinic', ids, (row, column) => hasContactEdge(row, column) ? 1 : undefined);
	const emptyMatrix = (name) => lowerTriangleTable(name, ids, () => undefined);
	const sequencePatientMap = ['sequencePatientMap\tpatientID', ...ids.map((id) => `${id}\t${id}`)].join('\n');
	const text = [
		emptyMatrix('dateMatrix'),
		typingMatrix,
		sequencePatientMap,
		'info\tvalue\nschemaLength\t4\ngermName\tGenerated fixture',
		contactMatrix,
		emptyMatrix('ward'),
		emptyMatrix('room'),
	].join('\n\n');
	return { input: requireTables(parseTableBundle(text), PREPARATION_TABLES), ids, distances, hasContactEdge };
}

function exhaustiveHop(source, target, distance, ids, distances, hasContactEdge, maxEdges, tolerance) {
	const low = distance - tolerance;
	const high = distance + tolerance;
	let shortest = Infinity;
	const visit = (current, sum, edges, path) => {
		if (edges >= maxEdges || edges + 1 > shortest) return;
		const currentIndex = ids.indexOf(current);
		for (let nextIndex = 0; nextIndex < ids.length; nextIndex += 1) {
			const next = ids[nextIndex];
			if (!hasContactEdge(currentIndex, nextIndex) || path.has(next)) continue;
			const edge = distances.get(current > next ? `${current}\0${next}` : `${next}\0${current}`);
			if (edge === undefined) continue;
			const nextSum = sum + edge;
			if (nextSum > high) continue;
			const nextEdges = edges + 1;
			if (next === target) {
				if (nextSum >= low) shortest = Math.min(shortest, nextEdges);
				continue;
			}
			const nextPath = new Set(path);
			nextPath.add(next);
			visit(next, nextSum, nextEdges, nextPath);
		}
	};
	visit(source, 0, 0, new Set([source]));
	return Number.isFinite(shortest) ? shortest - 1 : -1;
}

test('correlation counts a direct shared-location pair and keeps the legacy TSV table contract', () => {
	const settings = { 's-gap': 365, 'c-gap': 0, 'c-loc': ['clinic'], 'c-hop': 0, 't-tol': 0 };
	const result = calculateCorrelation(fixture(), settings);
	expect(result.correlation.columns).toEqual(['total', 'c_hop_0']);
	expect(result.correlation.rows.find((row) => row.distance === 1).total).toBe(1);
	expect(result.correlation.rows.find((row) => row.distance === 1).c_hop_0).toBe(1);
	expect(result.summary).toMatchObject({
		possibleSamplePairs: 1,
		samplePairsWithinGap: 1,
		pairs: 1,
		contactPairsBeforeGap: 1,
		contactPairsAfterGap: 1,
	});
	expect(result.parameters).toEqual(settings);
	expect(result.correlationTSV).toContain('s-gap\t365\nc-gap\t0\nc-loc\tC\nc-hop\t0\nt-tol\t0');
	expect(result.correlationTSV).toMatch(/^preparationParameters\tvalue/);
	expect(result.correlationTSV).toMatch(/\n\ncorrelationParameters\tvalue/);
	expect(result.correlationTSV).toMatch(/\n\ncorrelation\ttotal\tc_hop_0/);
	const threshold = calculateThresholds(result.correlationTSV, { 's-min': 0, 'f-med': 1, 'f-mad': 1 });
	expect(threshold.summary.organism).toBe('Fixture');
	expect(threshold.thresholds.xMED.length).toBe(1);
});

test('correlation summaries count sample pairs before patient deduplication and unique contacts across locations', () => {
	const ids = ['a1', 'a2', 'b1', 'c1'];
	const patients = ['A', 'B', 'C'];
	const allPairs = () => lowerTriangleTable('dateMatrix', ids, () => 1);
	const typingMatrix = lowerTriangleTable('typingMatrix', ids, () => 1);
	const clinic = lowerTriangleTable('clinic', patients, (row, column) => {
		const key = `${patients[row]}:${patients[column]}`;
		return key === 'B:A' || key === 'C:A' ? -8 : undefined;
	});
	const ward = lowerTriangleTable('ward', patients, (row, column) => patients[row] === 'B' && patients[column] === 'A' ? 1 : undefined);
	const room = lowerTriangleTable('room', patients, () => undefined);
	const sequencePatientMap = [
		'sequencePatientMap\tpatientID', 'a1\tA', 'a2\tA', 'b1\tB', 'c1\tC',
	].join('\n');
	const info = 'info\tvalue\nschemaLength\t1\ngermName\tFixture';
	const input = requireTables(parseTableBundle([
		allPairs(), typingMatrix, sequencePatientMap, info, clinic, ward, room,
	].join('\n\n')), PREPARATION_TABLES);
	const result = calculateCorrelation(input, { 's-gap': 365, 'c-gap': -7, 'c-loc': ['clinic', 'ward'], 'c-hop': 0, 't-tol': 0 });

	expect(result.summary).toMatchObject({
		possibleSamplePairs: 6,
		samplePairsWithinGap: 6,
		pairs: 3,
		contactPairsBeforeGap: 2,
		contactPairsAfterGap: 1,
	});
});

test('correlation respects sample-date and contact-gap cutoffs and excludes same-patient pairs', () => {
	const input = fixture();
	input.dateMatrix.rows.s2.s1 = '400';
	expect(() => calculateCorrelation(input, { 's-gap': 30, 'c-gap': 0, 'c-loc': ['clinic'], 'c-hop': 0, 't-tol': 0 })).toThrow(/No sample pairs remain/);
	expect(() => calculateCorrelation(input, { 's-gap': 365, 'c-gap': 1, 'c-loc': ['clinic'], 'c-hop': 0, 't-tol': 0 })).toThrow(/No sample pairs remain/);
	input.sequencePatientMap.rows.s2.patientID = 'p1';
	expect(() => calculateCorrelation(input, { 's-gap': 365, 'c-gap': 0, 'c-loc': ['clinic'], 'c-hop': 0, 't-tol': 0 })).toThrow(/No sample pairs remain/);
});

test('correlation uses canonical hop, location, and typing-tolerance settings for indirect paths', () => {
	const text = [
		'dateMatrix\ts1\ts2\ns2\t1\ns3\t1\t1',
		'typingMatrix\ts1\ts2\ns2\t2\ns3\t3\t2',
		'sequencePatientMap\tpatientID\ns1\tp1\ns2\tp2\ns3\tp3',
		'info\tvalue\nschemaLength\t3\ngermName\tFixture',
		'clinic\tp1\tp2\np2\t1\np3\t\t1',
		'ward\tp1\tp2\np2\t\np3\t\t',
		'room\tp1\tp2\np2\t\np3\t\t',
	].join('\n\n');
	const input = requireTables(parseTableBundle(text), PREPARATION_TABLES);
	const settings = { 's-gap': 365, 'c-gap': 0, 'c-loc': ['clinic'], 'c-hop': 1, 't-tol': 1 };
	const result = calculateCorrelation(input, settings);
	expect(result.correlation.rows.find((row) => row.distance === 3).c_hop_1).toBe(1);
	expect(calculateCorrelation(input, { ...settings, 'c-loc': ['ward'] }).correlation.rows.find((row) => row.distance === 3).c_hop_1).toBe(0);
	expect(calculateCorrelation(input, { ...settings, 't-tol': 0 }).correlation.rows.find((row) => row.distance === 3).c_hop_1).toBe(0);
});

test('correlation explores separate routes to the same patient when typing sums differ', () => {
	const text = [
		'dateMatrix\tsource\ta\tb\tz\ttarget\na\t\nb\t\nz\t\t\t\ntarget\t',
		'typingMatrix\tsource\ta\tb\tz\ttarget\na\t1\nb\t2\nz\t\t0\t0\ntarget\t5\t\t\t3',
		'sequencePatientMap\tpatientID\nsource\tsource\na\ta\nb\tb\nz\tz\ntarget\ttarget',
		'info\tvalue\nschemaLength\t5\ngermName\tFixture',
		'clinic\tsource\ta\tb\tz\ttarget\na\t1\nb\t1\nz\t\t1\t1\ntarget\t\t\t\t1',
		'ward\tsource\ta\tb\tz\ttarget\na\t\nb\t\nz\t\t\t\ntarget\t',
		'room\tsource\ta\tb\tz\ttarget\na\t\nb\t\nz\t\t\t\ntarget\t',
	].join('\n\n');
	const input = requireTables(parseTableBundle(text), PREPARATION_TABLES);
	const result = calculateCorrelation(input, { 's-gap': 0, 'c-gap': 0, 'c-loc': ['clinic'], 'c-hop': 2, 't-tol': 0 });
	expect(result.correlation.rows.find((row) => row.distance === 5).c_hop_2).toBe(1);
});

test('correlation matches exhaustive simple-path results on deterministic small graphs', () => {
	for (let seed = 1; seed <= 8; seed += 1) {
		const { input, ids, distances, hasContactEdge } = generatedCorrelationInput(seed);
		const maxHops = seed % 4;
		const tolerance = seed % 2;
		const settings = { 's-gap': 0, 'c-gap': 0, 'c-loc': ['clinic'], 'c-hop': maxHops, 't-tol': tolerance };
		const result = calculateCorrelation(input, settings);
		const columns = ['total', ...Array.from({ length: maxHops + 1 }, (_, hop) => `c_hop_${hop}`)];
		const expected = Array.from({ length: 5 }, (_, distance) => ({
			distance,
			...Object.fromEntries(columns.map((column) => [column, 0])),
		}));
		for (let row = 1; row < ids.length; row += 1) for (let column = 0; column < row; column += 1) {
			const first = ids[row];
			const second = ids[column];
			const distance = distances.get(`${first}\0${second}`);
			if (distance === undefined) continue;
			expected[distance].total += 1;
			const hop = hasContactEdge(row, column)
				? 0
				: exhaustiveHop(first, second, distance, ids, distances, hasContactEdge, maxHops + 1, tolerance);
			if (hop >= 0) expected[distance][`c_hop_${hop}`] += 1;
		}
		expect(result.correlation.columns).toEqual(columns);
		expect(result.correlation.rows).toEqual(expected);
	}
});

test('bundle parser rejects malformed and duplicate table data', () => {
	expect(() => parseTableBundle('correlation\ttotal\n0\t3\textra')).toThrow(/more cells than the header/);
	expect(() => parseTableBundle('one\tvalue\na\t1\n\none\tvalue\nb\t2')).toThrow(/duplicate table/);
});

test('streaming bundle parser matches string parsing and reports malformed tables', async () => {
	const text = [
		'first\tvalue\nrow\t1',
		'second\tleft\tright\nrow\t\t2',
	].join('\n\n');
	expect(await parseTableBundleStream(new Blob([text]))) .toEqual(parseTableBundle(text));
	await expect(parseTableBundleStream(new Blob(['bad\tvalue\nrow\t1\t2']), 'Fixture')).rejects.toThrow(/more cells than the header/);
});

test('ZIP archives round-trip one TSV per table and legacy TSV remains accepted', async () => {
	const tables = fixture();
	const files = serializeTableFiles(tables);
	const archive = serializeTableArchive(files);
	const parsed = parseTableArchive(archive, 'Fixture ZIP');
	expect(Object.keys(parsed).sort()).toEqual([...PREPARATION_TABLES].sort());
	expect(parsed).toEqual(tables);
	expect(await parseTableBundleInput(new Blob([archive]), 'Fixture ZIP')).toEqual(tables);
	expect(await parseTableBundleInput(Object.values(files).join('\n\n'), 'Legacy TSV')).toEqual(tables);
});

test('table ZIP inputs ignore flat SVG and PNG assets included with CLI output', () => {
	const archive = zipSync({
		'correlation.tsv': strToU8('correlation\ttotal\tc_hop_0\n0\t1\t1'),
		'correlation.svg': strToU8('<svg></svg>'),
		'correlation.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
	});
	expect(Object.keys(parseTableArchive(archive, 'Correlation ZIP'))).toEqual(['correlation']);
});

test('ZIP archives reject nested, mismatched, malformed, and unexpected table entries', () => {
	expect(() => parseTableArchive(serializeTableArchive({ '../dateMatrix': 'dateMatrix\tvalue\nr\t1' }), 'Fixture')).toThrow(/unexpected entry/);
	expect(() => parseTableArchive(serializeTableArchive({ dateMatrix: 'other\tvalue\nr\t1' }), 'Fixture')).toThrow(/exactly the/);
	expect(() => parseTableArchive(serializeTableArchive({ dateMatrix: 'dateMatrix\tvalue\nr\t1', extra: 'extra\tvalue\nr\t1' }), 'Fixture')).not.toThrow();
	expect(() => requireTables(parseTableArchive(serializeTableArchive({ dateMatrix: 'dateMatrix\tvalue\nr\t1', extra: 'extra\tvalue\nr\t1' }), 'Fixture'), PREPARATION_TABLES)).toThrow(/missing required TSV tables/);
});
