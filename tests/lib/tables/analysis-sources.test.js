import { expect, test } from 'bun:test';
import { calculateCorrelation } from '../../../lib/correlation/engine.js';
import { calculateThresholds } from '../../../lib/thresholds/engine.js';
import { parsePreparationSource, parseThresholdSource } from '../../../lib/tables/analysis-sources.js';
import { serializeTableArchive } from '../../../lib/tables/tables.js';

const preparationFiles = {
	clinic: 'clinic\tp1\tp2\np2\t1',
	dateMatrix: 'dateMatrix\ts1\ts2\ns2\t1',
	info: 'info\tvalue\nschemaLength\t1\ngermName\tFixture',
	room: 'room\tp1\tp2\np2\t',
	sequencePatientMap: 'sequencePatientMap\tpatientID\ns1\tp1\ns2\tp2',
	typingMatrix: 'typingMatrix\ts1\ts2\ns2\t1',
	ward: 'ward\tp1\tp2\np2\t',
	parameters: 'parameters\tvalue\nrow-filter\t90',
	statistics: 'statistics\tvalue\nshared_patients\t2',
};

const correlationFiles = {
	correlation: 'correlation\ttotal\tc_hop_0\n0\t4\t2\n1\t2\t0',
	parameters: 'parameters\tvalue\ns-gap\t365',
	statistics: 'statistics\tvalue\npatient_pairs_compared\t6',
};

test('preparation and correlation ZIPs run in their matching analysis steps', async () => {
	const preparation = await parsePreparationSource(new Blob([serializeTableArchive(preparationFiles)]));
	const correlation = calculateCorrelation(preparation, { 's-gap': 365, 'c-gap': 0, 'c-loc': ['clinic'], 'c-hop': 0, 't-tol': 0 });
	expect(correlation.summary.pairs).toBe(1);

	const thresholdSource = await parseThresholdSource(new Blob([serializeTableArchive(correlationFiles)]));
	const thresholds = calculateThresholds(thresholdSource, { 's-min': 0, 'f-med': 3, 'f-mad': 7 });
	expect(thresholds.summary.eligibleDistances).toBe(2);
});

test('an archive selected in the wrong step explains where it belongs', async () => {
	const preparationZip = new Blob([serializeTableArchive(preparationFiles)]);
	const correlationZip = new Blob([serializeTableArchive(correlationFiles)]);
	await expect(parseThresholdSource(preparationZip)).rejects.toThrow(/preparation bundle.*load it in Correlation/i);
	await expect(parsePreparationSource(correlationZip)).rejects.toThrow(/correlation result.*load it in Thresholds/i);
});

test('older parameter keys are rejected with regeneration guidance', async () => {
	const oldCorrelation = { ...correlationFiles, parameters: 'parameters\tvalue\ns_gap\t365' };
	const oldPreparation = { ...preparationFiles, parameters: 'parameters\tvalue\nrowFilter\t90' };
	await expect(parseThresholdSource(new Blob([serializeTableArchive(oldCorrelation)]))).rejects.toThrow(/outdated parameter name.*regenerate/i);
	await expect(parsePreparationSource(new Blob([serializeTableArchive(oldPreparation)]))).rejects.toThrow(/outdated parameter name.*regenerate/i);
});

