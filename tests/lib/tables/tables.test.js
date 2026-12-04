import { expect, test } from 'bun:test';
import { strFromU8, unzipSync } from '../../../lib/external/fflate.min.js';
import {
	parseTableArchive,
	parseTableFiles,
	renamePreparationArchiveFiles,
	renamePreparationOutputFiles,
	serializeTableArchive,
} from '../../../lib/tables/tables.js';

const patientMap = 'sequencePatientMap\tpatientID\ns1\tp1';

test('preparation exports use typing.patient.map and remain readable', () => {
	const folderFiles = renamePreparationOutputFiles({ sequencePatientMap: patientMap, typingMatrix: 'typingMatrix\ts1\ns1\t1' });
	expect(folderFiles).toEqual({ 'typing.patient.map': patientMap, typingMatrix: 'typingMatrix\ts1\n' + 's1\t1' });
	expect(parseTableFiles(folderFiles).sequencePatientMap.rows.s1.patientID).toBe('p1');

	const archiveFiles = renamePreparationArchiveFiles({ sequencePatientMap: patientMap });
	expect(archiveFiles).toEqual({ 'typing.patient.map': 'typing.patient.map\tpatientID\ns1\tp1' });
	const archive = serializeTableArchive(archiveFiles);
	const entries = unzipSync(archive);
	expect(Object.keys(entries)).toEqual(['typing.patient.map.tsv']);
	expect(strFromU8(entries['typing.patient.map.tsv'])).toBe(archiveFiles['typing.patient.map']);
	expect(parseTableArchive(archive).sequencePatientMap.rows.s1.patientID).toBe('p1');
});

test('preparation imports still accept the legacy sequencePatientMap filename', () => {
	const tables = parseTableFiles({ sequencePatientMap: patientMap });
	expect(tables.sequencePatientMap.rows.s1.patientID).toBe('p1');
	expect(parseTableArchive(serializeTableArchive({ sequencePatientMap: patientMap })).sequencePatientMap.rows.s1.patientID).toBe('p1');
});
