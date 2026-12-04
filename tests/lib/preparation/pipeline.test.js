import { expect, test } from 'bun:test';
import { runPreparationPipeline } from '../../../lib/preparation/pipeline.js';
import { serializePreparationTableFiles } from '../../../lib/preparation/matrices.js';

test('shared preparation pipeline returns filtered matrix files and final summary', async () => {
	const settings = {
		from: '2024-01-01', till: '2024-01-31', 'date-required': true,
		'row-filter': 0, 'column-filter': 0, 'clinic-required': false,
		'ward-required': false, 'room-required': false, pseudonymize: false,
		'distance-count': [], 'germ-name': 'Fixture',
	};
	const result = await runPreparationPipeline([
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-03', allele: '1' },
		{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-04', allele: '2' },
	], [
		{ locationID: 'l1', patientID: 'p1', from: '2024-01-01', till: '2024-01-10', clinic: 'A', ward: '', room: '' },
		{ locationID: 'l2', patientID: 'p2', from: '2024-01-05', till: '2024-01-15', clinic: 'A', ward: '', room: '' },
	], settings);

	expect(result.summary).toMatchObject({ typingRows: 2, locationRows: 2, patients: 2, alleleColumns: 1, typingPairs: 1 });
	expect(Object.keys(await serializePreparationTableFiles(result.bundle)).sort()).toEqual([
		'clinic', 'dateMatrix', 'info', 'room', 'sequencePatientMap', 'typingMatrix', 'ward',
	]);
});

test('pipeline exposes the filtered and pseudonymized lists before distance calculation', async () => {
	const settings = {
		from: '2024-01-01', till: '2024-01-31', 'date-required': true,
		'row-filter': 0, 'column-filter': 0, 'clinic-required': false,
		'ward-required': false, 'room-required': false, pseudonymize: true,
		'distance-count': [], 'germ-name': 'Fixture',
	};
	const typingRows = [
		{ sequenceID: 's1', patientID: 'p1', sampleDate: '2024-01-03', allele: '1' },
		{ sequenceID: 's-out', patientID: 'p-out', sampleDate: '2024-02-03', allele: '2' },
	];
	const locationRows = [
		{ locationID: 'l1', patientID: 'p1', from: '2024-01-01', till: '2024-01-10', clinic: 'A', ward: '', room: '' },
		{ locationID: 'l-out', patientID: 'p-out', from: '2024-02-01', till: '2024-02-10', clinic: 'B', ward: '', room: '' },
	];
	const result = await runPreparationPipeline(typingRows, locationRows, settings);

	expect(result.filteredLists.typing).toHaveLength(1);
	expect(result.filteredLists.locations).toHaveLength(1);
	expect(result.filteredLists.typing[0]).toMatchObject({ sampleDate: '2024-01-03', allele: '1' });
	expect(result.filteredLists.locations[0]).toMatchObject({ from: '2024-01-01', till: '2024-01-10' });
	expect(result.filteredLists.typing[0].patientID).not.toBe('p1');
	expect(result.filteredLists.locations[0].patientID).toBe(result.filteredLists.typing[0].patientID);
});

test('padded identifiers retain patient and location links with and without pseudonymization', async () => {
	const typing = [
		{ sequenceID: ' s1 ', patientID: ' p1 ', sampleDate: ' 2024-01-03 ', allele: ' 1 ' },
		{ sequenceID: 's2', patientID: 'p2', sampleDate: '2024-01-04', allele: '2' },
	];
	const locations = [
		{ locationID: ' l1 ', patientID: 'p1', from: '2024-01-01', till: '2024-01-10', clinic: ' A ', ward: '', room: '' },
		{ locationID: 'l2', patientID: ' p2 ', from: '2024-01-05', till: '2024-01-15', clinic: 'A', ward: '', room: '' },
	];
	for (const pseudonymize of [false, true]) {
		const result = await runPreparationPipeline(typing, locations, {
			from: '2024-01-01', till: '2024-01-31', 'date-required': true,
			'row-filter': 0, 'column-filter': 0, 'clinic-required': false,
			'ward-required': false, 'room-required': false, pseudonymize, 'distance-count': [],
		});
		expect(result.filteredLists.typing[0].patientID).toBe(result.filteredLists.locations[0].patientID);
		expect(result.filteredLists.typing[1].patientID).toBe(result.filteredLists.locations[1].patientID);
		expect(result.summary).toMatchObject({ patients: 2, clinicPairs: 1 });
	}
	expect(typing[0].patientID).toBe(' p1 ');
});
