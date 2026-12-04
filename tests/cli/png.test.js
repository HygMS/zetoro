import { expect, test } from 'bun:test';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from '../../lib/external/fflate.min.js';
import { parseCommandLine, writeOutputFiles } from '../../cli/lib/shared.js';
import { pngOptionDefinition, pngTablesOptionDefinition, svgOptionDefinition } from '../../cli/lib/options.js';
import { renderTableSvg } from '../../cli/lib/table-svg.js';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="#fff"/><rect x="15" y="10" width="20" height="30" fill="#6495ed"/></svg>';

function pngDimensions(png) {
	return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

test('chart exports are opt-in and formats are independent in folders and ZIP archives', async () => {
	const tempFolder = await mkdtemp(join(tmpdir(), 'zetoro-png-'));
	try {
		const options = [pngOptionDefinition, svgOptionDefinition];
		const pngParsed = parseCommandLine({
			command: 'png.test.js',
			positionals: ['input', 'output'],
			options,
			argv: ['input.tsv', 'output', '--png'],
		});
		expect(pngParsed.values.png).toBe(true);
		expect(pngParsed.values.svg).toBeUndefined();

		const svgParsed = parseCommandLine({
			command: 'png.test.js',
			positionals: ['input', 'output'],
			options,
			argv: ['input.tsv', 'output', '--svg'],
		});
		expect(svgParsed.values.svg).toBe(true);

		const rangedSvgParsed = parseCommandLine({
			command: 'png.test.js',
			positionals: ['input', 'output'],
			options,
			argv: ['input.tsv', 'output', '--svg=100,500'],
		});
		expect(rangedSvgParsed.values.svg).toEqual(['100', '500']);

		const folder = join(tempFolder, 'folder');
		await writeOutputFiles(folder, {}, { 'chart.svg': svg }, { png: false, svg: false });
		expect((await readdir(folder)).filter((name) => /\.(?:svg|png)$/i.test(name))).toEqual([]);

		await writeOutputFiles(folder, {}, { 'chart.svg': svg }, { png: pngParsed.values.png, svg: pngParsed.values.svg });
		const folderPng = await readFile(join(folder, 'chart.png'));
		expect(pngDimensions(folderPng)).toEqual({ width: 200, height: 100 });
		expect((await readdir(folder)).filter((name) => name.endsWith('.svg'))).toEqual([]);

		await writeOutputFiles(folder, {}, { 'chart.svg': svg }, { png: false, svg: svgParsed.values.svg });
		expect((await readdir(folder)).sort()).toEqual(['chart.svg']);

		await writeOutputFiles(folder, {}, { 'chart.svg': svg, 'chart.100.svg': svg }, { png: false, svg: rangedSvgParsed.values.svg });
		expect((await readdir(folder)).sort()).toEqual(['chart.100.svg']);

		await writeOutputFiles(folder, {}, { 'chart.svg': svg, 'chart.100.svg': svg, 'chart.200.svg': svg }, { png: ['100', '200'], svg: true });
		expect((await readdir(folder)).sort()).toEqual(['chart.100.png', 'chart.200.png', 'chart.svg']);

		await writeOutputFiles(folder, {}, { 'chart.svg': svg, 'chart.100.svg': svg, 'chart.200.svg': svg }, { png: true, svg: ['100', '200'] });
		expect((await readdir(folder)).sort()).toEqual(['chart.100.svg', 'chart.200.svg', 'chart.png']);

		const archivePath = join(tempFolder, 'charts.zip');
		await writeOutputFiles(archivePath, {}, { 'chart.svg': svg }, { png: true, svg: true });
		const archive = unzipSync(new Uint8Array(await readFile(archivePath)));
		expect(pngDimensions(Buffer.from(archive['chart.png']))).toEqual({ width: 200, height: 100 });
		expect(new TextDecoder().decode(archive['chart.svg'])).toBe(svg);

		const noChartsArchivePath = join(tempFolder, 'no-charts.zip');
		await writeOutputFiles(noChartsArchivePath, {}, { 'chart.svg': svg });
		const noChartsArchive = unzipSync(new Uint8Array(await readFile(noChartsArchivePath)));
		expect(Object.keys(noChartsArchive).filter((name) => /\.(?:svg|png)$/i.test(name))).toEqual([]);
	} finally {
		await rm(tempFolder, { recursive: true, force: true });
	}
});

test('CLI --png-tables is parameterless and renders selected tables through the PNG pipeline', async () => {
	const parsed = parseCommandLine({
		command: 'png.test.js',
		positionals: ['input', 'output'],
		options: [pngTablesOptionDefinition],
		argv: ['input.tsv', 'output', '--png-tables'],
	});
	expect(parsed.values.pngTables).toBe(true);
	expect(() => parseCommandLine({
		command: 'png.test.js',
		positionals: ['input', 'output'],
		options: [pngTablesOptionDefinition],
		argv: ['input.tsv', 'output', '--png-tables=true'],
	})).toThrow('--png-tables does not take a value.');

	const correlation = ['correlation\ttotal\tc_hop_0', ...Array.from({ length: 105 }, (_, index) => `${index}\t${index + 1}\t${index}`)].join('\n');
	const files = {
		correlation,
		xMED: 'xMED\tc_hop_0\nmedian\t1%\ncutOff\t3%\nthreshold\t10',
		MEDxMAD: 'MEDxMAD\tc_hop_0\nmedian\t1%\nmedianAbsoluteDeviation\t0%\ncutOff\t1%\nthreshold\t10',
	};
	const tempFolder = await mkdtemp(join(tmpdir(), 'zetoro-png-tables-'));
	try {
		const folder = join(tempFolder, 'folder');
		await writeOutputFiles(folder, files, {}, { pngTables: true });
		expect(pngDimensions(await readFile(join(folder, 'correlation.table.png'))).height).toBe(1920);
		expect(pngDimensions(await readFile(join(folder, 'xMED.png'))).height).toBe(240);
		expect(pngDimensions(await readFile(join(folder, 'MEDxMAD.png'))).height).toBe(300);
		expect((await readdir(folder)).filter((name) => name.endsWith('.svg'))).toEqual([]);

		await writeOutputFiles(folder, files, {}, { pngTables: false });
		expect((await readdir(folder)).filter((name) => name.endsWith('.png'))).toEqual([]);

		const archivePath = join(tempFolder, 'tables.zip');
		await writeOutputFiles(archivePath, files, {}, { pngTables: true });
		const archive = unzipSync(new Uint8Array(await readFile(archivePath)));
		expect(Object.keys(archive).filter((name) => name.endsWith('.png')).sort()).toEqual(['MEDxMAD.png', 'correlation.table.png', 'xMED.png']);

		const combinedFolder = join(tempFolder, 'combined');
		await writeOutputFiles(combinedFolder, files, { 'correlation.svg': svg }, { png: true, svg: false, pngTables: true });
		expect(pngDimensions(await readFile(join(combinedFolder, 'correlation.png')))).toEqual({ width: 200, height: 100 });
		expect(pngDimensions(await readFile(join(combinedFolder, 'correlation.table.png'))).height).toBe(1920);
	} finally {
		await rm(tempFolder, { recursive: true, force: true });
	}

	const rendered = renderTableSvg(correlation, { rowLimit: 31 });
	expect((rendered.match(/<text /g) ?? []).length).toBe(96);
	expect(rendered).toContain('>30</text>');
	const thresholdRendered = renderTableSvg(files.xMED, { firstColumnLabel: 'Metric' });
	expect(thresholdRendered).toContain('>Metric</text>');
	expect(thresholdRendered).toContain('>median</text>');
});
