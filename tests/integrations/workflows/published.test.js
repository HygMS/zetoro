import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from '../../../lib/external/fflate.min.js';
import { runThresholdWorkflow } from '../../../lib/workflows/index.js';
const renderers = { correlation: async () => '<svg xmlns="http://www.w3.org/2000/svg"></svg>' };
const archiveEntries = (archive) => Object.keys(unzipSync(archive)).sort();

test('threshold workflows preserve published metadata and omit empty optional tables', async () => {
	for (const dataset of ['coli', 'mrsa']) {
		const source = new Blob([await readFile(new URL(`../../../_data/${dataset}/2.correlation.zip`, import.meta.url))]);
		const workflow = await runThresholdWorkflow({
			source,
			settings: { 's-min': 20, 'f-med': 3, 'f-mad': 7 },
			renderers,
		});
		expect(workflow.result.summary.organism).not.toBe('Unknown organism');
		expect(workflow.result.chart.parameters['s-gap']).toBe('365');
		expect(archiveEntries(workflow.archive)).toEqual(['MEDxMAD.tsv', 'parameters.tsv', 'statistics.tsv', 'thresholds.svg', 'xMED.tsv'].sort());
	}

});
