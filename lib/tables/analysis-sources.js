import { parseTableBundleInput, parseTableFiles, requireTables, PREPARATION_TABLES, THRESHOLD_SOURCE_TABLES } from './tables.js';

export function publishedPreparationArchiveUrl(dataset, baseUrl) {
	if (!['coli', 'mrsa', 'vre'].includes(dataset)) throw new Error('Choose a valid correlation data source.');
	return new URL(`../../_data/${dataset}/1.preparation.zip`, baseUrl);
}

export function publishedCorrelationArchiveUrl(dataset, baseUrl) {
	if (!['coli', 'mrsa', 'vre'].includes(dataset)) throw new Error('Choose a valid threshold data source.');
	return new URL(`../../_data/${dataset}/2.correlation.zip`, baseUrl);
}

function isTableMap(value) {
	return value !== null && typeof value === 'object' && !(value instanceof Uint8Array)
		&& !(value instanceof ArrayBuffer) && typeof value.arrayBuffer !== 'function';
}

async function readTables(input, label, includedNames) {
	if (!isTableMap(input)) return parseTableBundleInput(input, label, includedNames);
	const values = Object.values(input);
	if (values.length && values.every((value) => typeof value === 'string')) return parseTableFiles(input, label, includedNames);
	return input;
}

function validateParameterKeys(tables, label) {
	for (const name of ['parameters', 'correlationParameters', 'preparationParameters']) {
		for (const key of Object.keys(tables[name]?.rows ?? {})) {
			if (/^(?:dateRequired|rowFilter|columnFilter|distanceCount|callMiss|callFail|missFail|missMiss|failFail|clinicRequired|wardRequired|roomRequired|germName|[sc]_(?:gap|loc|hop)|t_tol|[sSfF]_(?:min|med|mad))$/.test(key)) {
				throw new Error(`${label} contains an outdated parameter name “${key}”. Regenerate this result using the current version.`);
			}
		}
	}
}

export async function parsePreparationSource(input, label = 'Correlation source') {
	const tables = await readTables(input, label, [...PREPARATION_TABLES, 'correlation', 'parameters']);
	validateParameterKeys(tables, label);
	const missing = PREPARATION_TABLES.filter((name) => !Object.hasOwn(tables, name));
	if (missing.length) {
		if (Object.hasOwn(tables, 'correlation')) {
			throw new Error(`${label} is a correlation result. Load it in Thresholds. Correlation requires a preparation ZIP containing: ${PREPARATION_TABLES.join(', ')}.`);
		}
		throw new Error(`${label} is missing required TSV tables: ${missing.join(', ')}.`);
	}
	return requireTables(tables, PREPARATION_TABLES, label);
}

export async function parseThresholdSource(input, label = 'Threshold source') {
	const tables = await readTables(input, label, [...THRESHOLD_SOURCE_TABLES, ...PREPARATION_TABLES]);
	validateParameterKeys(tables, label);
	if (!Object.hasOwn(tables, 'correlation') && PREPARATION_TABLES.some((name) => Object.hasOwn(tables, name))) {
		throw new Error(`${label} is a preparation bundle. Load it in Correlation. Thresholds requires a correlation ZIP containing correlation.tsv.`);
	}
	const selected = requireTables(tables, ['correlation'], label);
	return Object.fromEntries(THRESHOLD_SOURCE_TABLES
		.filter((name) => Object.hasOwn(tables, name))
		.map((name) => [name, name === 'correlation' ? selected.correlation : tables[name]]));
}
