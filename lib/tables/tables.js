import { serializeTable } from './table-values.js';
export * from './table-values.js';
import { strFromU8, strToU8, unzipSync, zipSync } from '../external/fflate.min.js';

export const PREPARATION_TABLES = ['clinic', 'dateMatrix', 'info', 'room', 'sequencePatientMap', 'typingMatrix', 'ward'];
export const PREPARATION_ARCHIVE_NAMES = {
	clinic: 'clinic.matrix',
	dateMatrix: 'typing.date.matrix',
	info: 'info',
	room: 'room.matrix',
	sequencePatientMap: 'typing.patient.map',
	typingMatrix: 'typing.matrix',
	ward: 'ward.matrix',
};
const PREPARATION_CANONICAL_NAMES = Object.fromEntries(Object.entries(PREPARATION_ARCHIVE_NAMES).map(([canonical, archiveName]) => [archiveName, canonical]));
PREPARATION_CANONICAL_NAMES.sequencePatientMap = 'sequencePatientMap';
export const CORRELATION_TABLES = ['correlation', 'correlationParameters', 'preparationParameters'];
export const THRESHOLD_SOURCE_TABLES = ['correlation', 'correlationParameters', 'preparationParameters', 'parameters', 'statistics'];

export function canonicalPreparationTableName(name) {
	return PREPARATION_CANONICAL_NAMES[name] ?? name;
}

function createBundleParser(label, includedNames) {
	const tables = Object.create(null);
	const included = includedNames ? new Set(includedNames) : null;
	let header;
	let name;
	let columns;
	let rows;
	let ignored;
	let rowIndex = 1;
	let sawContent = false;
	const finish = () => {
		if (!name || ignored) { header = name = columns = rows = ignored = undefined; rowIndex = 1; return; }
		if (rowIndex === 1) throw new Error(`${label} contains a table without any rows.`);
		tables[name] = { name, columns, rows };
		header = name = columns = rows = ignored = undefined;
		rowIndex = 1;
	};
	const push = (rawLine) => {
		let line = rawLine;
		if (!sawContent) { line = line.replace(/^\uFEFF/, ''); if (line.trim()) sawContent = true; }
		if (!line.trim()) { finish(); return; }
		if (!header) {
			header = line.split('\t');
			name = header.shift()?.trim();
			if (!name) throw new Error(`${label} contains a table without a name.`);
			ignored = Boolean(included && !included.has(name));
			if (ignored) return;
			if (tables[name]) throw new Error(`${label} contains duplicate table “${name}”.`);
			columns = header.map((column) => column.trim());
			if (columns.some((column) => !column)) throw new Error(`${label} table “${name}” contains an empty column name.`);
			const seenColumns = new Set();
			for (const column of columns) {
				if (seenColumns.has(column)) throw new Error(`${label} table “${name}” contains duplicate column “${column}”.`);
				seenColumns.add(column);
			}
			rows = Object.create(null);
			return;
		}
		if (ignored) return;
		const cells = line.split('\t');
		const key = cells.shift();
		if (!key) throw new Error(`${label} table “${name}” row ${rowIndex + 1} has no row key.`);
		if (Object.hasOwn(rows, key)) throw new Error(`${label} table “${name}” contains duplicate row “${key}”.`);
		if (cells.length > columns.length) throw new Error(`${label} table “${name}” row ${rowIndex + 1} has more cells than the header.`);
		const row = Object.create(null);
		for (let index = 0; index < columns.length; index += 1) {
			const value = cells[index] ?? '';
			if (value !== '') row[columns[index]] = value;
		}
		rows[key] = row;
		rowIndex += 1;
	};
	return { tables, push, finish, hasContent: () => sawContent };
}

export function parseTableBundle(text, label = 'Data', includedNames) {
	if (typeof text !== 'string' || !text.trim()) throw new Error(`${label} TSV is empty.`);
	const parser = createBundleParser(label, includedNames);
	for (let offset = 0; offset < text.length;) {
		const newline = text.indexOf('\n', offset);
		let line = text.slice(offset, newline < 0 ? text.length : newline);
		if (line.endsWith('\r')) line = line.slice(0, -1);
		parser.push(line);
		if (newline < 0) break;
		offset = newline + 1;
	}
	parser.finish();
	if (!includedNames && !Object.keys(parser.tables).length) throw new Error(`${label} TSV is empty.`);
	return parser.tables;
}

export async function parseTableBundleStream(blob, label = 'Data', includedNames) {
	if (!blob || typeof blob.stream !== 'function') throw new TypeError(`${label} input must be a File or Blob.`);
	const prefix = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
	if (isZipSignature(prefix)) return parseTableArchive(new Uint8Array(await blob.arrayBuffer()), label, includedNames);
	const reader = blob.stream().getReader();
	const decoder = new TextDecoder();
	const parser = createBundleParser(label, includedNames);
	let pending = '';
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			pending += decoder.decode(value, { stream: true });
			let newline;
			while ((newline = pending.indexOf('\n')) >= 0) {
				let line = pending.slice(0, newline);
				if (line.endsWith('\r')) line = line.slice(0, -1);
				parser.push(line);
				pending = pending.slice(newline + 1);
			}
		}
		pending += decoder.decode();
		if (pending) parser.push(pending.endsWith('\r') ? pending.slice(0, -1) : pending);
		parser.finish();
		if (!parser.hasContent() || (!includedNames && !Object.keys(parser.tables).length)) throw new Error(`${label} TSV is empty.`);
		return parser.tables;
	} finally {
		reader.releaseLock();
	}
}

function isZipSignature(bytes) {
	return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
		&& ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06) || (bytes[2] === 0x07 && bytes[3] === 0x08));
}

export function parseTableArchive(bytes, label = 'Data', includedNames) {
	if (!(bytes instanceof Uint8Array) || !isZipSignature(bytes.subarray(0, 4))) throw new Error(`${label} is not a ZIP archive.`);
	let entries;
	try {
		entries = unzipSync(bytes);
	} catch (error) {
		throw new Error(`${label} ZIP archive is invalid: ${error instanceof Error ? error.message : String(error)}`);
	}
	const files = Object.create(null);
	const included = includedNames ? new Set(includedNames) : null;
	for (const [filename, data] of Object.entries(entries)) {
		if (/\.(?:svg|png)$/i.test(filename) && !filename.includes('/') && !filename.includes('\\')) continue;
		if (/^(?:correlation\/|2\.correlation\/)?pairs(?:\.(?:filtered|full|sgap))?(?:\.\d+)?\.json$/.test(filename)) continue;
		if (!filename.endsWith('.tsv') || filename.includes('/') || filename.includes('\\')) throw new Error(`${label} ZIP contains an unexpected entry “${filename}”.`);
		const name = filename.slice(0, -4);
		const canonicalName = canonicalPreparationTableName(name);
		if (included && !included.has(canonicalName)) continue;
		if (!name || Object.hasOwn(files, name)) throw new Error(`${label} ZIP contains duplicate or invalid table file “${filename}”.`);
		files[name] = strFromU8(data);
	}
	return parseTableFiles(files, label, includedNames);
}

export function parseTableFiles(files, label = 'Data', includedNames) {
	const tables = Object.create(null);
	const included = includedNames ? new Set(includedNames) : null;
	for (const [fileName, text] of Object.entries(files)) {
		if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.endsWith('.tsv')) throw new Error(`${label} contains an invalid table key “${fileName}”.`);
		const name = canonicalPreparationTableName(fileName);
		if (included && !included.has(name)) continue;
		if (Object.hasOwn(tables, name)) throw new Error(`${label} contains duplicate table “${name}”.`);
		const normalizedText = fileName === name ? text : renameTableHeader(text, name);
		const parsed = parseTableBundle(normalizedText, `${label} table “${fileName}”`);
		const names = Object.keys(parsed);
		if (names.length !== 1 || names[0] !== name) throw new Error(`${label} file “${fileName}.tsv” must contain exactly the “${name}” table.`);
		tables[name] = parsed[name];
	}
	if (!includedNames && !Object.keys(tables).length) throw new Error(`${label} contains no table files.`);
	return tables;
}

export async function parseTableBundleInput(input, label = 'Data', includedNames) {
	if (typeof input === 'string') return parseTableBundle(input, label, includedNames);
	if (input instanceof Uint8Array) return isZipSignature(input.subarray(0, 4)) ? parseTableArchive(input, label, includedNames) : parseTableBundle(new TextDecoder().decode(input), label, includedNames);
	if (input instanceof ArrayBuffer) return parseTableBundleInput(new Uint8Array(input), label, includedNames);
	if (input && typeof input.arrayBuffer === 'function' && typeof input.stream === 'function') return parseTableBundleStream(input, label, includedNames);
	throw new TypeError(`${label} input must be TSV text, a ZIP byte array, or a File/Blob.`);
}

export function serializeTableFiles(tables) {
	return Object.fromEntries(Object.entries(tables).map(([name, table]) => [name, serializeTable(name, table.columns, Object.entries(table.rows))]));
}

export function serializeTableArchive(files, level = 6) {
	const entries = Object.create(null);
	for (const [name, text] of Object.entries(files)) {
		if (typeof text !== 'string') throw new TypeError(`Archive file “${name}” must contain text.`);
		const filename = /\.(?:tsv|svg)$/i.test(name) ? name : `${name}.tsv`;
		entries[filename] = strToU8(text);
	}
	return zipSync(entries, { level });
}

export function renamePreparationArchiveFiles(files) {
	return Object.fromEntries(Object.entries(files).map(([name, text]) => {
		const archiveName = PREPARATION_ARCHIVE_NAMES[name] ?? name;
		return [archiveName, archiveName === name ? text : renameTableHeader(text, archiveName)];
	}));
}

export function renamePreparationOutputFiles(files) {
	return Object.fromEntries(Object.entries(files).map(([name, text]) => [
		name === 'sequencePatientMap' ? 'typing.patient.map' : name,
		text,
	]));
}

function renameTableHeader(text, name) {
	const newline = text.indexOf('\n');
	const header = text.slice(0, newline < 0 ? text.length : newline);
	const tab = header.indexOf('\t');
	return `${name}${tab < 0 ? '' : header.slice(tab)}${newline < 0 ? '' : text.slice(newline)}`;
}

