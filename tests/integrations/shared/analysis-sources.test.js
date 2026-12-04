import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { calculateThresholds } from '../../../lib/thresholds/engine.js';
import { parsePreparationSource, parseThresholdSource, publishedCorrelationArchiveUrl, publishedPreparationArchiveUrl } from '../../../lib/tables/analysis-sources.js';
import { PREPARATION_TABLES } from '../../../lib/tables/tables.js';

test('published preparation ZIPs contain all tables required by Correlation', async () => {
	const workerUrl = new URL('../../../web/lib/correlation-worker.js', import.meta.url);
	for (const dataset of ['coli', 'mrsa', 'vre']) {
		const archiveUrl = publishedPreparationArchiveUrl(dataset, workerUrl);
		const input = await parsePreparationSource(await readFile(archiveUrl));
		expect(Object.keys(input).sort()).toEqual([...PREPARATION_TABLES].sort());
		expect(Object.keys(input.typingMatrix.rows).length).toBeGreaterThan(0);
		expect(archiveUrl.pathname).toContain(`/_data/${dataset}/1.preparation.zip`);
	}
}, 30000);

test('published correlation ZIPs run in Thresholds', async () => {
	const workerUrl = new URL('../../../web/lib/thresholds-worker.js', import.meta.url);
	for (const dataset of ['coli', 'mrsa', 'vre']) {
		const archiveUrl = publishedCorrelationArchiveUrl(dataset, workerUrl);
		const source = await parseThresholdSource(await readFile(archiveUrl));
		const result = calculateThresholds(source, { 's-min': 20, 'f-med': 3, 'f-mad': 7 });
		expect(result.summary.eligibleDistances).toBeGreaterThan(0);
		expect(archiveUrl.pathname).toContain(`/_data/${dataset}/2.correlation.zip`);
	}
}, 30000);
