import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { readSource } from '../../../cli/lib/shared.js';

test('built-in CLI sources resolve to the published archives from any working directory', async () => {
	const moduleUrl = new URL('../../../cli/lib/shared.js', import.meta.url).href;
	const script = `import { readSource } from ${JSON.stringify(moduleUrl)};
		for (const stage of ['correlation', 'threshold']) {
			for (const dataset of ['coli', 'mrsa', 'vre']) {
				const bytes = await readSource('ukm.' + dataset, stage);
				process.stdout.write(Buffer.from(bytes).toString('base64') + '\\n');
			}
		}`;
	const child = Bun.spawn([process.execPath, '-e', script], { cwd: tmpdir(), stdout: 'pipe', stderr: 'pipe' });
	const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' });
	const actual = stdout.trim().split('\n');
	let index = 0;
	for (const filename of ['1.preparation.zip', '2.correlation.zip']) {
		for (const dataset of ['coli', 'mrsa', 'vre']) {
			const expected = await readFile(new URL(`../../../_data/${dataset}/${filename}`, import.meta.url));
			expect(Buffer.from(actual[index++], 'base64')).toEqual(expected);
		}
	}
});

test('CLI source loading preserves ordinary paths and rejects unknown built-in names', async () => {
	const file = new URL('../../../_data/_pre/demo/typing.tsv', import.meta.url);
	expect(await readSource(file.pathname, 'correlation')).toEqual(new Uint8Array(await readFile(file)));
	await expect(readSource('ukm.unknown', 'correlation')).rejects.toThrow('Unknown UKM dataset');
});
