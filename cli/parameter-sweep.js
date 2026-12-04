import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { strFromU8, strToU8, unzipSync, zipSync } from '../lib/external/fflate.min.js';
import { thresholdChartOptions } from '../lib/charts/options.js';
import { renderCorrelationChart } from '../lib/charts/render.js';
import { filterPreparationData, parseTSV } from '../lib/preparation/filters.js';
import { calculateLocationMatrices, calculateTypingMatrices, pseudonymizePreparationData } from '../lib/preparation/matrices.js';
import { svgToPng } from '../lib/charts/svg-to-png.js';
import { parseTableFiles, serializeTable } from '../lib/tables/tables.js';
import { parsePreparationSource } from '../lib/tables/analysis-sources.js';
import { calculateThresholds } from '../lib/thresholds/engine.js';
import {
	calculateContactCorrelationIntermediate,
	calculateTypingCorrelationIntermediate,
	restoreContactCorrelationIntermediateFromTable,
	restoreTypingCorrelationIntermediateFromTable,
} from '../lib/correlation/engine.js';
import { runCorrelationWorkflow } from '../lib/workflows/index.js';
import { pipelineOptionDefinitions } from './lib/options.js';
import { readDefaultSettings } from './lib/shared.js';

const cliDirectory = dirname(fileURLToPath(import.meta.url));
export const SWEEP_VERSION = 8;
const datasets = {
	coli: { 'germ-name': 'MDR E.coli', directory: 'coli' },
	mrsa: { 'germ-name': 'MRSA', directory: 'mrsa' },
	vre: { 'germ-name': 'VRE', directory: 'vre' },
};
const defaultGrid = {
	'column-filter': [0, 90],
	'call-miss': [0, 0.3, 0.5, 1],
	'call-fail': [0, 0.3, 0.5, 1],
	's-min': [5, 10, 20],
	'f-med': [2, 3, 4, 5],
	'f-mad': [5, 6, 7, 8, 9, 10],
};
const sweepableOptions = pipelineOptionDefinitions.filter(({ group, key }) => group && key !== 'germ-name');
function gridKeyFor({ key }) { return key; }
const optionAliases = new Map();
for (const definition of sweepableOptions) {
	optionAliases.set(definition.name, definition);
}
const GROUP_KEYS = Object.fromEntries(['preparation', 'correlation', 'thresholds'].map((group) => [
	group,
	sweepableOptions.filter((option) => option.group === group).map(gridKeyFor),
]));
const markerWeightKeys = ['call-miss', 'call-fail', 'miss-fail', 'miss-miss', 'fail-fail'];
const silentRenderers = { histogram: () => '', correlation: () => '' };
const FILTERED_LIST_FILES = ['typing.list.tsv', 'location.list.tsv', 'clinic.matrix.tsv', 'ward.matrix.tsv', 'room.matrix.tsv'];
const typingDistanceKeys = ['distance-count', ...markerWeightKeys];

function stageLine(dataset, parameters, status) {
	const settings = Object.entries(parameters).map(([key, value]) => {
		const label = ({ 'call-miss': 'call-miss', 'call-fail': 'call-fail', 'miss-fail': 'miss-fail', 'miss-miss': 'miss-miss', 'fail-fail': 'fail-fail', 's-gap': 'sgap', 'c-gap': 'cgap', 'c-loc': 'cloc', 'c-hop': 'chop', 't-tol': 'ttol', 's-min': 'smin', 'f-med': 'fmed', 'f-mad': 'fmad' })[key] ?? key;
		return `${label}=${Array.isArray(value) ? value.join(',') : value}`;
	});
	console.log([dataset, ...settings, status].join(' | '));
}

async function readCachedMatrix(matrixPath, matrixKey) {
	try {
		const text = await readCacheTSV(matrixPath);
		const matrix = parseTableFiles({ [matrixKey]: text }, 'Cached correlation intermediate')[matrixKey];
		return { matrix };
	} catch { return null; }
}

async function readFilteredStage(folder) {
	try {
		const files = Object.fromEntries(await Promise.all(FILTERED_LIST_FILES.map(async (name) => [name, await readCacheTSV(join(folder, name))])));
		const lists = {
			typing: parseTSV(files['typing.list.tsv'], 'Cached typing list'),
			locations: parseTSV(files['location.list.tsv'], 'Cached location list'),
		};
		for (const name of ['clinic.matrix.tsv', 'ward.matrix.tsv', 'room.matrix.tsv']) parseTableFiles({ [name.replace(/\.tsv$/, '')]: files[name] }, 'Cached preparation matrix');
		return { files, lists };
	} catch { return null; }
}

async function readTypingStage(folder) {
	try {
		const files = {
			typingMatrix: await readCacheTSV(join(folder, 'typing.matrix.tsv')),
			dateMatrix: await readCacheTSV(join(folder, 'typing.date.matrix.tsv')),
		};
		parseTableFiles({ 'typing.matrix': files.typingMatrix, 'typing.date.matrix': files.dateMatrix }, 'Cached typing distances');
		return files;
	} catch { return null; }
}

function pairMatrixTSV(name, ids, pairs, valueKey) {
	const orderedIds = [...new Set(ids)].sort();
	const rows = Object.fromEntries(orderedIds.map((id) => [id, Object.create(null)]));
	for (const pair of pairs.values()) {
		const [row, column] = String(pair.first) > String(pair.second) ? [pair.first, pair.second] : [pair.second, pair.first];
		if (Object.hasOwn(rows, row) && Object.hasOwn(rows, column)) rows[row][column] = pair[valueKey];
	}
	return serializeTable(name, orderedIds, orderedIds.map((id) => [id, rows[id]]));
}

function decodeCacheTSVZip(bytes, expectedName) {
	const entries = unzipSync(bytes);
	const content = entries[expectedName];
	if (!(content instanceof Uint8Array)) throw new Error(`Cache archive is missing ${expectedName}.`);
	return strFromU8(content);
}

export async function readCacheTSV(path) {
	try { return decodeCacheTSVZip(await readFile(`${path}.zip`), basename(path)); }
	catch (zipError) {
		try {
			const legacy = await readFile(path, 'utf8');
			await writeCacheTSV(path, legacy);
			return legacy;
		} catch (error) {
			if (error.code === 'ENOENT' && zipError?.code !== 'ENOENT') throw zipError;
			throw error;
		}
	}
}

export async function writeCacheTSV(path, content) {
	const raw = strToU8(content);
	const zipPath = `${path}.zip`;
	const archive = zipSync({ [basename(path)]: raw }, { level: 1 });
	if (decodeCacheTSVZip(archive, basename(path)) !== content) throw new Error(`Cache archive validation failed for ${path}.`);
	const temporary = `${zipPath}.tmp`;
	await writeFile(temporary, archive);
	await rename(temporary, zipPath);
	if (decodeCacheTSVZip(await readFile(zipPath), basename(path)) !== content) throw new Error(`Written cache archive validation failed for ${path}.`);
	try { await unlink(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
	return zipPath;
}

function thresholdArchiveInfo(tableName) {
	if (!thresholdTableType(tableName)) throw new Error(`Invalid threshold table name: ${tableName}.`);
	return { archiveName: 'thresholds.zip', tableName };
}

function thresholdTableType(tableName) {
	if (/^smin_[^_]+__fmed_[^/]+\.tsv$/.test(tableName)) return 'xMED';
	if (/^smin_[^_]+__fmad_[^/]+\.tsv$/.test(tableName)) return 'MEDxMAD';
	return null;
}

function decodeThresholdArchive(bytes, archivePath) {
	const entries = unzipSync(bytes);
	for (const [name, content] of Object.entries(entries)) {
		if (!thresholdTableType(name) || !(content instanceof Uint8Array)) throw new Error(`Invalid entry ${name} in threshold archive ${archivePath}.`);
	}
	return entries;
}

async function readThresholdArchive(folder, archiveName = 'thresholds.zip') {
	const path = join(folder, archiveName);
	return decodeThresholdArchive(await readFile(path), path);
}

async function writeThresholdArchive(folder, archiveName, entries) {
	const path = join(folder, archiveName);
	const archive = zipSync(entries, { level: 1 });
	const inMemory = decodeThresholdArchive(archive, path);
	for (const [name, expected] of Object.entries(entries)) {
		if (!(inMemory[name] instanceof Uint8Array) || strFromU8(inMemory[name]) !== strFromU8(expected)) throw new Error(`Threshold archive validation failed for ${path}: ${name}.`);
	}
	const temporary = `${path}.tmp`;
	await writeFile(temporary, archive);
	await rename(temporary, path);
	const written = await readThresholdArchive(folder, archiveName);
	for (const [name, expected] of Object.entries(entries)) {
		if (!(written[name] instanceof Uint8Array) || strFromU8(written[name]) !== strFromU8(expected)) throw new Error(`Written threshold archive validation failed for ${path}: ${name}.`);
	}
	return path;
}

function mergeThresholdEntries(target, incoming, source) {
	for (const [name, content] of Object.entries(incoming)) {
		const text = strFromU8(content);
		if (!thresholdTableIsReadable(text, thresholdTableType(name))) throw new Error(`Unreadable threshold table ${name} in ${source}.`);
		if (target[name] instanceof Uint8Array) {
			if (strFromU8(target[name]) !== text) throw new Error(`Conflicting threshold cache copies for ${name} in ${source}.`);
		} else target[name] = strToU8(text);
	}
}

export async function readThresholdCacheTSV(folder, tableName) {
	const { archiveName } = thresholdArchiveInfo(tableName);
	const expectedType = thresholdTableType(tableName);
	try {
		const entries = await readThresholdArchive(folder, archiveName);
		if (entries[tableName] instanceof Uint8Array) {
			const text = strFromU8(entries[tableName]);
			if (!thresholdTableIsReadable(text, expectedType)) throw new Error(`Unreadable threshold table ${tableName} in ${archiveName}.`);
			return text;
		}
	} catch (error) {
		if (error.code !== 'ENOENT') throw error;
	}
	const smin = /^(smin_[^_]+)__/.exec(tableName)?.[1];
	if (smin) {
		try {
			const legacyEntries = await readThresholdArchive(folder, `${smin}.zip`);
			if (legacyEntries[tableName] instanceof Uint8Array) {
				const content = strFromU8(legacyEntries[tableName]);
				await writeThresholdCacheTSV(folder, tableName, content);
				return content;
			}
		} catch (error) { if (error.code !== 'ENOENT') throw error; }
	}
	const legacyZip = join(folder, `${tableName}.zip`);
	const legacyPlain = join(folder, tableName);
	let content;
	try { content = decodeCacheTSVZip(await readFile(legacyZip), tableName); }
	catch (zipError) {
		try { content = await readFile(legacyPlain, 'utf8'); }
		catch (error) { if (error.code === 'ENOENT' && zipError.code !== 'ENOENT') throw zipError; throw error; }
	}
	if (!thresholdTableIsReadable(content, expectedType)) throw new Error(`Unreadable threshold table ${tableName}.`);
	await writeThresholdCacheTSV(folder, tableName, content);
	return content;
}

export async function writeThresholdCacheTSV(folder, tableName, content) {
	const { archiveName } = thresholdArchiveInfo(tableName);
	const expectedType = thresholdTableType(tableName);
	if (!thresholdTableIsReadable(content, expectedType)) throw new Error(`Cannot cache unreadable threshold table ${tableName}.`);
	const currentFiles = await readdir(folder, { withFileTypes: true });
	await migrateThresholdCacheFolder(folder, currentFiles.filter((entry) => entry.isFile()).map((entry) => ({ name: entry.name })));
	let entries = {};
	try { entries = await readThresholdArchive(folder, archiveName); }
	catch (error) { if (error.code !== 'ENOENT') throw error; }
	entries[tableName] = strToU8(content);
	await writeThresholdArchive(folder, archiveName, entries);
	for (const legacy of [join(folder, `${tableName}.zip`), join(folder, tableName)]) {
		try { await unlink(legacy); } catch (error) { if (error.code !== 'ENOENT') throw error; }
	}
	return join(folder, archiveName);
}

async function migrateThresholdCacheFolder(folder, files) {
	const standalone = [];
	const grouped = [];
	for (const file of files) {
		const tableMatch = /^(smin_[^_]+__(?:fmed|fmad)_[^/]+\.tsv)(\.zip)?$/.exec(file.name);
		if (tableMatch) standalone.push({ fileName: file.name, tableName: tableMatch[1] });
		else if (/^smin_[^_]+\.zip$/.test(file.name)) grouped.push(file.name);
	}
	if (!standalone.length && !grouped.length) return;
	let entries = {};
	try { entries = await readThresholdArchive(folder, 'thresholds.zip'); }
	catch (error) { if (error.code !== 'ENOENT') throw error; }
	for (const archiveName of grouped) {
		const groupName = archiveName.replace(/\.zip$/, '');
		const incoming = await readThresholdArchive(folder, archiveName);
		for (const entryName of Object.keys(incoming)) {
			if (!entryName.startsWith(`${groupName}__`)) throw new Error(`Unexpected threshold table ${entryName} in ${join(folder, archiveName)}.`);
		}
		mergeThresholdEntries(entries, incoming, join(folder, archiveName));
	}
	for (const legacy of standalone) {
		const source = join(folder, legacy.fileName);
		let content;
		if (legacy.fileName.endsWith('.zip')) content = decodeCacheTSVZip(await readFile(source), legacy.tableName);
		else content = await readFile(source, 'utf8');
		const incoming = { [legacy.tableName]: strToU8(content) };
		mergeThresholdEntries(entries, incoming, source);
	}
	await writeThresholdArchive(folder, 'thresholds.zip', entries);
	for (const archiveName of grouped) {
		try { await unlink(join(folder, archiveName)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
	}
	for (const legacy of standalone) {
		try { await unlink(join(folder, legacy.fileName)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
	}
}

export async function migrateThresholdCacheTree(folder) {
	let entries;
	try { entries = await readdir(folder, { withFileTypes: true }); }
	catch (error) { if (error.code === 'ENOENT') return; throw error; }
	await migrateThresholdCacheFolder(folder, entries.filter((entry) => entry.isFile()).map((entry) => ({ name: entry.name })));
	for (const entry of entries) if (entry.isDirectory()) await migrateThresholdCacheTree(join(folder, entry.name));
}

export function getSweepGrid(grid = defaultGrid) {
	return {
		preparation: combinations(grid, [...GROUP_KEYS.preparation, ...GROUP_KEYS.correlation].filter((key) => Object.hasOwn(grid, key))),
		thresholds: combinations(grid, GROUP_KEYS.thresholds.filter((key) => Object.hasOwn(grid, key))),
	};
}

export function parseSweepArguments(argv) {
	const options = { dataset: Object.keys(datasets), output: join(cliDirectory, '_output', 'parameter-sweep'), grid: structuredClone(defaultGrid) };
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (arg === '--help') return { help: true };
		const negated = /^--no-([\w-]+)$/.exec(arg);
		if (negated) {
			setOption(options, negated[1], 'false');
			continue;
		}
		const match = /^--([\w-]+)(?:=(.*))?$/.exec(arg);
		if (match) {
			const definition = optionAliases.get(match[1]);
			if (match[2] === undefined && definition?.type === 'boolean') {
				setOption(options, match[1], 'true');
				continue;
			}
			if (match[2] !== undefined) {
				setOption(options, match[1], match[2]);
				continue;
			}
			const value = argv[++index];
			if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value.`);
			setOption(options, match[1], value);
			continue;
		}
		throw new Error(`Unknown option: ${arg}`);
	}
	const invalid = options.dataset.find((dataset) => !Object.hasOwn(datasets, dataset));
	if (invalid) throw new Error(`Unknown dataset “${invalid}”. Choose coli, mrsa, or vre.`);
	options.output = resolve(options.output);
	return options;
}

function setOption(options, name, value) {
	if (name === 'dataset') options.dataset = value.split(',');
	else if (name === 'output') options.output = value;
	else {
		const definition = optionAliases.get(name);
		if (!definition) throw new Error(`Unknown option: --${name}`);
		const key = gridKeyFor(definition);
		const rawValues = splitAxisValues(value, definition);
		const values = rawValues.map((item) => parseAxisValue(item, definition, name));
		if (new Set(values.map((entry) => JSON.stringify(entry))).size !== values.length) throw new Error(`--${name} values cannot contain duplicates.`);
		options.grid[key] = values;
	}
}

function splitAxisValues(value, definition) {
	if (value.includes('|')) return value.split('|');
	if (['number', 'decimal'].includes(definition.type)) return value.split(',');
	return [value];
}

function parseAxisValue(item, definition, name) {
	if (definition.type === 'number' || definition.type === 'decimal') {
		if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(item)) throw new Error(`--${name} values must be numbers.`);
		const number = Number(item);
		if (definition.type === 'number' && !Number.isInteger(number)) throw new Error(`--${name} values must be integers.`);
		if (!Number.isFinite(number) || (definition.min !== undefined && number < definition.min) || (definition.max !== undefined && number > definition.max)) {
			throw new Error(`--${name} values must be between ${definition.min ?? '-Infinity'} and ${definition.max ?? 'Infinity'}.`);
		}
		return number;
	}
	if (definition.type === 'boolean') {
		if (item !== 'true' && item !== 'false') throw new Error(`--${name} values must be true or false.`);
		return item === 'true';
	}
	if (definition.type === 'list' || definition.type === 'unique-list') {
		const values = item.split(',');
		if (values.some((value) => !value || !definition.choices.includes(value))) throw new Error(`--${name} values must use ${definition.choices.join(', ')}.`);
		if (definition.type === 'unique-list' && new Set(values).size !== values.length) throw new Error(`--${name} values cannot contain duplicates.`);
		return values;
	}
	if (!item) throw new Error(`--${name} values cannot be empty.`);
	if ((definition.key === 'from' || definition.key === 'till') && !/^\d{4}-\d{2}-\d{2}$/.test(item)) throw new Error(`--${name} values must use YYYY-MM-DD.`);
	return item;
}

function combinations(grid, keys = Object.keys(grid)) {
	return keys.filter((key) => Object.hasOwn(grid, key)).reduce((rows, key) => rows.flatMap((row) => grid[key].map((value) => ({ ...row, [key]: value }))), [{}]);
}

function slug(parameters) {
	const digest = createHash('sha256').update(JSON.stringify(parameters)).digest('hex').slice(0, 16);
	return `run-${digest}`;
}

function folderSlug(parameters, keys, separator = '___') {
	return keys.filter((key) => Object.hasOwn(parameters, key)).map((key) => {
		const value = parameters[key];
		const normalized = Array.isArray(value) ? value.join(',') : typeof value === 'boolean' ? String(value) : String(value);
		const label = key === 'c-hop' ? 'chop' : key.replace(/[A-Z]/g, (character) => `-${character.toLowerCase()}`);
		return `${label}_${normalized.replace(/[^\w.,-]/g, '-')}`;
	}).join(separator) || 'default';
}

function serializeLists({ typing, locations }) {
	const serialize = (rows) => {
		const columns = Object.keys(rows[0] ?? {});
		return [columns.join('\t'), ...rows.map((row) => columns.map((column) => row[column] ?? '').join('\t'))].join('\n');
	};
	return { 'typing.list.tsv': serialize(typing), 'location.list.tsv': serialize(locations) };
}

function correlationIntermediateFolder(typingFolder, settings) {
	const locations = Array.isArray(settings['c-loc']) ? settings['c-loc'].join(',') : settings['c-loc'];
	const sGap = String(settings['s-gap']).replace(/[^\w.,-]/g, '-');
	const cGap = String(settings['c-gap']).replace(/[^\w.,-]/g, '-');
	const locationLevels = String(locations).replace(/[^\w.,-]/g, '-');
	return join(typingFolder, `sgap_${sGap}__cgap_${cGap}_cloc_${locationLevels}`);
}

function correlationVariantFolder(intermediateFolder, settings) {
	return join(intermediateFolder, `chop_${String(settings['c-hop']).replace(/[^\w.,-]/g, '-')}__ttol_${String(settings['t-tol']).replace(/[^\w.,-]/g, '-')}`);
}

function thresholdCacheFiles(parameters, result) {
	const base = `smin_${parameters['s-min']}`;
	const xMed = result.xMedDetails ?? result.thresholds?.xMED;
	const medMad = result.medMadDetails ?? result.thresholds?.MEDxMAD;
	return {
		[`${base}__fmed_${parameters['f-med']}.tsv`]: thresholdDetailsTSV('xMED', xMed),
		[`${base}__fmad_${parameters['f-mad']}.tsv`]: thresholdDetailsTSV('MEDxMAD', medMad),
	};
}

const thresholdSummaryColumns = pipelineOptionDefinitions.map(({ name }) => name);
const thresholdSummaryOutputColumns = [...thresholdSummaryColumns, 'threshold'];

function parseFolderParameters(folderName, separator) {
	if (!folderName || folderName === 'default') return {};
	return Object.fromEntries(folderName.split(separator).flatMap((part) => {
		part = part.replace(/^_+/, '');
		const separatorIndex = part.indexOf('_');
		if (separatorIndex < 0) return [];
		return [[part.slice(0, separatorIndex), part.slice(separatorIndex + 1)]];
	}));
}

function parseThresholdSummaryParameters(variantFolder, dataset) {
	const variantName = basename(variantFolder);
	const variant = /^chop_(.+)__ttol_(.+)$/.exec(variantName);
	const gapName = basename(dirname(variantFolder));
	const gaps = /^sgap_(.*?)__cgap_(.*?)_cloc_(.*)$/.exec(gapName);
	if (!variant || !gaps) throw new Error(`Cannot read threshold parameters from ${variantFolder}.`);
	const typingFolder = dirname(dirname(variantFolder));
	const preparationFolder = dirname(typingFolder);
	const preparation = parseFolderParameters(basename(preparationFolder), '___');
	const typing = parseFolderParameters(basename(typingFolder), '__');
	return {
		...preparation,
		'germ-name': datasets[dataset]['germ-name'],
		...typing,
		's-gap': gaps[1],
		'c-gap': gaps[2],
		'c-loc': gaps[3],
		'c-hop': variant[1],
		't-tol': variant[2],
	};
}

function thresholdValuesFromTSV(text, tableName) {
	try {
		const tables = parseTableFiles({ [tableName]: text }, 'Threshold summary cache');
		const table = tables[tableName];
		const thresholdRow = table?.rows?.threshold;
		if (!thresholdRow) return null;
		return Object.fromEntries(table.columns.map((column) => [column, thresholdRow[column] ?? null]));
	} catch { return null; }
}

function validThreshold(value) {
	if (value === null || value === undefined || String(value).trim() === '') return null;
	const number = Number(String(value).replace(/%$/, ''));
	return Number.isFinite(number) && number >= 0 ? number : null;
}

function thresholdSummaryCell(xMed, medMad, chop) {
	return Array.from({ length: Number(chop) + 1 }, (_, index) => {
		const key = `c_hop_${index}`;
		const xValue = xMed?.[key];
		const madValue = medMad?.[key];
		const xNumber = validThreshold(xValue);
		const madNumber = validThreshold(madValue);
		return xNumber !== null && xNumber === madNumber ? String(xValue) : '?';
	}).join('|');
}

async function collectThresholdArchives(folder, archives = []) {
	let entries;
	try { entries = await readdir(folder, { withFileTypes: true }); }
	catch (error) { if (error.code === 'ENOENT') return archives; throw error; }
	for (const entry of entries) {
		const path = join(folder, entry.name);
		if (entry.isDirectory()) await collectThresholdArchives(path, archives);
		else if (entry.isFile() && entry.name === 'thresholds.zip') archives.push(path);
	}
	return archives;
}

function parseThresholdArchiveEntries(entries) {
	const fmed = new Map();
	const fmad = new Map();
	for (const [name, content] of Object.entries(entries)) {
		const match = /^smin_(\d+)__(fmed|fmad)_(\d+)\.tsv$/.exec(name);
		if (!match || !(content instanceof Uint8Array)) continue;
		const [, smin, kind, factor] = match;
		const target = kind === 'fmed' ? fmed : fmad;
		if (!target.has(smin)) target.set(smin, new Map());
		target.get(smin).set(factor, thresholdValuesFromTSV(strFromU8(content), kind === 'fmed' ? 'xMED' : 'MEDxMAD'));
	}
	return { fmed, fmad };
}

function thresholdSummaryLine(row) {
	return thresholdSummaryOutputColumns.map((column) => row[column] ?? '').join('\t');
}

async function writeThresholdSummaryChunk(stream, chunk) {
	if (!stream.write(chunk)) await once(stream, 'drain');
}

async function runZipCommand(args, cwd) {
	const process = Bun.spawn(['zip', ...args], { cwd, stdout: 'ignore', stderr: 'pipe' });
	const exitCode = await process.exited;
	if (exitCode !== 0) {
		const details = await new Response(process.stderr).text();
		throw new Error(`Could not create or validate thresholds.tsv.zip: ${details.trim() || `zip exited with code ${exitCode}`}`);
	}
}

export async function writeThresholdSummary(datasetOutput, dataset) {
	const cacheDirectory = join(datasetOutput, 'cache');
	const archivePaths = (await collectThresholdArchives(cacheDirectory)).sort();
	const summaryPath = join(datasetOutput, 'thresholds.tsv.zip');
	const temporaryArchivePath = join(datasetOutput, 'thresholds.tsv.tmp.zip');
	const columns = thresholdSummaryOutputColumns;
	await mkdir(datasetOutput, { recursive: true });
	const temporaryDirectory = await mkdtemp(join(datasetOutput, '.thresholds-'));
	const temporaryTSVPath = join(temporaryDirectory, 'thresholds.tsv');
	const stream = createWriteStream(temporaryTSVPath, { encoding: 'utf8' });
	let batch = [];
	const flush = async () => {
		if (!batch.length) return;
		await writeThresholdSummaryChunk(stream, `${batch.join('\n')}\n`);
		batch = [];
	};
	try {
		await writeThresholdSummaryChunk(stream, `${columns.join('\t')}\n`);
		for (const archivePath of archivePaths) {
			const variantFolder = dirname(archivePath);
			let entries;
			try { entries = decodeThresholdArchive(await readFile(archivePath), archivePath); }
			catch (error) {
				console.error(`${dataset}: skipping unreadable threshold cache ${archivePath}: ${error.message}`);
				continue;
			}
			const parameters = parseThresholdSummaryParameters(variantFolder, dataset);
			const { fmed, fmad } = parseThresholdArchiveEntries(entries);
			const smins = [...fmed.keys()].filter((smin) => fmad.has(smin)).sort((a, b) => Number(a) - Number(b));
			for (const smin of smins) {
				const medVariants = fmed.get(smin);
				const madVariants = fmad.get(smin);
				for (const fmedValue of [...medVariants.keys()].sort((a, b) => Number(a) - Number(b))) {
					const xMed = medVariants.get(fmedValue);
					for (const fmadValue of [...madVariants.keys()].sort((a, b) => Number(a) - Number(b))) {
						const medMad = madVariants.get(fmadValue);
						batch.push(thresholdSummaryLine({
							...parameters,
							's-min': smin,
							'f-med': fmedValue,
							'f-mad': fmadValue,
							'distance-count': parameters['distance-count'] || 'none',
							threshold: thresholdSummaryCell(xMed, medMad, parameters['c-hop']),
						}));
						if (batch.length >= 1000) await flush();
					}
				}
			}
		}
		await flush();
		stream.end();
		await finished(stream);
		await runZipCommand(['-q', '-1', '-j', temporaryArchivePath, 'thresholds.tsv'], temporaryDirectory);
		await runZipCommand(['-T', temporaryArchivePath], datasetOutput);
		await rename(temporaryArchivePath, summaryPath);
		try { await unlink(join(datasetOutput, 'thresholds.tsv')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
	} catch (error) {
		stream.destroy();
		throw error;
	} finally {
		await rm(temporaryDirectory, { recursive: true, force: true });
		try { await unlink(temporaryArchivePath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
	}
	return summaryPath;
}

async function* readThresholdSummaryRows(archivePath) {
	const process = Bun.spawn(['unzip', '-p', archivePath, 'thresholds.tsv'], { stdout: 'pipe', stderr: 'pipe' });
	const decoder = new TextDecoder();
	let buffer = '';
	let headerRead = false;
	const readLine = (line) => {
		const value = line.replace(/\r$/, '');
		if (!value) return null;
		if (!headerRead) {
			headerRead = true;
			return { header: value.split('\t') };
		}
		return { row: value.split('\t') };
	};
	for await (const chunk of process.stdout) {
		buffer += decoder.decode(chunk, { stream: true });
		let lineEnd;
		while ((lineEnd = buffer.indexOf('\n')) >= 0) {
			const parsed = readLine(buffer.slice(0, lineEnd));
			buffer = buffer.slice(lineEnd + 1);
			if (parsed) yield parsed;
		}
	}
	buffer += decoder.decode();
	if (buffer) {
		const parsed = readLine(buffer);
		if (parsed) yield parsed;
	}
	const exitCode = await process.exited;
	if (exitCode !== 0) {
		const details = await new Response(process.stderr).text();
		throw new Error(`Could not read ${archivePath}: ${details.trim() || `unzip exited with code ${exitCode}`}`);
	}
	if (!headerRead) throw new Error(`Threshold summary archive ${archivePath} has no TSV header.`);
}

function thresholdSummaryIndexes(header) {
	const thresholdIndex = header.indexOf('threshold');
	const chopIndex = header.indexOf('c-hop');
	const germNameIndex = header.indexOf('germ-name');
	if (thresholdIndex < 0 || chopIndex < 0 || germNameIndex < 0) throw new Error('A germ threshold summary is missing required columns.');
	return { thresholdIndex, chopIndex, germNameIndex };
}

function isCompleteThresholdRow(row, indexes) {
	const thresholds = (row[indexes.thresholdIndex] ?? '').split('|');
	const expectedHops = Number(row[indexes.chopIndex]) + 1;
	if (!Number.isInteger(expectedHops) || expectedHops <= 0 || thresholds.length !== expectedHops) return false;
	const values = thresholds.map((value) => {
		if (!value.trim() || value === '?') return null;
		const number = Number(value);
		return Number.isFinite(number) && number >= 0 ? number : null;
	});
	return values.every((value) => value !== null && value === values[0]);
}

async function countCompleteThresholdRows(archivePath) {
	let header;
	let count = 0;
	let indexes;
	for await (const entry of readThresholdSummaryRows(archivePath)) {
		if (entry.header) {
			header = entry.header;
			indexes = thresholdSummaryIndexes(header);
		} else if (isCompleteThresholdRow(entry.row, indexes)) count += 1;
	}
	return { header, count };
}

function jointParameterKey(row, header) {
	return header.flatMap((column, index) => column === 'germ-name' || column === 'threshold' ? [] : [row[index]]).join('\t');
}

function jointThresholdScore(thresholds) {
	const values = Object.values(thresholds).flatMap((threshold) => threshold.split('|').map(Number));
	return { sum: values.reduce((total, value) => total + value, 0), max: Math.max(...values) };
}

export async function writeJointThresholdSummary(outputRoot) {
	const germNames = Object.keys(datasets);
	const archivePaths = Object.fromEntries(germNames.map((dataset) => [dataset, join(outputRoot, dataset, 'thresholds.tsv.zip')]));
	const missing = [];
	for (const [dataset, archivePath] of Object.entries(archivePaths)) {
		try { await stat(archivePath); }
		catch (error) { if (error.code === 'ENOENT') missing.push(dataset); else throw error; }
	}
	if (missing.length) {
		console.log(`joint thresholds: skipped; missing germ summaries for ${missing.join(', ')}`);
		return null;
	}

	const summaries = {};
	for (const [dataset, archivePath] of Object.entries(archivePaths)) summaries[dataset] = await countCompleteThresholdRows(archivePath);
	const header = summaries[germNames[0]].header;
	if (germNames.some((dataset) => summaries[dataset].header.join('\t') !== header.join('\t'))) {
		throw new Error('Germ threshold summaries have incompatible columns.');
	}
	const indexes = thresholdSummaryIndexes(header);
	const parameterColumns = header.filter((column) => column !== 'germ-name' && column !== 'threshold');
	const thresholdColumns = germNames.map((dataset) => `threshold_${dataset}`);
	const outputColumns = [...thresholdColumns, ...parameterColumns];
	const anchor = [...germNames].sort((a, b) => summaries[a].count - summaries[b].count || a.localeCompare(b))[0];
	const candidates = new Map();
	for await (const entry of readThresholdSummaryRows(archivePaths[anchor])) {
		if (entry.header || !isCompleteThresholdRow(entry.row, indexes)) continue;
		const row = entry.row;
		const key = jointParameterKey(row, header);
		if (candidates.has(key)) throw new Error(`Duplicate parameter combination in ${anchor} summary.`);
		candidates.set(key, { params: key.split('\t'), thresholds: { [anchor]: row[indexes.thresholdIndex] } });
	}
	for (const dataset of germNames.filter((name) => name !== anchor)) {
		for await (const entry of readThresholdSummaryRows(archivePaths[dataset])) {
			if (entry.header || !isCompleteThresholdRow(entry.row, indexes)) continue;
			const row = entry.row;
			const candidate = candidates.get(jointParameterKey(row, header));
			if (candidate) candidate.thresholds[dataset] = row[indexes.thresholdIndex];
		}
	}
	const ranked = [...candidates.values()]
		.filter((candidate) => germNames.every((dataset) => Object.hasOwn(candidate.thresholds, dataset)))
		.map((candidate) => ({ ...candidate, ...jointThresholdScore(candidate.thresholds) }))
		.sort((a, b) => a.sum - b.sum || a.max - b.max || a.params.join('\t').localeCompare(b.params.join('\t'), undefined, { numeric: true }));
	const lines = [outputColumns.join('\t'), ...ranked.map((candidate) => [
		...germNames.map((dataset) => candidate.thresholds[dataset]),
		...candidate.params,
	].join('\t'))];
	const jointPath = join(outputRoot, 'thresholds.tsv');
	const temporaryPath = `${jointPath}.tmp`;
	await mkdir(outputRoot, { recursive: true });
	await writeFile(temporaryPath, `${lines.join('\n')}\n`);
	await rename(temporaryPath, jointPath);
	console.log(`joint thresholds: wrote ${ranked.length} perfect parameter combinations to ${jointPath}`);
	return jointPath;
}

async function writeDistanceCoverageThresholdSummary(outputRoot, jointSummaryPath, { fileName, firstDistance, binCount, minimumBins }) {
	const summary = await readFile(jointSummaryPath, 'utf8');
	const [headerLine, ...lines] = summary.trimEnd().split('\n');
	if (!headerLine) throw new Error(`Joint threshold summary ${jointSummaryPath} has no header.`);
	const header = headerLine.split('\t');
	const requiredColumns = ['s-min', 'from', 'till', 'date-required', 'row-filter', 'column-filter', 'distance-count', 'call-miss', 'call-fail', 'miss-fail', 'miss-miss', 'fail-fail', 'clinic-required', 'ward-required', 'room-required', 'pseudonymize', 's-gap', 'c-loc', 'c-gap', 'c-hop', 't-tol', 'f-med', 'f-mad'];
	const missingColumns = requiredColumns.filter((column) => !header.includes(column));
	if (missingColumns.length) throw new Error(`Joint threshold summary is missing columns required for minimum-coverage filtering: ${missingColumns.join(', ')}.`);
	const rows = lines.filter(Boolean).map((line) => ({
		line,
		values: Object.fromEntries(header.map((column, index) => [column, line.split('\t')[index] ?? ''])),
	}));
	const correlationCache = new Map();
	const hasMinimumCoverage = async (dataset, row) => {
		const correlationPath = join(thresholdChartCacheFolder(outputRoot, dataset, row), 'correlation.tsv');
		try {
			let pending = correlationCache.get(correlationPath);
			if (!pending) {
				pending = readCacheTSV(correlationPath).then((content) => parseTableFiles({ correlation: content }, 'Minimum-distance coverage correlation').correlation);
				correlationCache.set(correlationPath, pending);
			}
			const table = await pending;
			const minimumPairs = Number(row['s-min']);
			let populatedBins = 0;
			for (let distance = firstDistance; distance < firstDistance + binCount; distance += 1) {
				const total = Number(table.rows[String(distance)]?.total ?? 0);
				if (total > 0 && total >= minimumPairs) populatedBins += 1;
			}
			return populatedBins >= minimumBins;
		} catch {
			correlationCache.delete(correlationPath);
			return false;
		}
	};
	const retained = [];
	for (const row of rows) {
		let passes = true;
		for (const dataset of Object.keys(datasets)) {
			if (!await hasMinimumCoverage(dataset, row.values)) {
				passes = false;
				break;
			}
		}
		if (passes) retained.push(row.line);
	}
	const outputPath = join(outputRoot, fileName);
	const temporaryPath = `${outputPath}.tmp`;
	await mkdir(outputRoot, { recursive: true });
	await writeFile(temporaryPath, `${[headerLine, ...retained].join('\n')}\n`);
	await rename(temporaryPath, outputPath);
	const filterLabel = fileName.replace(/^thresholds\./, '').replace(/\.tsv$/, '');
	console.log(`joint thresholds ${filterLabel}: retained ${retained.length}/${rows.length} combinations in ${outputPath}`);
	return outputPath;
}

export async function writeMinimumCoverageThresholdSummary(outputRoot, jointSummaryPath = join(outputRoot, 'thresholds.tsv')) {
	return writeDistanceCoverageThresholdSummary(outputRoot, jointSummaryPath, {
		fileName: 'thresholds.min27.tsv', firstDistance: 0, binCount: 30, minimumBins: 27,
	});
}

export async function writeFirstTenMinimumDistanceThresholdSummary(outputRoot, jointSummaryPath = join(outputRoot, 'thresholds.tsv')) {
	return writeDistanceCoverageThresholdSummary(outputRoot, jointSummaryPath, {
		fileName: 'thresholds.min9.tsv', firstDistance: 0, binCount: 10, minimumBins: 9,
	});
}

function thresholdChartCacheFolder(outputRoot, dataset, row) {
	const preparation = {
		from: row.from,
		till: row.till,
		'date-required': row['date-required'] === 'true',
		'row-filter': Number(row['row-filter']),
		'column-filter': Number(row['column-filter']),
		'distance-count': row['distance-count'] === 'none' ? [] : row['distance-count'].split(',').filter(Boolean),
		'call-miss': Number(row['call-miss']),
		'call-fail': Number(row['call-fail']),
		'miss-fail': Number(row['miss-fail']),
		'miss-miss': Number(row['miss-miss']),
		'fail-fail': Number(row['fail-fail']),
		'clinic-required': row['clinic-required'] === 'true',
		'ward-required': row['ward-required'] === 'true',
		'room-required': row['room-required'] === 'true',
		pseudonymize: row.pseudonymize === 'true',
	};
	const filterKeys = GROUP_KEYS.preparation.filter((key) => !typingDistanceKeys.includes(key));
	const preparationFolder = join(outputRoot, dataset, 'cache', folderSlug({ ...preparation, 'germ-name': datasets[dataset]['germ-name'] }, filterKeys));
	const typingFolder = join(preparationFolder, folderSlug(preparation, typingDistanceKeys, '__'));
	const correlationSettings = {
		's-gap': Number(row['s-gap']),
		'c-gap': Number(row['c-gap']),
		'c-loc': row['c-loc'].split(',').filter(Boolean),
		'c-hop': Number(row['c-hop']),
		't-tol': Number(row['t-tol']),
	};
	return correlationVariantFolder(correlationIntermediateFolder(typingFolder, correlationSettings), correlationSettings);
}

async function removeStaleThresholdCharts(cacheFolder, expectedByFolder) {
	let entries;
	try { entries = await readdir(cacheFolder, { withFileTypes: true }); }
	catch (error) { if (error.code === 'ENOENT') return; throw error; }
	for (const entry of entries) {
		const path = join(cacheFolder, entry.name);
		if (entry.isDirectory()) await removeStaleThresholdCharts(path, expectedByFolder);
		else if (entry.isFile() && /^threshold__smin_\d+__fmed_\d+__fmad_\d+\.png$/.test(entry.name) && !expectedByFolder.get(cacheFolder)?.has(entry.name)) {
			await unlink(path);
		}
	}
}

export async function writeJointThresholdCharts(outputRoot, jointSummaryPath = join(outputRoot, 'thresholds.tsv')) {
	const text = await readFile(jointSummaryPath, 'utf8');
	const [headerLine, ...lines] = text.trimEnd().split('\n');
	const header = headerLine.split('\t');
	const rows = lines.filter(Boolean).map((line) => Object.fromEntries(header.map((column, index) => [column, line.split('\t')[index] ?? ''])));
	const stagedCharts = [];
	const expectedByFolder = new Map();
	const total = rows.length * Object.keys(datasets).length;
	let completed = 0;
	try {
		for (const row of rows) {
			for (const dataset of Object.keys(datasets)) {
				const correlationFolder = thresholdChartCacheFolder(outputRoot, dataset, row);
				const fileName = `threshold__smin_${row['s-min']}__fmed_${row['f-med']}__fmad_${row['f-mad']}.png`;
				if (!expectedByFolder.has(correlationFolder)) expectedByFolder.set(correlationFolder, new Set());
				expectedByFolder.get(correlationFolder).add(fileName);
				try {
					const correlation = await readCacheTSV(join(correlationFolder, 'correlation.tsv'));
					const tables = parseTableFiles({ correlation }, 'Cached threshold chart correlation');
					const result = calculateThresholds(tables, {
						's-min': Number(row['s-min']),
						'f-med': Number(row['f-med']),
						'f-mad': Number(row['f-mad']),
					});
					result.summary.organism = datasets[dataset]['germ-name'];
					result.chart.parameters = {
						's-gap': Number(row['s-gap']),
						'c-gap': Number(row['c-gap']),
						'c-loc': row['c-loc'].split(',').filter(Boolean),
						't-tol': Number(row['t-tol']),
					};
					const svg = await renderCorrelationChart(thresholdChartOptions(result));
					const png = await svgToPng(svg, 2);
					const path = join(correlationFolder, fileName);
					const temporaryPath = `${path}.tmp`;
					await writeFile(temporaryPath, png);
					stagedCharts.push({ path, temporaryPath });
				} catch (error) {
					throw new Error(`${dataset}: could not render ${fileName}: ${error.message}`);
				}
				completed += 1;
				if (completed % 25 === 0 || completed === total) console.log(`threshold charts: ${completed}/${total}`);
			}
		}
		for (const { path, temporaryPath } of stagedCharts) await rename(temporaryPath, path);
		for (const dataset of Object.keys(datasets)) await removeStaleThresholdCharts(join(outputRoot, dataset, 'cache'), expectedByFolder);
	} catch (error) {
		for (const { temporaryPath } of stagedCharts) {
			try { await unlink(temporaryPath); } catch (unlinkError) { if (unlinkError.code !== 'ENOENT') throw unlinkError; }
		}
		throw error;
	}
	console.log(`threshold charts: wrote ${stagedCharts.length} PNGs across ${rows.length} parameter combinations`);
	return stagedCharts.length;
}

function thresholdDetailsTSV(name, details) {
	const hops = details.map(({ key }) => key);
	const metrics = name === 'xMED'
		? ['median', 'cutOff', 'threshold']
		: ['median', 'medianAbsoluteDeviation', 'cutOff', 'threshold'];
	return serializeTable(name, hops, metrics.map((metric) => [metric, Object.fromEntries(details.map((detail) => [detail.key, detail[metric] ?? '']))]));
}

function thresholdTableIsReadable(text, expectedName) {
	try { return Object.hasOwn(parseTableFiles({ [expectedName]: text }, 'Cached threshold table'), expectedName); }
	catch { return false; }
}

async function readCorrelationStage(folder) {
	try {
		const correlation = await readCacheTSV(join(folder, 'correlation.tsv'));
		const tables = parseTableFiles({ correlation }, 'Cached correlation');
		return { correlation, tables };
	} catch { return null; }
}

async function writeCorrelationFiles(folder, files) {
	const correlation = files.correlation ?? files['correlation.tsv'];
	if (typeof correlation !== 'string') throw new Error('Correlation result did not contain correlation.tsv.');
	const tables = parseTableFiles({ correlation }, 'New correlation cache');
	if (!Object.hasOwn(tables, 'correlation')) throw new Error('Correlation result did not contain correlation.tsv.');
	await writeCacheTSV(join(folder, 'correlation.tsv'), correlation);
}

export function thresholdRecord(parameters, result) {
	const xMed = result.thresholds.xMED;
	const medMad = result.thresholds.MEDxMAD;
	const allHopsAgree = xMed.length > 0 && xMed.every((row, index) => {
		const other = medMad[index];
		return other && row.key === other.key && Number.isFinite(row.threshold) && row.threshold >= 0 && row.threshold === other.threshold;
	});
	return {
		...parameters,
		allHopsAgree,
		xMedThresholds: Object.fromEntries(xMed.map(({ key, threshold }) => [key, threshold])),
		medMadThresholds: Object.fromEntries(medMad.map(({ key, threshold }) => [key, threshold])),
		xMedDetails: xMed,
		medMadDetails: medMad,
		eligibleDistances: result.summary.eligibleDistances,
		totalTypingPairs: result.summary.totalTypingPairs,
		thresholdSummary: result.summary,
		thresholdStatistics: result.statistics,
	};
}

async function runDataset(dataset, outputRoot, defaults, grid) {
	await runDatasetWork(dataset, outputRoot, defaults, grid);
}

async function runThresholdSweep(dataset, correlationFolder, thresholdGrid, thresholdKeys) {
	let tables;
	try { tables = (await readCorrelationStage(correlationFolder)).tables; }
	catch { tables = null; }
	const thresholdsBySmin = new Map();
	for (const thresholds of thresholdGrid) {
		const smin = thresholds['s-min'] ?? 'default';
		if (!thresholdsBySmin.has(smin)) thresholdsBySmin.set(smin, []);
		thresholdsBySmin.get(smin).push(thresholds);
	}
	for (const [smin, variants] of thresholdsBySmin) {
		const missing = [];
		for (const thresholds of variants) {
			let complete = true;
			for (const [name] of Object.entries(thresholdCacheFiles(thresholds, { xMedDetails: [], medMadDetails: [] }))) {
				const tableName = name.includes('__fmed_') ? 'xMED' : 'MEDxMAD';
				try {
					if (!thresholdTableIsReadable(await readThresholdCacheTSV(correlationFolder, name), tableName)) complete = false;
				} catch { complete = false; }
			}
			if (!complete) missing.push(thresholds);
		}
		stageLine(dataset, smin === 'default' ? {} : { 's-min': smin }, missing.length ? 'calculating...' : 'from cache');
		for (const thresholds of missing) {
			try {
				if (!tables) throw new Error('Cached correlation table is missing or invalid.');
				const result = calculateThresholds(tables, Object.fromEntries(thresholdKeys.map((key) => [key, thresholds[key]])));
				const record = thresholdRecord(thresholds, result);
				for (const [name, value] of Object.entries(thresholdCacheFiles(thresholds, record))) {
					const tableName = name.includes('__fmed_') ? 'xMED' : 'MEDxMAD';
					if (!thresholdTableIsReadable(value, tableName)) throw new Error(`Could not validate threshold table ${name}.`);
					await writeThresholdCacheTSV(correlationFolder, name, value);
				}
			} catch (error) {
				console.error(`${dataset}: threshold calculation failed: ${error.message}`);
			}
		}
	}
}

async function runDatasetWork(dataset, outputRoot, defaults, grid) {
	const { directory, 'germ-name': germName } = datasets[dataset];
	const inputDirectory = join(cliDirectory, '..', '_data', '_pre', directory);
	const [typingText, locationText] = await Promise.all([
		readFile(join(inputDirectory, 'cgmlst.tsv'), 'utf8'),
		readFile(join(inputDirectory, 'locations.tsv'), 'utf8'),
	]);
	const datasetOutput = join(outputRoot, dataset);
	const cacheDirectory = join(datasetOutput, 'cache');
	await mkdir(cacheDirectory, { recursive: true });
	await migrateThresholdCacheTree(cacheDirectory);
	const prepKeys = GROUP_KEYS.preparation.filter((key) => Object.hasOwn(grid, key));
	const correlationKeys = GROUP_KEYS.correlation.filter((key) => Object.hasOwn(grid, key));
	const intermediateKeys = ['s-gap', 'c-gap', 'c-loc'].filter((key) => correlationKeys.includes(key));
	const variantKeys = ['c-hop', 't-tol'].filter((key) => correlationKeys.includes(key));
	const thresholdKeys = GROUP_KEYS.thresholds.filter((key) => Object.hasOwn(grid, key));
	const preparationGrid = combinations(grid, prepKeys);
	const intermediateGrid = combinations(grid, intermediateKeys);
	const variantGrid = combinations(grid, variantKeys);
	const thresholdGrid = combinations(grid, thresholdKeys);
	const typingRows = parseTSV(typingText, 'Typing');
	const locationRows = parseTSV(locationText, 'Location');
	const filterKeys = GROUP_KEYS.preparation.filter((key) => !typingDistanceKeys.includes(key));
	const weightKeys = typingDistanceKeys;

	for (const preparationParameters of preparationGrid) {
		const filterSettings = { ...defaults.preparation, 'germ-name': germName, ...Object.fromEntries(filterKeys.map((key) => [key, preparationParameters[key] ?? defaults.preparation[key]])) };
		const preparationFolder = join(cacheDirectory, folderSlug({ ...filterSettings, 'germ-name': germName }, filterKeys));
		const typingFolder = join(preparationFolder, folderSlug({ ...defaults.preparation, ...preparationParameters }, weightKeys, '__'));
		let filteredStage;
		let typingStage;
		let source;
		let correlationInput;
		try {
			filteredStage = await readFilteredStage(preparationFolder);
			const filterParameters = Object.fromEntries(filterKeys.filter((key) => Object.hasOwn(grid, key)).map((key) => [key, filterSettings[key]]));
			if (filteredStage) stageLine(dataset, filterParameters, 'from cache');
			else {
				stageLine(dataset, filterParameters, 'calculating...');
				const filtered = await filterPreparationData(typingRows, locationRows, filterSettings);
				await pseudonymizePreparationData(filtered, { enabled: Boolean(filterSettings.pseudonymize) });
				await mkdir(preparationFolder, { recursive: true });
				const files = serializeLists({ typing: filtered.typing, locations: filtered.locations });
				const locations = await calculateLocationMatrices(filtered.locations);
				for (const [name, matrix] of Object.entries({ clinic: locations.clinic, ward: locations.ward, room: locations.room })) files[`${name}.matrix.tsv`] = matrix.tabline();
				for (const [name, content] of Object.entries(files)) await writeCacheTSV(join(preparationFolder, name), content);
				filteredStage = { files, lists: { typing: filtered.typing, locations: filtered.locations } };
			}

			const typingParameters = Object.fromEntries(weightKeys.map((key) => [key, preparationParameters[key] ?? defaults.preparation[key]]));
			const displayedTypingParameters = Object.fromEntries(weightKeys.filter((key) => Object.hasOwn(grid, key)).map((key) => [key, typingParameters[key]]));
			typingStage = await readTypingStage(typingFolder);
			if (typingStage) stageLine(dataset, displayedTypingParameters, 'from cache');
			else {
				stageLine(dataset, displayedTypingParameters, 'calculating...');
				const effectivePreparation = { ...defaults.preparation, ...filterSettings, ...typingParameters };
				const alleleFields = Object.keys(filteredStage.lists.typing[0] ?? {}).filter((field) => !['sequenceID', 'patientID', 'sampleDate'].includes(field));
				const calculated = await calculateTypingMatrices(filteredStage.lists.typing, alleleFields, {
					count: effectivePreparation['distance-count'] ?? [], weights: effectivePreparation,
					weightOverrides: markerWeightKeys.filter((key) => Object.hasOwn(grid, key)),
				});
				typingStage = { typingMatrix: calculated.typingMatrix.lines.join('\n'), dateMatrix: calculated.dateMatrix.lines.join('\n') };
				await mkdir(typingFolder, { recursive: true });
				await writeCacheTSV(join(typingFolder, 'typing.matrix.tsv'), typingStage.typingMatrix);
				await writeCacheTSV(join(typingFolder, 'typing.date.matrix.tsv'), typingStage.dateMatrix);
			}

			const alleleColumns = Object.keys(filteredStage.lists.typing[0] ?? {}).filter((field) => !['sequenceID', 'patientID', 'sampleDate'].includes(field)).length;
			source = {
				typingMatrix: typingStage.typingMatrix,
				dateMatrix: typingStage.dateMatrix,
				clinic: filteredStage.files['clinic.matrix.tsv'], ward: filteredStage.files['ward.matrix.tsv'], room: filteredStage.files['room.matrix.tsv'],
				sequencePatientMap: serializeTable('sequencePatientMap', ['patientID'], filteredStage.lists.typing.map((row) => [row.sequenceID, { patientID: row.patientID }])),
				info: serializeTable('info', ['value'], [['schemaLength', { value: alleleColumns }], ['germName', { value: germName }]]),
			};
			correlationInput = await parsePreparationSource(source, 'Sweep preparation stage');
		} catch (error) {
			console.error(`${dataset}: failed preparation ${slug(preparationParameters)}: ${error.message}`);
			continue;
		}

		for (const intermediateParameters of intermediateGrid) {
			const intermediateSettings = { ...defaults.correlation, ...intermediateParameters };
			let typingIntermediate;
			let contactIntermediate;
			try {
				const sGapPath = join(typingFolder, `typing.sgap_${intermediateSettings['s-gap']}.tsv`);
				const cachedTypingStage = await readCachedMatrix(sGapPath, 'typing.matrix');
				typingIntermediate = null;
				if (cachedTypingStage) {
					try { typingIntermediate = restoreTypingCorrelationIntermediateFromTable(cachedTypingStage.matrix, correlationInput); }
					catch { typingIntermediate = null; }
				}
				if (typingIntermediate) stageLine(dataset, { 's-gap': intermediateSettings['s-gap'] }, 'from cache');
				else {
					stageLine(dataset, { 's-gap': intermediateSettings['s-gap'] }, 'calculating...');
					typingIntermediate = calculateTypingCorrelationIntermediate(correlationInput, intermediateSettings['s-gap']);
					await writeCacheTSV(sGapPath, pairMatrixTSV('typing.matrix', typingIntermediate.typingMatrix.ids, typingIntermediate.typingMatrix.pairs, 'distance'));
				}

				const contactPath = join(typingFolder, `contacts.cgap_${intermediateSettings['c-gap']}__cloc_${intermediateSettings['c-loc'].join(',')}.tsv`);
				const cachedContactStage = await readCachedMatrix(contactPath, 'location.matrix');
				contactIntermediate = null;
				if (cachedContactStage) {
					try { contactIntermediate = restoreContactCorrelationIntermediateFromTable(cachedContactStage.matrix, intermediateSettings); }
					catch { contactIntermediate = null; }
				}
				if (contactIntermediate) stageLine(dataset, { 'c-gap': intermediateSettings['c-gap'], 'c-loc': intermediateSettings['c-loc'] }, 'from cache');
				else {
					stageLine(dataset, { 'c-gap': intermediateSettings['c-gap'], 'c-loc': intermediateSettings['c-loc'] }, 'calculating...');
					const allPatients = [...new Set(Object.values(correlationInput.sequencePatientMap.rows).map((row) => row.patientID).filter(Boolean))];
					contactIntermediate = calculateContactCorrelationIntermediate(correlationInput, intermediateSettings, allPatients);
					await writeCacheTSV(contactPath, pairMatrixTSV('location.matrix', contactIntermediate.location.ids, contactIntermediate.location.pairs, 'days'));
				}
			} catch (error) {
				console.error(`${dataset}: failed intermediates ${slug({ ...preparationParameters, ...intermediateParameters })}: ${error.message}`);
				continue;
			}

			for (const variantParameters of variantGrid) {
				const correlationSettings = { ...intermediateSettings, ...variantParameters };
				const intermediateFolder = correlationIntermediateFolder(typingFolder, correlationSettings);
				const correlationFolder = correlationVariantFolder(intermediateFolder, correlationSettings);
				await mkdir(correlationFolder, { recursive: true });
				try {
					const finalParameters = Object.fromEntries(['c-hop', 't-tol'].map((key) => [key, correlationSettings[key]]));
					let cached = await readCorrelationStage(correlationFolder);
					if (cached) stageLine(dataset, finalParameters, 'from cache');
					else {
						stageLine(dataset, finalParameters, 'calculating...');
						const result = await runCorrelationWorkflow({ source, settings: correlationSettings, renderers: silentRenderers, intermediates: { typing: typingIntermediate, ...contactIntermediate } });
						await writeCorrelationFiles(correlationFolder, result.storedFiles);
						cached = await readCorrelationStage(correlationFolder);
						if (!cached) throw new Error('Could not verify correlation.tsv.zip after writing.');
					}
				} catch (error) {
					console.error(`${dataset}: failed correlation ${slug({ ...preparationParameters, ...intermediateParameters, ...variantParameters })}: ${error.message}`);
					continue;
				}
				await runThresholdSweep(dataset, correlationFolder, thresholdGrid, thresholdKeys);
			}
		}
	}
	await writeThresholdSummary(datasetOutput, dataset);
}

async function main() {
	const options = parseSweepArguments(process.argv.slice(2));
	if (options.help) {
		console.log('Usage: bun parameter-sweep [--dataset=coli,mrsa,vre] [--output=directory]');
		console.log(`Calculation options accept pipe-separated values to sweep: ${sweepableOptions.map(({ name }) => `--${name}`).join(', ')}`);
		console.log('Existing default axes: --column-filter=0|90 --call-miss=0|0.3|0.5|1 --call-fail=0|0.3|0.5|1 --s-min=5|10|20 --f-med=2|3|4|5 --f-mad=5|6|7|8|9|10');
		console.log('Comma-separated numeric sweep lists remain supported. Quote pipe values so the shell passes them as one argument.');
		return;
	}
	const defaults = await readDefaultSettings();
	await mkdir(options.output, { recursive: true });
	for (const dataset of options.dataset) await runDataset(dataset, options.output, defaults, options.grid);
	const jointSummaryPath = await writeJointThresholdSummary(options.output);
	if (jointSummaryPath) {
		await writeMinimumCoverageThresholdSummary(options.output, jointSummaryPath);
		await writeFirstTenMinimumDistanceThresholdSummary(options.output, jointSummaryPath);
		await writeJointThresholdCharts(options.output, jointSummaryPath);
	}
	console.log(`Sweep complete. Cached TSV tables saved under ${options.output}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((error) => {
		console.error(`parameter-sweep.js: ${error.message}`);
		process.exitCode = 1;
	});
}
