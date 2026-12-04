import { expect, test } from 'bun:test';
import { unzipSync } from '../../../lib/external/fflate.min.js';
import { parseTableFiles, serializeTable, serializeTableArchive } from '../../../lib/tables/tables.js';
import { parsePreparationSource } from '../../../lib/tables/analysis-sources.js';
import {
	calculateContactCorrelationIntermediate,
	calculateTypingCorrelationIntermediate,
	restoreContactCorrelationIntermediateFromTable,
	restoreTypingCorrelationIntermediateFromTable,
} from '../../../lib/correlation/engine.js';
import { runCorrelationWorkflow, runPreparationWorkflow, runThresholdWorkflow } from '../../../lib/workflows/index.js';

const chart = async () => '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
const renderers = { histogram: chart, correlation: chart };
const archiveEntries = (archive) => Object.keys(unzipSync(archive)).sort();

function intermediateMatrix(name, ids, pairs, valueKey) {
	const orderedIds = [...new Set(ids)].sort();
	const rows = Object.fromEntries(orderedIds.map((id) => [id, Object.create(null)]));
	for (const pair of pairs.values()) {
		const [row, column] = String(pair.first) > String(pair.second) ? [pair.first, pair.second] : [pair.second, pair.first];
		if (Object.hasOwn(rows, row) && Object.hasOwn(rows, column)) rows[row][column] = pair[valueKey];
	}
	return serializeTable(name, orderedIds, orderedIds.map((id) => [id, rows[id]]));
}

const preparationSettings = {
	from: '2024-01-01', till: '2024-01-31', 'date-required': true,
	'row-filter': 0, 'column-filter': 0, 'clinic-required': false,
	'ward-required': false, 'room-required': false, pseudonymize: false,
	'distance-count': [], 'germ-name': 'Fixture',
};

test('all stage workflows emit the canonical CLI artifact files', async () => {
	const preparation = await runPreparationWorkflow({
		typingRows: [
			{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-03', allele: '1' },
			{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-04', allele: '2' },
		],
		locationRows: [
			{ locationID: 'l1', patientID: 'p1', from: '2024-01-01', till: '2024-01-10', clinic: 'A', ward: '', room: '' },
			{ locationID: 'l2', patientID: 'p2', from: '2024-01-05', till: '2024-01-15', clinic: 'A', ward: '', room: '' },
		],
		settings: preparationSettings,
		renderers,
	});
	expect(archiveEntries(preparation.archive)).toEqual([
		'clinic.matrix.tsv', 'info.tsv', 'parameters.tsv', 'room.matrix.tsv', 'statistics.tsv', 'typing.col.stats.tsv', 'typing.row.stats.tsv',
		'typing.date.matrix.tsv', 'typing.histogram.svg', 'typing.histogram.tsv', 'typing.matrix.tsv',
		'typing.patient.map.tsv', 'ward.matrix.tsv',
	].sort());
	expect(preparation.files['typing.row.stats']).toContain('typing.row.stats\t50%\t90%\t95%\t97%\t99%');
	expect(preparation.files['typing.col.stats']).toContain('typing.col.stats\t50%\t90%\t95%\t97%\t99%');

	const correlation = await runCorrelationWorkflow({
		source: preparation.storedFiles,
		settings: { 's-gap': 365, 'c-loc': ['clinic'], 'c-gap': 0, 'c-hop': 0, 't-tol': 0 },
		renderers,
	});
	expect(correlation.result.summary.pairs).toBe(1);
	expect(correlation.result.summary.contactPairs).toBe(1);
	expect(archiveEntries(correlation.archive)).toEqual([
		'correlation.svg', 'correlation.tsv', 'location.matrix.tsv', 'parameters.tsv', 'statistics.tsv',
		'typing.histogram.svg', 'typing.histogram.tsv', 'typing.matrix.tsv',
	].sort());

	const thresholds = await runThresholdWorkflow({
		source: correlation.storedFiles,
		settings: { 's-min': 0, 'f-med': 3, 'f-mad': 7 },
		renderers,
	});
	expect(archiveEntries(thresholds.archive)).toEqual([
		'MEDxMAD.tsv', 'parameters.tsv', 'statistics.tsv', 'thresholds.svg', 'xMED.tsv',
	].sort());
});

test('correlation workflow accepts restored cached typing and contact intermediates', async () => {
	const preparation = await runPreparationWorkflow({
		typingRows: [
			{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-03', allele: '1' },
			{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-04', allele: '2' },
		],
		locationRows: [
			{ locationID: 'l1', patientID: 'p1', from: '2024-01-01', till: '2024-01-10', clinic: 'A', ward: '', room: '' },
			{ locationID: 'l2', patientID: 'p2', from: '2024-01-05', till: '2024-01-15', clinic: 'A', ward: '', room: '' },
		],
		settings: preparationSettings,
		renderers,
	});
	const settings = { 's-gap': 365, 'c-loc': ['clinic'], 'c-gap': 0, 'c-hop': 0, 't-tol': 0 };
	const input = await parsePreparationSource(preparation.storedFiles);
	const typing = calculateTypingCorrelationIntermediate(input, settings['s-gap']);
	const contact = calculateContactCorrelationIntermediate(input, settings, typing.patientNames);
	const typingTable = parseTableFiles({ 'typing.matrix': intermediateMatrix('typing.matrix', typing.typingMatrix.ids, typing.typingMatrix.pairs, 'distance') }).typingMatrix;
	const contactTable = parseTableFiles({ 'location.matrix': intermediateMatrix('location.matrix', contact.location.ids, contact.location.pairs, 'days') })['location.matrix'];
	const restoredTyping = restoreTypingCorrelationIntermediateFromTable(typingTable, input, {
		sampleCount: typing.sampleCount,
		sequencePairCount: typing.sequencePairCount,
		scannedPairs: typing.scannedPairs,
		samplePairsWithinGap: typing.samplePairsWithinGap,
	});
	const restoredContact = restoreContactCorrelationIntermediateFromTable(contactTable, settings, contact.location.pairsBeforeCutoff.size);

	const workflow = await runCorrelationWorkflow({
		source: preparation.storedFiles,
		settings,
		renderers,
		intermediates: { typing: restoredTyping, ...restoredContact },
	});

	expect(workflow.result.summary.pairs).toBe(1);
	expect(workflow.storedFiles.correlation).toContain('correlation');
});

test('threshold workflows omit empty optional tables', async () => {
	const correlationOnly = 'correlation\ttotal\tc_hop_0\n0\t4\t3\n1\t2\t0';
	const workflow = await runThresholdWorkflow({
		source: new Blob([serializeTableArchive({ correlation: correlationOnly })]),
		settings: { 's-min': 0, 'f-med': 3, 'f-mad': 7 },
		renderers,
	});
	expect(workflow.result.summary.organism).toBe('Unknown organism');
	expect(workflow.files.xMED).toContain('c_hop_0');
});
