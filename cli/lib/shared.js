import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { strToU8, zipSync } from '../../lib/external/fflate.min.js';
import { svgToPng } from '../../lib/charts/svg-to-png.js';
import { svgToPdf } from '../../lib/charts/svg-to-pdf.js';
import { renderTableSvg } from './table-svg.js';
import { canonicalPreparationTableName, CORRELATION_TABLES, parseTableFiles, PREPARATION_TABLES, THRESHOLD_SOURCE_TABLES } from '../../lib/tables/tables.js';

function isObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function mergeConfiguration(base, override) {
	const merged = { ...base };
	for (const [key, value] of Object.entries(override)) {
		merged[key] = isObject(value) && isObject(base[key])
			? mergeConfiguration(base[key], value)
			: value;
	}
	return merged;
}

export async function readDefaultSettings(configurationPath) {
	const url = new URL('../../settings.default.json', import.meta.url);
	const defaults = JSON.parse(await readFile(url, 'utf8'));
	if (configurationPath === undefined) return defaults;
	const path = isAbsolute(configurationPath) ? configurationPath : resolve(process.cwd(), configurationPath);
	let text;
	try {
		text = await readFile(path, 'utf8');
	} catch (error) {
		throw new Error(`Could not read configuration file “${configurationPath}”: ${error.message}`);
	}
	let override;
	try {
		override = JSON.parse(text);
	} catch (error) {
		throw new Error(`Could not parse configuration file “${configurationPath}” as JSON: ${error.message}`);
	}
	if (!isObject(override)) throw new Error(`Configuration file “${configurationPath}” must contain a JSON object.`);
	for (const section of ['preparation', 'correlation', 'thresholds']) {
		if (Object.hasOwn(override, section) && !isObject(override[section])) {
			throw new Error(`Configuration section “${section}” must be a JSON object.`);
		}
	}
	for (const [section, values] of Object.entries(override)) {
		if (['preparation', 'correlation', 'thresholds'].includes(section) && isObject(values)) {
			for (const key of Object.keys(values)) {
				if (/[A-Z_]/.test(key)) throw new Error(`Configuration option “${section}.${key}” must use kebab-case.`);
			}
		}
	}
	return mergeConfiguration(defaults, override);
}

function optionValue(raw, definition, flag) {
	if (definition.type === 'string') {
		if (!raw.trim()) throw new Error(`${flag} requires a non-empty value.`);
		return raw;
	}
	if (definition.type === 'number' || definition.type === 'optional-number') {
		if (!/^-?\d+$/.test(raw)) throw new Error(`${flag} requires a whole number.`);
		const value = Number(raw);
		if (!Number.isSafeInteger(value)) throw new Error(`${flag} is outside the supported number range.`);
		if (definition.min !== undefined && value < definition.min) throw new Error(`${flag} must be at least ${definition.min}.`);
		if (definition.max !== undefined && value > definition.max) throw new Error(`${flag} must be at most ${definition.max}.`);
		if (definition.choices && !definition.choices.includes(value)) throw new Error(`${flag} must be one of: ${definition.choices.join(', ')}.`);
		return value;
	}
	if (definition.type === 'decimal') {
		if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) throw new Error(`${flag} requires a finite number.`);
		const value = Number(raw);
		if (!raw.trim() || !Number.isFinite(value)) throw new Error(`${flag} requires a finite number.`);
		if (definition.min !== undefined && value < definition.min) throw new Error(`${flag} must be at least ${definition.min}.`);
		if (definition.max !== undefined && value > definition.max) throw new Error(`${flag} must be at most ${definition.max}.`);
		return value;
	}
	if (definition.type === 'list' || definition.type === 'unique-list') {
		const values = raw.split(',').map((value) => value.trim());
		if (definition.type === 'list') values.splice(0, values.length, ...values.filter(Boolean));
		if (definition.type === 'unique-list' && values.some((value) => !value)) throw new Error(`${flag} requires comma-separated values without empty entries.`);
		if (!values.length) throw new Error(`${flag} requires one or more comma-separated values.`);
		const invalid = values.find((value) => !definition.choices.includes(value));
		if (invalid) throw new Error(`${flag} contains “${invalid}”. Choose from: ${definition.choices.join(', ')}.`);
		if (definition.type === 'unique-list' && new Set(values).size !== values.length) throw new Error(`${flag} cannot contain duplicate values.`);
		return [...new Set(values)];
	}
	if (definition.type === 'ranges' || definition.type === 'optional-ranges') {
		const values = raw.split(',').map((value) => value.trim());
		if (!values.length || values.some((value) => !value)) throw new Error(`${flag} requires comma-separated nonnegative distances or “all”.`);
		const normalized = values.map((value) => {
			if (value === 'all') return value;
			if (!/^\d+$/.test(value)) throw new Error(`${flag} contains invalid distance “${value}”. Use nonnegative whole numbers or “all”.`);
			const distance = Number(value);
			if (!Number.isSafeInteger(distance)) throw new Error(`${flag} contains a distance outside the supported number range.`);
			return String(distance);
		});
		return [...new Set(normalized)];
	}
	throw new Error(`Unsupported CLI option type for ${flag}.`);
}

export function parseCommandLine({ command, positionals, options, argv = process.argv.slice(2) }) {
	if (argv.length === 0) return { help: true };
	const values = Object.fromEntries(options.map((option) => [option.key, option.default]));
	const provided = new Set();
	const files = [];
	let positionalOnly = false;
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (!positionalOnly && arg === '--') {
			positionalOnly = true;
			continue;
		}
		if (!positionalOnly && arg === '--help') return { help: true };
		if (!positionalOnly && arg.startsWith('--')) {
			const negative = arg.startsWith('--no-');
			const nameAndValue = arg.slice(negative ? 5 : 2);
			const equalsAt = nameAndValue.indexOf('=');
			const name = equalsAt < 0 ? nameAndValue : nameAndValue.slice(0, equalsAt);
			const inlineValue = equalsAt < 0 ? undefined : nameAndValue.slice(equalsAt + 1);
			const definition = options.find((option) => option.name === name);
			if (!definition) throw new Error(`Unknown option: ${arg}`);
			if (definition.parameterless && inlineValue !== undefined) throw new Error(`--${name} does not take a value.`);
			if (definition.type === 'boolean') {
				if (negative && inlineValue !== undefined) throw new Error(`${arg} does not take a value.`);
				if (inlineValue !== undefined && inlineValue !== 'true' && inlineValue !== 'false') {
					throw new Error(`${arg} requires “true” or “false”.`);
				}
				values[definition.key] = inlineValue === undefined ? !negative : inlineValue === 'true';
				provided.add(definition.key);
				continue;
			}
			if (definition.type === 'optional-ranges') {
				if (negative && inlineValue !== undefined) throw new Error(`${arg} does not take a value.`);
				if (negative) values[definition.key] = false;
				else if (inlineValue === undefined) values[definition.key] = true;
				else if (inlineValue === 'true' || inlineValue === 'false') values[definition.key] = inlineValue === 'true';
				else values[definition.key] = optionValue(inlineValue, definition, `--${name}`);
				provided.add(definition.key);
				continue;
			}
			if (definition.type === 'optional-number') {
				if (negative && inlineValue !== undefined) throw new Error(`${arg} does not take a value.`);
				if (negative) values[definition.key] = false;
				else if (inlineValue === undefined || inlineValue === 'true') values[definition.key] = true;
				else if (inlineValue === 'false') values[definition.key] = false;
				else values[definition.key] = optionValue(inlineValue, definition, `--${name}`);
				provided.add(definition.key);
				continue;
			}
			if (negative) throw new Error(`${arg} is only valid for boolean options.`);
			const raw = inlineValue !== undefined ? inlineValue : argv[++index];
			if (raw === undefined || raw.startsWith('--')) throw new Error(`--${name} requires a value.`);
			values[definition.key] = optionValue(raw, definition, `--${name}`);
			provided.add(definition.key);
			continue;
		}
		if (!positionalOnly && arg.startsWith('-')) throw new Error(`Unexpected argument: ${arg}`);
		files.push(arg);
	}
	if (files.length !== positionals.length) {
		throw new Error(`Expected ${positionals.length} input file${positionals.length === 1 ? '' : 's'} (${positionals.join(', ')}); received ${files.length}.`);
	}
	return { files, values, provided };
}

export async function readInput(path) {
	try {
		return await readFile(path, 'utf8');
	} catch (error) {
		throw new Error(`Could not read input file “${path}”: ${error.message}`);
	}
}

export async function readInputBytes(path) {
	try {
		return new Uint8Array(await readFile(path));
	} catch (error) {
		throw new Error(`Could not read input file “${path}”: ${error.message}`);
	}
}

export async function readSource(source, stage) {
	const datasets = { 'ukm.coli': 'coli', 'ukm.mrsa': 'mrsa', 'ukm.vre': 'vre' };
	let path = source;
	if (Object.hasOwn(datasets, source)) {
		const filename = stage === 'correlation' ? '1.preparation.zip' : '2.correlation.zip';
		path = new URL(`../../_data/${datasets[source]}/${filename}`, import.meta.url);
	} else if (source.startsWith('ukm.')) {
		throw new Error(`Unknown UKM dataset “${source}”. Choose ukm.coli, ukm.mrsa, or ukm.vre.`);
	}
	try {
		if ((await stat(path)).isDirectory()) {
			const included = stage === 'correlation'
				? PREPARATION_TABLES
				: stage === 'threshold'
					? THRESHOLD_SOURCE_TABLES
					: CORRELATION_TABLES;
			const includedNames = new Set(included);
			const files = Object.create(null);
			for (const entry of await readdir(path, { withFileTypes: true })) {
				if (!entry.isFile() || !entry.name.endsWith('.tsv')) continue;
				const name = entry.name.slice(0, -4);
				if (includedNames.has(canonicalPreparationTableName(name))) files[name] = await readFile(join(path, entry.name), 'utf8');
			}
			return parseTableFiles(files, `${stage} source folder`, included);
		}
	} catch (error) {
		if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
	}
	return readInputBytes(path);
}

function chartExportSettings(settings) {
	if (typeof settings === 'boolean') return { png: settings, svg: false, pdf: false };
	return { png: settings?.png ?? false, svg: settings?.svg ?? false, pdf: settings?.pdf ?? false, pngTables: settings?.pngTables ?? false };
}

const PNG_TABLES = new Set(['correlation', 'xMED', 'MEDxMAD']);

function tableBaseName(name) {
	return name.replace(/\.tsv$/i, '');
}

export function tablePngName(tableName) {
	return tableName === 'correlation' ? 'correlation.table.png' : `${tableName}.png`;
}

async function addTablePngs(target, files) {
	for (const [name, content] of Object.entries(files)) {
		const tableName = tableBaseName(name);
		if (!PNG_TABLES.has(tableName)) continue;
		target[tablePngName(tableName)] = await svgToPng(renderTableSvg(content, {
			rowLimit: tableName === 'correlation' ? 31 : Infinity,
			firstColumnLabel: tableName === 'xMED' || tableName === 'MEDxMAD' ? 'Metric' : undefined,
		}), 2);
	}
}

function variantRange(svgName) {
	const match = svgName.match(/\.([\w-]+)\.svg$/i);
	return match && (/^\d+$/.test(match[1]) || match[1] === 'all') ? match[1] : null;
}

function includesRange(setting, range) {
	return Array.isArray(setting) && setting.includes(range);
}

function shouldWriteSvg(svgName, svgSetting) {
	const range = variantRange(svgName);
	return range === null ? svgSetting === true : includesRange(svgSetting, range);
}

function shouldWritePng(svgName, pngSetting) {
	const range = variantRange(svgName);
	return range === null ? pngSetting === true : includesRange(pngSetting, range);
}

function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function writeOutputFiles(outputFolder, files, charts = {}, exportSettings = false, extraFiles = {}) {
	const { png: includePng, svg: includeSvgRanges, pdf: includePdf, pngTables } = chartExportSettings(exportSettings);
	if (outputFolder.endsWith('.zip')) {
		const archiveFiles = Object.create(null);
		for (const [name, content] of Object.entries(files)) {
			if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid output table name “${name}”.`);
			archiveFiles[/\.tsv$/i.test(name) ? name : `${name}.tsv`] = content;
		}
		for (const [name, content] of Object.entries(extraFiles)) {
			const parts = name.split('/');
			if (parts.some((part) => !/^[\w.-]+$/.test(part) || part === '.' || part === '..')) throw new Error(`Invalid output archive path “${name}”.`);
			archiveFiles[name] = content;
		}
		for (const [name, svg] of Object.entries(charts)) {
			if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid output chart name “${name}”.`);
			const svgName = /\.svg$/i.test(name) ? name : `${name}.svg`;
			if (shouldWriteSvg(svgName, includeSvgRanges)) archiveFiles[svgName] = svg;
			if (shouldWritePng(svgName, includePng)) archiveFiles[svgName.replace(/\.svg$/i, '.png')] = await svgToPng(svg, 2);
			if (shouldWritePng(svgName, includePdf)) archiveFiles[svgName.replace(/\.svg$/i, '.pdf')] = await svgToPdf(svg);
		}
		if (pngTables) await addTablePngs(archiveFiles, files);
		await writeOutputArchive(outputFolder, archiveFiles);
		return;
	}
	await mkdir(outputFolder, { recursive: true });
	for (const [name] of Object.entries(files)) {
		const tableName = tableBaseName(name);
		if (PNG_TABLES.has(tableName)) {
			try { await unlink(join(outputFolder, tablePngName(tableName))); } catch (error) { if (error.code !== 'ENOENT') throw error; }
		}
	}
	for (const [name, content] of Object.entries(files)) {
		if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid output table name “${name}”.`);
		await writeFile(join(outputFolder, /\.tsv$/i.test(name) ? name : `${name}.tsv`), content, 'utf8');
	}
	for (const [name, content] of Object.entries(extraFiles)) {
		const parts = name.split('/');
		if (parts.some((part) => !/^[\w.-]+$/.test(part) || part === '.' || part === '..')) throw new Error(`Invalid output path “${name}”.`);
		const path = join(outputFolder, ...parts);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, content);
	}
	const baseChartNames = Object.keys(charts).map((name) => name.replace(/(?:\.\d+|\.all)?\.svg$/i, '').replace(/\.svg$/i, ''));
	const existingNames = await readdir(outputFolder);
	for (const existingName of existingNames) {
		if (baseChartNames.some((base) => new RegExp(`^${escapeRegExp(base)}(?:\\.[\\w-]+)?\\.(?:svg|png|pdf)$`, 'i').test(existingName))) {
			try { await unlink(join(outputFolder, existingName)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
		}
	}
	for (const [name, svg] of Object.entries(charts)) {
		if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid output chart name “${name}”.`);
		const svgName = /\.svg$/i.test(name) ? name : `${name}.svg`;
		if (shouldWriteSvg(svgName, includeSvgRanges)) await writeFile(join(outputFolder, svgName), svg, 'utf8');
		if (shouldWritePng(svgName, includePng)) await writeFile(join(outputFolder, svgName.replace(/\.svg$/i, '.png')), await svgToPng(svg, 2));
		if (shouldWritePng(svgName, includePdf)) await writeFile(join(outputFolder, svgName.replace(/\.svg$/i, '.pdf')), await svgToPdf(svg));
	}
	if (pngTables) {
		const tablePngs = Object.create(null);
		await addTablePngs(tablePngs, files);
		for (const [name, png] of Object.entries(tablePngs)) await writeFile(join(outputFolder, name), png);
	}
}

export function serializeFilteredLists({ typing, locations }) {
	const serialize = (rows) => {
		const columns = Object.keys(rows[0] ?? {});
		return [columns.join('\t'), ...rows.map((row) => columns.map((column) => row[column] ?? '').join('\t'))].join('\n');
	};
	return {
		'typing.list.tsv': serialize(typing),
		'location.list.tsv': serialize(locations),
	};
}

export async function removeOutputFiles(outputFolder, names) {
	for (const name of names) {
		if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid output file name “${name}”.`);
		try {
			await unlink(join(outputFolder, name));
		} catch (error) {
			if (error.code !== 'ENOENT') throw error;
		}
	}
}

export async function removePairResultFiles(outputFolder) {
	let entries;
	try {
		entries = await readdir(outputFolder, { withFileTypes: true });
	} catch (error) {
		if (error.code === 'ENOENT') return;
		throw error;
	}
	for (const entry of entries) {
		if (!entry.isFile() || !/^pairs(?:\.(?:filtered|full|sgap))?(?:\.\d+)?\.json$/.test(entry.name)) continue;
		await unlink(join(outputFolder, entry.name));
	}
}

export async function writeOutputArchive(outputPath, files) {
	const entries = Object.create(null);
	for (const [name, content] of Object.entries(files)) {
		const parts = name.split('/');
		if (parts.some((part) => !/^[\w.-]+$/.test(part) || part === '.' || part === '..')) {
			throw new Error(`Invalid output archive path “${name}”.`);
		}
		if (typeof content === 'string') entries[name] = strToU8(content);
		else if (content instanceof Uint8Array) entries[name] = content;
		else throw new TypeError(`Output archive entry “${name}” must be text or binary data.`);
	}
	await mkdir(dirname(outputPath), { recursive: true });
	await writeFile(outputPath, zipSync(entries, { level: 6 }));
}

export function reportError(command, error) {
	process.stderr.write(`${command}: ${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 1;
}
