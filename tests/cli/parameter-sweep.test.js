import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from '../../lib/external/fflate.min.js';
import { getSweepGrid, migrateThresholdCacheTree, parseSweepArguments, readCacheTSV, readThresholdCacheTSV, thresholdRecord, writeCacheTSV, writeThresholdCacheTSV, writeJointThresholdCharts, writeJointThresholdSummary, writeFirstTenMinimumDistanceThresholdSummary, writeMinimumCoverageThresholdSummary, writeThresholdSummary } from '../../cli/parameter-sweep.js';
import { calculateThresholds } from '../../lib/thresholds/engine.js';
import { parseTableFiles } from '../../lib/tables/tables.js';

const correlation = [
	'correlation\ttotal\tc_hop_0\tc_hop_1\tc_hop_2\n0\t100\t80\t10\t5\n1\t100\t60\t20\t10\n2\t100\t40\t30\t20',
].join('\n\n');

test('sweep grid includes the requested 32 preparation and 72 threshold settings', () => {
	const grid = getSweepGrid();
	expect(grid.preparation).toHaveLength(32);
	expect(grid.thresholds).toHaveLength(72);
	expect(grid.preparation[0]).toEqual({ 'column-filter': 0, 'call-miss': 0, 'call-fail': 0 });
	expect(grid.preparation.at(-1)).toEqual({ 'column-filter': 90, 'call-miss': 1, 'call-fail': 1 });
});

test('grid overrides expand only the selected axes', () => {
	const grid = getSweepGrid({
		'column-filter': [80, 90], 'call-miss': [0.3, 0.5], 'call-fail': [0.3],
		's-min': [10], 'f-med': [3, 4], 'f-mad': [7],
	});
	expect(grid.preparation).toHaveLength(4);
	expect(grid.thresholds).toEqual([{ 's-min': 10, 'f-med': 3, 'f-mad': 7 }, { 's-min': 10, 'f-med': 4, 'f-mad': 7 }]);
});

test('runtime pipe lists support all UKM calculation axes and retain comma-list compatibility', () => {
	const options = parseSweepArguments([
		'--column-filter=0|90', '--call-miss=0|0.3|0.5|1.0', '--miss-fail=0|0.3|0.5|1.0',
		'--date-required=true|false', '--c-loc=clinic,ward|room', '--distance-count=CALL-MISS,CALL-FAIL|MISS-FAIL',
		'--s-gap=30,60', '--s-min=10|20',
	]);
	expect(options.grid['column-filter']).toEqual([0, 90]);
	expect(options.grid['call-miss']).toEqual([0, 0.3, 0.5, 1]);
	expect(options.grid['miss-fail']).toEqual([0, 0.3, 0.5, 1]);
	expect(options.grid['date-required']).toEqual([true, false]);
	expect(options.grid['c-loc']).toEqual([['clinic', 'ward'], ['room']]);
	expect(options.grid['distance-count']).toEqual([['CALL-MISS', 'CALL-FAIL'], ['MISS-FAIL']]);
	expect(options.grid['s-gap']).toEqual([30, 60]);
	expect(options.grid['s-min']).toEqual([10, 20]);
	const grid = getSweepGrid(options.grid);
	expect(grid.preparation).toHaveLength(2 * 4 * 4 * 4 * 2 * 2 * 2 * 2);
	expect(grid.thresholds).toHaveLength(2 * 4 * 6);
});

test('runtime sweep options reject invalid axis values and accept UKM boolean shorthand', () => {
	expect(parseSweepArguments(['--no-date-required']).grid['date-required']).toEqual([false]);
	expect(parseSweepArguments(['--pseudonymize']).grid.pseudonymize).toEqual([true]);
	expect(() => parseSweepArguments(['--miss-fail=0|NaN'])).toThrow(/must be numbers/);
	expect(() => parseSweepArguments(['--c-hop=0|4'])).toThrow(/between 0 and 3/);
	expect(() => parseSweepArguments(['--date-required=true|true'])).toThrow(/duplicates/);
	expect(() => parseSweepArguments(['--distance-count=CALL-MISS|INVALID'])).toThrow(/must use/);
});

test('cache writes every TSV as a verified ZIP archive', async () => {
	const cache = await mkdtemp(join(tmpdir(), 'parameter-sweep-tsv-'));
	try {
		const largePath = join(cache, 'typing.matrix.tsv');
		const largeText = `typing.matrix\tid\n${'patient\t1234567890abcdef\n'.repeat(5000)}`;
		await writeCacheTSV(largePath, largeText);
		expect(await readCacheTSV(largePath)).toBe(largeText);
		const smallPath = join(cache, 'smin_1__fmed_1.tsv');
		const smallText = 'xMED\tc_hop_0\nthreshold\t1';
		await writeCacheTSV(smallPath, smallText);
		expect(await readCacheTSV(smallPath)).toBe(smallText);
		expect((await readdir(cache)).sort()).toEqual(['smin_1__fmed_1.tsv.zip', 'typing.matrix.tsv.zip']);
	} finally { await rm(cache, { recursive: true, force: true }); }
});

test('reading a legacy plain TSV upgrades it to ZIP and removes the original', async () => {
	const cache = await mkdtemp(join(tmpdir(), 'parameter-sweep-legacy-'));
	const path = join(cache, 'correlation.tsv');
	const content = 'correlation\ttotal\tc_hop_0\n0\t3\t2';
	try {
		await writeFile(path, content);
		expect(await readCacheTSV(path)).toBe(content);
		expect((await readdir(cache)).sort()).toEqual(['correlation.tsv.zip']);
	} finally { await rm(cache, { recursive: true, force: true }); }
});

test('threshold tables across smin values share one archive and updates preserve sibling variants', async () => {
	const cache = await mkdtemp(join(tmpdir(), 'parameter-sweep-thresholds-'));
	const fmed = 'xMED\tc_hop_0\nthreshold\t1';
	const fmad = 'MEDxMAD\tc_hop_0\nthreshold\t2';
	try {
		await writeThresholdCacheTSV(cache, 'smin_1__fmed_2.tsv', fmed);
		await writeThresholdCacheTSV(cache, 'smin_1__fmad_3.tsv', fmad);
		await writeThresholdCacheTSV(cache, 'smin_2__fmed_4.tsv', fmed);
		expect((await readdir(cache)).sort()).toEqual(['thresholds.zip']);
		expect(await readThresholdCacheTSV(cache, 'smin_1__fmed_2.tsv')).toBe(fmed);
		expect(await readThresholdCacheTSV(cache, 'smin_1__fmad_3.tsv')).toBe(fmad);
		expect(await readThresholdCacheTSV(cache, 'smin_2__fmed_4.tsv')).toBe(fmed);

		const updatedFmed = 'xMED\tc_hop_0\nthreshold\t4';
		await writeThresholdCacheTSV(cache, 'smin_1__fmed_2.tsv', updatedFmed);
		expect(await readThresholdCacheTSV(cache, 'smin_1__fmed_2.tsv')).toBe(updatedFmed);
		expect(await readThresholdCacheTSV(cache, 'smin_1__fmad_3.tsv')).toBe(fmad);
		expect(await readThresholdCacheTSV(cache, 'smin_2__fmed_4.tsv')).toBe(fmed);
		expect((await readdir(cache)).sort()).toEqual(['thresholds.zip']);
	} finally { await rm(cache, { recursive: true, force: true }); }
});

test('legacy per-table and per-smin threshold archives migrate into one verified thresholds archive', async () => {
	const cache = await mkdtemp(join(tmpdir(), 'parameter-sweep-threshold-migration-'));
	const fmed = 'xMED\tc_hop_0\nthreshold\t1';
	const fmad = 'MEDxMAD\tc_hop_0\nthreshold\t2';
	try {
		await writeFile(join(cache, 'smin_1.zip'), zipSync({
			'smin_1__fmed_2.tsv': strToU8(fmed),
			'smin_1__fmad_3.tsv': strToU8(fmad),
		}));
		await writeCacheTSV(join(cache, 'smin_2__fmed_4.tsv'), fmed);
		await writeFile(join(cache, 'smin_2__fmad_5.tsv'), fmad);
		await migrateThresholdCacheTree(cache);
		expect((await readdir(cache)).sort()).toEqual(['thresholds.zip']);
		expect(await readThresholdCacheTSV(cache, 'smin_1__fmed_2.tsv')).toBe(fmed);
		expect(await readThresholdCacheTSV(cache, 'smin_1__fmad_3.tsv')).toBe(fmad);
		expect(await readThresholdCacheTSV(cache, 'smin_2__fmed_4.tsv')).toBe(fmed);
		expect(await readThresholdCacheTSV(cache, 'smin_2__fmad_5.tsv')).toBe(fmad);
		await migrateThresholdCacheTree(cache);
		expect((await readdir(cache)).sort()).toEqual(['thresholds.zip']);
	} finally { await rm(cache, { recursive: true, force: true }); }
});

test('threshold migration keeps legacy archives when duplicate entries conflict', async () => {
	const cache = await mkdtemp(join(tmpdir(), 'parameter-sweep-threshold-conflict-'));
	const current = 'xMED\tc_hop_0\nthreshold\t1';
	const conflict = 'xMED\tc_hop_0\nthreshold\t9';
	try {
		await writeThresholdCacheTSV(cache, 'smin_1__fmed_2.tsv', current);
		await writeFile(join(cache, 'smin_1.zip'), zipSync({ 'smin_1__fmed_2.tsv': strToU8(conflict) }));
		await expect(migrateThresholdCacheTree(cache)).rejects.toThrow(/Conflicting threshold cache copies/);
		expect((await readdir(cache)).sort()).toEqual(['smin_1.zip', 'thresholds.zip']);
		expect(await readThresholdCacheTSV(cache, 'smin_1__fmed_2.tsv')).toBe(current);
	} finally { await rm(cache, { recursive: true, force: true }); }
});

test('cached correlation file maps parse into the threshold calculator input', () => {
	const tables = parseTableFiles({ correlation });
	const result = calculateThresholds(tables, { 's-min': 5, 'f-med': 2, 'f-mad': 5 });
	expect(result.summary.eligibleDistances).toBe(3);
});

test('threshold agreement is required for every c_hop', () => {
	const result = calculateThresholds(correlation, { 's-min': 5, 'f-med': 2, 'f-mad': 5 });
	const record = thresholdRecord({ 'column-filter': 0, 'call-miss': 0, 'call-fail': 0 }, result);
	expect(Object.keys(record.xMedThresholds)).toEqual(['c_hop_0', 'c_hop_1', 'c_hop_2']);
	expect(record.allHopsAgree).toBe(false);
	expect(record.xMedDetails[0]).toHaveProperty('median');
	expect(record.medMadDetails[0]).toHaveProperty('medianAbsoluteDeviation');
});

test('per-germ threshold summary pairs fmed and fmad and emits hop agreements', async () => {
	const output = await mkdtemp(join(tmpdir(), 'parameter-sweep-threshold-summary-'));
	const datasetOutput = join(output, 'coli');
	const cache = join(datasetOutput, 'cache');
	const preparation = join(cache, 'from_2016-01-01___till_2024-01-01___date-required_true___row-filter_95___column-filter_95___clinic-required_true___ward-required_true___room-required_false___pseudonymize_true');
	const typing = join(preparation, 'distance-count___call-miss_1__call-fail_1__miss-fail_0__miss-miss_0__fail-fail_0');
	const gap = join(typing, 'sgap_365__cgap_-3_cloc_clinic,ward');
	const variant = join(gap, 'chop_2__ttol_1');
	const secondVariant = join(gap, 'chop_1__ttol_3');
	const table = (name, values) => `${name}\tc_hop_0\tc_hop_1\tc_hop_2\nthreshold\t${values.join('\t')}`;
	const table2 = (name, values) => `${name}\tc_hop_0\tc_hop_1\nthreshold\t${values.join('\t')}`;
	try {
		await mkdir(variant, { recursive: true });
		await mkdir(secondVariant, { recursive: true });
		await writeFile(join(variant, 'thresholds.zip'), zipSync({
			'smin_1__fmed_5.tsv': strToU8(table('xMED', [3, 3, 4])),
			'smin_1__fmed_6.tsv': strToU8(table('xMED', [-1, 2, 2])),
			'smin_1__fmad_10.tsv': strToU8(table('MEDxMAD', [3, 3, 3])),
			'smin_1__fmad_11.tsv': strToU8(table('MEDxMAD', [-1, 2, 2])),
		}));
		await writeFile(join(secondVariant, 'thresholds.zip'), zipSync({
			'smin_1__fmed_2.tsv': strToU8(table2('xMED', [8, 8])),
			'smin_1__fmad_3.tsv': strToU8(table2('MEDxMAD', [8, 8])),
		}));

		await writeThresholdSummary(datasetOutput, 'coli');
		const summaryArchivePath = join(datasetOutput, 'thresholds.tsv.zip');
		const summaryEntries = unzipSync(await readFile(summaryArchivePath));
		expect(Object.keys(summaryEntries)).toEqual(['thresholds.tsv']);
		const summary = strFromU8(summaryEntries['thresholds.tsv']);
		const [header, ...lines] = summary.trimEnd().split('\n');
		const columns = header.split('\t');
		const rows = lines.map((line) => Object.fromEntries(columns.map((column, index) => [column, line.split('\t')[index]])));
		expect(columns).toEqual([
			'from', 'till', 'date-required', 'row-filter', 'column-filter', 'distance-count',
			'call-miss', 'call-fail', 'miss-fail', 'miss-miss', 'fail-fail', 'clinic-required',
			'ward-required', 'room-required', 'pseudonymize', 'germ-name', 's-gap', 'c-loc',
			'c-gap', 'c-hop', 't-tol', 's-min', 'f-med', 'f-mad', 'threshold',
		]);
		expect(rows).toHaveLength(5);
		expect(rows.find((row) => row['f-med'] === '5' && row['f-mad'] === '10').threshold).toBe('3|3|?');
		expect(rows.find((row) => row['f-med'] === '6' && row['f-mad'] === '11').threshold).toBe('?|2|2');
		const oneHopRow = rows.find((row) => row['c-hop'] === '1');
		expect(oneHopRow).toMatchObject({
			from: '2016-01-01', 'germ-name': 'MDR E.coli', 'distance-count': 'none',
			'call-miss': '1', 'call-fail': '1', 'miss-fail': '0', 'clinic-required': 'true',
			's-gap': '365', 'c-gap': '-3', 'c-loc': 'clinic,ward', 't-tol': '3', threshold: '8|8',
		});
		await writeThresholdSummary(datasetOutput, 'coli');
		const regeneratedEntries = unzipSync(await readFile(summaryArchivePath));
		expect(strFromU8(regeneratedEntries['thresholds.tsv'])).toBe(summary);
		expect((await readdir(datasetOutput)).sort()).toEqual(['cache', 'thresholds.tsv.zip']);
	} finally { await rm(output, { recursive: true, force: true }); }
});

test('per-germ threshold summary writes headers when no cache entries exist', async () => {
	const output = await mkdtemp(join(tmpdir(), 'parameter-sweep-empty-threshold-summary-'));
	try {
		await writeThresholdSummary(output, 'mrsa');
		const entries = unzipSync(await readFile(join(output, 'thresholds.tsv.zip')));
		const summary = strFromU8(entries['thresholds.tsv']);
		expect(summary.trimEnd().split('\n')).toHaveLength(1);
		expect(summary).toContain('threshold');
	} finally { await rm(output, { recursive: true, force: true }); }
});

test('joint threshold summary ranks and writes every complete shared row', async () => {
	const output = await mkdtemp(join(tmpdir(), 'parameter-sweep-joint-threshold-summary-'));
	const header = 'parameter\tgerm-name\tc-hop\tthreshold';
	const candidates = [
		{ parameter: 'tie-high', values: [0, 0, 3] },
		{ parameter: 'tie-low', values: [1, 1, 1] },
		...Array.from({ length: 103 }, (_, index) => ({ parameter: `candidate-${String(index).padStart(3, '0')}`, values: [index + 3, index + 4, index + 5] })),
		{ parameter: 'incomplete', values: [0, 0, 0], incomplete: true },
	];
	try {
		for (const [germIndex, germ] of ['coli', 'mrsa', 'vre'].entries()) {
			const directory = join(output, germ);
			await mkdir(directory, { recursive: true });
			const rows = candidates.map(({ parameter, values, incomplete }) => {
				const value = values[germIndex] + germIndex;
				const threshold = incomplete && germ === 'mrsa' ? '?' : String(value);
				return `${parameter}\t${germ}\t0\t${threshold}`;
			});
			const content = `${header}\n${rows.join('\n')}\n`;
			await writeFile(join(directory, 'thresholds.tsv.zip'), zipSync({ 'thresholds.tsv': strToU8(content) }));
		}
		const jointPath = await writeJointThresholdSummary(output);
		expect(jointPath).toBe(join(output, 'thresholds.tsv'));
		const lines = (await readFile(jointPath, 'utf8')).trimEnd().split('\n');
		expect(lines).toHaveLength(106);
		expect(lines[0]).toBe('threshold_coli\tthreshold_mrsa\tthreshold_vre\tparameter\tc-hop');
		const rows = lines.slice(1).map((line) => line.split('\t'));
		expect(rows[0]).toEqual(['1', '2', '3', 'tie-low', '0']);
		expect(rows[1]).toEqual(['0', '1', '5', 'tie-high', '0']);
		expect(rows.at(-1)[3]).toBe('candidate-102');
		expect(rows.some((row) => row[3] === 'incomplete')).toBe(false);
	} finally { await rm(output, { recursive: true, force: true }); }
});

test('joint threshold summary skips generation if a germ summary is missing', async () => {
	const output = await mkdtemp(join(tmpdir(), 'parameter-sweep-joint-threshold-missing-'));
	try {
		await expect(writeJointThresholdSummary(output)).resolves.toBeNull();
		expect((await readdir(output)).sort()).toEqual([]);
	} finally { await rm(output, { recursive: true, force: true }); }
});

test('joint threshold summary rejects thresholds that vary across hops within a germ', async () => {
	const output = await mkdtemp(join(tmpdir(), 'parameter-sweep-joint-threshold-hop-stability-'));
	try {
		for (const [germIndex, germ] of ['coli', 'mrsa', 'vre'].entries()) {
			const directory = join(output, germ);
			await mkdir(directory, { recursive: true });
			const varyingVre = germ === 'vre' ? '1|2|0' : `${germIndex + 1}|${germIndex + 1}|${germIndex + 1}`;
			const stable = `${germIndex + 2}|${germIndex + 2}|${germIndex + 2}`;
			const content = [
				'parameter\tgerm-name\tc-hop\tthreshold',
				`varying\t${germ}\t2\t${varyingVre}`,
				`stable\t${germ}\t2\t${stable}`,
			].join('\n');
			await writeFile(join(directory, 'thresholds.tsv.zip'), zipSync({ 'thresholds.tsv': strToU8(content) }));
		}
		const jointPath = await writeJointThresholdSummary(output);
		const rows = (await readFile(jointPath, 'utf8')).trimEnd().split('\n');
		expect(rows).toHaveLength(2);
		expect(rows[1].split('\t')).toEqual(['2|2|2', '3|3|3', '4|4|4', 'stable', '2']);
	} finally { await rm(output, { recursive: true, force: true }); }
});

test('joint threshold charts render from each germ cache and remove stale chart variants', async () => {
	const output = await mkdtemp(join(tmpdir(), 'parameter-sweep-threshold-charts-'));
	const columns = [
		'threshold_coli', 'threshold_mrsa', 'threshold_vre', 'from', 'till', 'date-required',
		'row-filter', 'column-filter', 'distance-count', 'call-miss', 'call-fail', 'miss-fail',
		'miss-miss', 'fail-fail', 'clinic-required', 'ward-required', 'room-required',
		'pseudonymize', 's-gap', 'c-loc', 'c-gap', 'c-hop', 't-tol', 's-min', 'f-med', 'f-mad',
	];
	const values = {
		'threshold_coli': '1|1|1', 'threshold_mrsa': '1|1|1', 'threshold_vre': '1|1|1',
		from: '2016-01-01', till: '2024-01-01', 'date-required': 'true', 'row-filter': '95',
		'column-filter': '95', 'distance-count': 'none', 'call-miss': '1', 'call-fail': '1',
		'miss-fail': '0', 'miss-miss': '0', 'fail-fail': '0', 'clinic-required': 'true',
		'ward-required': 'true', 'room-required': 'false', pseudonymize: 'true', 's-gap': '365',
		'c-loc': 'clinic,ward,room', 'c-gap': '-7', 'c-hop': '2', 't-tol': '0', 's-min': '1',
		'f-med': '2', 'f-mad': '3',
	};
	const summary = join(output, 'thresholds.tsv');
	const chartName = 'threshold__smin_1__fmed_2__fmad_3.png';
	try {
		for (const dataset of ['coli', 'mrsa', 'vre']) {
			const preparation = join(output, dataset, 'cache', 'from_2016-01-01___till_2024-01-01___date-required_true___row-filter_95___column-filter_95___clinic-required_true___ward-required_true___room-required_false___pseudonymize_true');
			const typing = join(preparation, 'distance-count___call-miss_1__call-fail_1__miss-fail_0__miss-miss_0__fail-fail_0');
			const variant = join(typing, 'sgap_365__cgap_-7_cloc_clinic,ward,room', 'chop_2__ttol_0');
			await mkdir(variant, { recursive: true });
			await writeCacheTSV(join(variant, 'correlation.tsv'), correlation);
			await writeFile(join(variant, 'threshold__smin_2__fmed_2__fmad_3.png'), 'stale');
		}
		await writeFile(summary, `${columns.join('\t')}\n${columns.map((column) => values[column]).join('\t')}\n`);
		expect(await writeJointThresholdCharts(output, summary)).toBe(3);
		for (const dataset of ['coli', 'mrsa', 'vre']) {
			const cache = join(output, dataset, 'cache');
			const findCharts = async (folder) => {
				const entries = await readdir(folder, { withFileTypes: true });
				const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.png')).map((entry) => entry.name);
				return [...files, ...(await Promise.all(entries.filter((entry) => entry.isDirectory()).map((entry) => findCharts(join(folder, entry.name))))).flat()];
			};
			const charts = await findCharts(cache);
			expect(charts).toEqual([chartName]);
			const variant = join(cache, 'from_2016-01-01___till_2024-01-01___date-required_true___row-filter_95___column-filter_95___clinic-required_true___ward-required_true___room-required_false___pseudonymize_true', 'distance-count___call-miss_1__call-fail_1__miss-fail_0__miss-miss_0__fail-fail_0', 'sgap_365__cgap_-7_cloc_clinic,ward,room', 'chop_2__ttol_0');
			const png = await readFile(join(variant, chartName));
			expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
		}
	} finally { await rm(output, { recursive: true, force: true }); }
});

test('minimum-coverage summary retains rows with 27 populated bins in every germ and leaves the source intact', async () => {
	const output = await mkdtemp(join(tmpdir(), 'parameter-sweep-min27-summary-'));
	const columns = [
		'threshold_coli', 'threshold_mrsa', 'threshold_vre', 'from', 'till', 'date-required',
		'row-filter', 'column-filter', 'distance-count', 'call-miss', 'call-fail', 'miss-fail',
		'miss-miss', 'fail-fail', 'clinic-required', 'ward-required', 'room-required',
		'pseudonymize', 's-gap', 'c-loc', 'c-gap', 'c-hop', 't-tol', 's-min', 'f-med', 'f-mad',
	];
	const makeRow = (tTolerance) => ({
		threshold_coli: '1|1|1', threshold_mrsa: '2|2|2', threshold_vre: '3|3|3',
		from: '2016-01-01', till: '2024-01-01', 'date-required': 'true', 'row-filter': '95',
		'column-filter': '95', 'distance-count': 'none', 'call-miss': '1', 'call-fail': '1',
		'miss-fail': '0', 'miss-miss': '0', 'fail-fail': '0', 'clinic-required': 'true',
		'ward-required': 'true', 'room-required': 'false', pseudonymize: 'true', 's-gap': '365',
		'c-loc': 'clinic,ward,room', 'c-gap': '-7', 'c-hop': '2', 't-tol': String(tTolerance),
		's-min': '1', 'f-med': '2', 'f-mad': '3',
	});
	const candidates = [makeRow(0), makeRow(1), makeRow(2), makeRow(3), makeRow(4)];
	const sourcePath = join(output, 'thresholds.tsv');
	const slugValue = (value) => String(value).replace(/[^\w.,-]/g, '-');
	const slug = (parameters, keys, separator = '___') => keys.map((key) => `${key.replace(/[A-Z]/g, (character) => `-${character.toLowerCase()}`)}_${slugValue(parameters[key])}`).join(separator);
	const correlationText = (populatedBins) => [
		'correlation\ttotal\tc_hop_0\tc_hop_1\tc_hop_2',
		...Array.from({ length: 30 }, (_, distance) => `${distance}\t${distance < populatedBins ? 1 : 0}\t0\t0\t0`),
	].join('\n');
	try {
		for (const dataset of ['coli', 'mrsa', 'vre']) {
			for (const row of candidates) {
				const preparation = {
					from: row.from, till: row.till, 'date-required': true, 'row-filter': 95, 'column-filter': 95,
					'clinic-required': true, 'ward-required': true, 'room-required': false, pseudonymize: true,
					'distance-count': [], 'call-miss': 1, 'call-fail': 1, 'miss-fail': 0, 'miss-miss': 0, 'fail-fail': 0,
				};
				const prepFolder = join(output, dataset, 'cache', slug(preparation, ['from', 'till', 'date-required', 'row-filter', 'column-filter', 'clinic-required', 'ward-required', 'room-required', 'pseudonymize']));
				const typingFolder = join(prepFolder, slug(preparation, ['distance-count', 'call-miss', 'call-fail', 'miss-fail', 'miss-miss', 'fail-fail'], '__'));
				const variant = join(typingFolder, 'sgap_365__cgap_-7_cloc_clinic,ward,room', `chop_2__ttol_${row['t-tol']}`);
				const populatedBins = row['t-tol'] === '2' && dataset === 'coli' ? 26 : row['t-tol'] === '1' ? 27 : row['t-tol'] === '3' ? 9 : row['t-tol'] === '4' ? 8 : 30;
				await mkdir(variant, { recursive: true });
				await writeCacheTSV(join(variant, 'correlation.tsv'), correlationText(populatedBins));
			}
		}
		const original = `${columns.join('\t')}\n${candidates.map((row) => columns.map((column) => row[column]).join('\t')).join('\n')}\n`;
		await writeFile(sourcePath, original);
		const filteredPath = await writeMinimumCoverageThresholdSummary(output, sourcePath);
		expect(filteredPath).toBe(join(output, 'thresholds.min27.tsv'));
		expect(await readFile(sourcePath, 'utf8')).toBe(original);
		const filteredLines = (await readFile(filteredPath, 'utf8')).trimEnd().split('\n');
		expect(filteredLines[0]).toBe(columns.join('\t'));
		expect(filteredLines).toHaveLength(3);
		expect(filteredLines.slice(1).map((line) => line.split('\t')[columns.indexOf('t-tol')])).toEqual(['0', '1']);
		const min9Path = await writeFirstTenMinimumDistanceThresholdSummary(output, sourcePath);
		expect(min9Path).toBe(join(output, 'thresholds.min9.tsv'));
		expect(await readFile(sourcePath, 'utf8')).toBe(original);
		const min9Lines = (await readFile(min9Path, 'utf8')).trimEnd().split('\n');
		expect(min9Lines[0]).toBe(columns.join('\t'));
		expect(min9Lines).toHaveLength(5);
		expect(min9Lines.slice(1).map((line) => line.split('\t')[columns.indexOf('t-tol')])).toEqual(['0', '1', '2', '3']);
	} finally { await rm(output, { recursive: true, force: true }); }
});
