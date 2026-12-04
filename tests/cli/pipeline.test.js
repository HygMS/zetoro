import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from '../../lib/external/fflate.min.js';

const cli = new URL('../../cli/zetoro.js', import.meta.url).pathname;
async function invoke(...args) {
	const process = Bun.spawn([processExecPath, cli, ...args], { stdout: 'pipe', stderr: 'pipe' });
	const [stdout, stderr, exitCode] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
	return { stdout, stderr, exitCode };
}
const processExecPath = process.execPath;

test('CLI rejects unknown options and missing inputs with a nonzero exit', async () => {
	const invalid = await invoke('input.tsv', 'locations.tsv', 'out', '--unknown-option');
	expect(invalid.exitCode).not.toBe(0);
	expect(invalid.stderr).toMatch(/unknown|unrecognized/i);
	const missing = await invoke('only-one.tsv');
	expect(missing.exitCode).not.toBe(0);
	expect(missing.stderr).toMatch(/required|usage|expected/i);
});

test('CLI runs all stages and writes a ZIP with usable pair results', async () => {
	const temp = await mkdtemp(join(tmpdir(), 'zetoro-pipeline-test-'));
	try {
		const typing = join(temp, 'typing.tsv');
		const locations = join(temp, 'locations.tsv');
		const output = join(temp, 'results.zip');
		await writeFile(typing, 'sequenceID\tpatientID\tsampleDate\tallele\ns1\tp1\t2020-01-03\t1\ns2\tp2\t2020-01-04\t2\n');
		await writeFile(locations, 'locationID\tpatientID\tfrom\ttill\tclinic\tward\troom\nl1\tp1\t2020-01-01\t2020-01-10\tA\tW\tR\nl2\tp2\t2020-01-05\t2020-01-15\tA\tW\tR\n');
		const result = await invoke(typing, locations, output, '--s-min', '1');
		expect(result.exitCode).toBe(0);
		const archive = unzipSync(new Uint8Array(await readFile(output)));
		for (const name of ['1.preparation/typing.matrix.tsv', '2.correlation/correlation.tsv', '2.correlation/pairs.full.json', '3.thresholds/xMED.tsv', '3.thresholds/MEDxMAD.tsv']) expect(archive[name]).toBeDefined();
		const pairs = JSON.parse(new TextDecoder().decode(archive['2.correlation/pairs.full.json']));
		expect(Object.values(pairs).flatMap((group) => Object.values(group)).flat()).toHaveLength(1);
	} finally { await rm(temp, { recursive: true, force: true }); }
});
