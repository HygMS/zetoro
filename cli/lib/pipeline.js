import { usage } from './help.js';
import { join } from 'node:path';
import { parseTSV } from '../../lib/preparation/filters.js';
import { runCorrelationWorkflow, runPreparationWorkflow, runThresholdWorkflow } from '../../lib/workflows/index.js';
import { createCliProgressReporter } from './progress.js';
import { parseCommandLine, readDefaultSettings, readInput, removeOutputFiles, removePairResultFiles, serializeFilteredLists, tablePngName, writeOutputArchive, writeOutputFiles } from './shared.js';
import { pairsOptionDefinition, pipelineOptionDefinitions, pipelineOptionsWithDefaults, pngOptionDefinition, pngTablesOptionDefinition, pdfOptionDefinition, saveFilteredListsOptionDefinition } from './options.js';
import { svgOptionDefinition } from './options.js';
import { svgToPng } from '../../lib/charts/svg-to-png.js';
import { svgToPdf } from '../../lib/charts/svg-to-pdf.js';
import { preparationHistogramChartOptions, correlationChartOptions, thresholdChartOptions } from '../../lib/charts/options.js';
import { addChartRangeVariants } from './chart-ranges.js';
import { renderTableSvg } from './table-svg.js';

const command = 'zetoro';
const positionals = ['typing.tsv', 'locations.tsv', 'output-folder'];
const progress = createCliProgressReporter({ command });

async function collectStageFiles(target, stage, files, charts = {}, exportSettings = {}) {
	for (const [name, content] of Object.entries(files)) target[`${stage}/${/\.tsv$/i.test(name) ? name : `${name}.tsv`}`] = content;
	if (exportSettings.pngTables) {
		for (const [name, content] of Object.entries(files)) {
			const tableName = name.replace(/\.tsv$/i, '');
			if (!['correlation', 'xMED', 'MEDxMAD'].includes(tableName)) continue;
			target[`${stage}/${tablePngName(tableName)}`] = await svgToPng(renderTableSvg(content, {
				rowLimit: tableName === 'correlation' ? 31 : Infinity,
				firstColumnLabel: tableName === 'xMED' || tableName === 'MEDxMAD' ? 'Metric' : undefined,
			}), 2);
		}
	}
	for (const [name, content] of Object.entries(charts)) {
		const svgName = /\.svg$/i.test(name) ? name : `${name}.svg`;
		const range = svgName.match(/\.([\w-]+)\.svg$/i)?.[1];
		const isRange = range && (/^\d+$/.test(range) || range === 'all');
		if ((!isRange && exportSettings.svg === true) || (isRange && Array.isArray(exportSettings.svg) && exportSettings.svg.includes(range))) target[`${stage}/${svgName}`] = content;
		const includePng = isRange
			? Array.isArray(exportSettings.png) && exportSettings.png.includes(range)
			: exportSettings.png === true;
		if (includePng) target[`${stage}/${svgName.replace(/\.svg$/i, '.png')}`] = await svgToPng(content, 2);
		const includePdf = isRange
			? Array.isArray(exportSettings.pdf) && exportSettings.pdf.includes(range)
			: exportSettings.pdf === true;
		if (includePdf) target[`${stage}/${svgName.replace(/\.svg$/i, '.pdf')}`] = await svgToPdf(content);
	}
}
const optionDefinitions = pipelineOptionDefinitions;

function makeOptions(defaults) {
	const options = pipelineOptionsWithDefaults(defaults);
	for (const option of options) {
		const value = option.default;
		if (option.type === 'string' && (typeof value !== 'string' || !value.trim())) {
			throw new Error(`Configuration value “${option.key}” must be a non-empty string.`);
		}
		if (option.type === 'boolean' && typeof value !== 'boolean') {
			throw new Error(`Configuration value “${option.key}” must be a boolean.`);
		}
		if (option.type === 'number' && (!Number.isSafeInteger(value) || value < option.min || value > option.max || (option.choices && !option.choices.includes(value)))) {
			throw new Error(`Configuration value “${option.key}” must be an integer between ${option.min} and ${option.max}${option.choices ? ` and one of ${option.choices.join(', ')}` : ''}.`);
		}
		if (option.type === 'decimal' && (!Number.isFinite(value) || value < option.min)) {
			throw new Error(`Configuration value “${option.key}” must be a finite number at least ${option.min}.`);
		}
		if (option.type === 'list' && (!Array.isArray(value) || value.some((item) => !option.choices.includes(item)))) {
			throw new Error(`Configuration value “${option.key}” must be an array containing only: ${option.choices.join(', ')}.`);
		}
	}
	const preparation = defaults.preparation;
	const validDate = (value) => {
		if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
		const date = new Date(`${value}T00:00:00Z`);
		return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
	};
	if (!validDate(preparation.from) || !validDate(preparation.till) || preparation.from > preparation.till) {
		throw new Error('Configuration preparation dates must be valid ISO dates in chronological order.');
	}
	return options;
}

export async function run(argv) {
	const configurationOption = { name: 'configuration', group: 'configuration', key: 'configuration', type: 'string', description: 'JSON configuration file to merge over the bundled defaults.' };
	const configurationPath = findConfigurationPath(argv);
	const defaults = await readDefaultSettings(configurationPath);
	const options = makeOptions(defaults);
	const commandOptions = [...options, saveFilteredListsOptionDefinition, { ...configurationOption, default: configurationPath }, pngOptionDefinition, pngTablesOptionDefinition, svgOptionDefinition, pdfOptionDefinition, pairsOptionDefinition];
	const parsed = parseCommandLine({ argv, command, positionals, options: commandOptions });
	if (parsed.help) {
		process.stdout.write(usage(command, positionals, commandOptions));
		return;
	}
	const pairDistanceLimit = parsed.values.savePairResults;
	progress.phase('Preparation', 1, 3);
	progress.startStage('Read input files', 'Loading typing and location TSV files.');

	const [typingText, locationText] = await Promise.all(parsed.files.slice(0, 2).map(readInput));
	const typing = parseTSV(typingText, 'Typing');
	const locations = parseTSV(locationText, 'Location');
	progress.completeStage({ label: 'Input files loaded', message: 'Parsed the TSV inputs.', stats: { sampleProfiles: typing.length, locationRows: locations.length } });
	const settings = Object.fromEntries(optionDefinitions.map(({ key }) => [key, parsed.values[key]]));
	const preparationSettings = Object.fromEntries(optionDefinitions.filter(({ group }) => group === 'preparation').map(({ key }) => [key, settings[key]]));
	preparationSettings['distance-weight-overrides'] = optionDefinitions.filter(({ group, type, key }) => group === 'preparation' && type === 'decimal' && parsed.provided.has(key)).map(({ key }) => key);
	const correlationSettings = Object.fromEntries(optionDefinitions.filter(({ group }) => group === 'correlation').map(({ key }) => [key, settings[key]]));
	const thresholdSettings = Object.fromEntries(optionDefinitions.filter(({ group }) => group === 'thresholds').map(({ key }) => [key, settings[key]]));
	const outputFolder = parsed.files[2];
	const zipOutput = outputFolder.endsWith('.zip');
	const archiveFiles = Object.create(null);
	const chartExports = { png: parsed.values.png, pngTables: parsed.values.pngTables, svg: parsed.values.svg, pdf: parsed.values.pdf };

	const preparation = await runPreparationWorkflow({
		typingRows: typing,
		locationRows: locations,
		settings: preparationSettings,
		onProgress: progress.onProgress,
		onResultsStart: () => progress.startStage(zipOutput ? 'Package preparation tables' : 'Save prepared tables', 'Writing one TSV per preparation table.'),
	});
	const preparationSummary = preparation.result.summary;
	const preparationCharts = await addChartRangeVariants({ ...preparation.charts }, [{
		name: 'typing.histogram',
		kind: 'histogram',
		options: preparationHistogramChartOptions({ histogram: preparation.result.histogram, organism: preparation.result.organism, schemaLength: preparationSummary.alleleColumns }),
	}], chartExports.png, chartExports.svg, chartExports.pdf);
	progress.info(`Preparation summary: ${preparationSummary.typingRows.toLocaleString()} typing rows, ${preparationSummary.locationRows.toLocaleString()} location rows, ${preparationSummary.patients.toLocaleString()} shared patients, ${preparationSummary.alleleColumns.toLocaleString()} allele columns.`);
	const filteredListFiles = parsed.values.saveFilteredLists ? serializeFilteredLists(preparation.filteredLists) : {};
	if (zipOutput) {
		await collectStageFiles(archiveFiles, '1.preparation', preparation.files, preparationCharts, chartExports);
		for (const [name, content] of Object.entries(filteredListFiles)) archiveFiles[`1.preparation/${name}`] = content;
	} else await writeOutputFiles(join(outputFolder, '1.preparation'), preparation.files, preparationCharts, chartExports, filteredListFiles);
	progress.completeStage({ label: 'Preparation output ready', message: zipOutput ? 'Prepared tables staged in the ZIP archive.' : 'Prepared tables written to 1.preparation.' });

	progress.phase('Correlation', 2, 3);
	progress.startStage('Prepare correlation input', 'Parsing and checking the preparation tables.');
	const correlation = await runCorrelationWorkflow({
		source: preparation.storedFiles,
		settings: correlationSettings,
		includePairsJSON: true,
		pairDistanceLimit,
		onSourceLoaded: (input) => {
			const sampleProfiles = Object.keys(input.typingMatrix.rows).length;
			progress.completeStage({ label: 'Correlation input ready', message: 'Preparation tables are ready.', stats: { sampleProfiles, possibleSamplePairs: sampleProfiles * (sampleProfiles - 1) / 2 } });
		},
		onProgress: progress.onProgress,
		onResultsStart: () => progress.startStage('Render correlation charts', 'Building histogram and contact-path charts.'),
	});
	const correlationOptions = correlationChartOptions(correlation.result);
	const correlationCharts = await addChartRangeVariants({ ...correlation.charts }, [
		{ name: 'typing.histogram', kind: 'histogram', options: correlationOptions.histogram },
		{ name: 'correlation', kind: 'correlation', options: correlationOptions.correlation },
	], chartExports.png, chartExports.svg, chartExports.pdf);
	progress.info(`Correlation summary: ${correlation.result.summary.pairs.toLocaleString()} patient pairs compared; ${correlation.result.summary.contactPairs.toLocaleString()} qualifying contact pairs across ${correlation.result.summary.levels.join(', ') || 'no selected locations'}.`);
	progress.completeStage({ label: 'Correlation charts ready' });
	progress.startStage(zipOutput ? 'Package correlation results' : 'Save correlation results', 'Writing result tables and charts.');
	const correlationPairFiles = {
		'pairs.full.json': correlation.result.pairsJSON,
		'pairs.sgap.json': correlation.result.filteredPairsJSON,
	};
	if (Number.isSafeInteger(pairDistanceLimit)) {
		correlationPairFiles[`pairs.full.${pairDistanceLimit}.json`] = correlation.result.limitedPairsJSON;
		correlationPairFiles[`pairs.sgap.${pairDistanceLimit}.json`] = correlation.result.limitedFilteredPairsJSON;
	}
	if (zipOutput) await collectStageFiles(archiveFiles, '2.correlation', correlation.files, correlationCharts, chartExports);
	else {
		const correlationFolder = join(outputFolder, '2.correlation');
		await removeOutputFiles(correlationFolder, ['correlationParameters.tsv', 'preparationParameters.tsv', 'histogram.tsv', 'histogram.svg', 'histogram.png', 'histogram.pdf']);
		await removePairResultFiles(correlationFolder);
		await writeOutputFiles(correlationFolder, correlation.files, correlationCharts, chartExports, correlationPairFiles);
	}
	if (zipOutput) {
		for (const [name, content] of Object.entries(correlationPairFiles)) archiveFiles[`2.correlation/${name}`] = content;
	}
	progress.completeStage({ label: 'Correlation output ready', message: zipOutput ? 'Correlation tables and charts staged in the ZIP archive.' : 'Correlation tables and charts written to 2.correlation.', stats: { patientPairsCompared: correlation.result.summary.pairs, qualifyingContactPairs: correlation.result.summary.contactPairs } });

	progress.phase('Thresholds', 3, 3);
	const thresholds = await runThresholdWorkflow({
		source: correlation.storedFiles,
		settings: thresholdSettings,
		onSourceLoaded: () => progress.startStage('Estimate thresholds', 'Filtering sparse distances and calculating median and MAD limits.'),
		onCalculationComplete: (result) => {
			progress.completeStage({
				label: 'Threshold estimates complete',
				message: `Calculated estimates using ${result.summary.eligibleDistances.toLocaleString()} eligible distance bins.`,
				stats: { eligibleDistances: result.summary.eligibleDistances, minimumPairs: result.summary.minimumPairs, xMedThreshold: result.summary.xMedThreshold, madThreshold: result.summary.madThreshold },
			});
			progress.startStage('Render threshold chart', 'Building the threshold chart.');
		},
		onChartsReady: () => {
			progress.completeStage({ label: 'Threshold chart ready' });
			progress.startStage(zipOutput ? 'Package threshold results' : 'Save threshold results', 'Writing threshold tables and chart.');
		},
		onProgress: progress.onProgress,
	});
	const thresholdCharts = await addChartRangeVariants({ ...thresholds.charts }, [{
		name: 'thresholds',
		kind: 'correlation',
		options: thresholdChartOptions(thresholds.result),
	}], chartExports.png, chartExports.svg, chartExports.pdf);
	if (zipOutput) {
		await collectStageFiles(archiveFiles, '3.thresholds', thresholds.files, thresholdCharts, chartExports);
	}
	else {
		const thresholdsFolder = join(outputFolder, '3.thresholds');
		await removeOutputFiles(thresholdsFolder, [
			'correlation.tsv', 'correlation.svg', 'correlation.png', 'correlation.pdf', 'histogram.svg', 'histogram.png', 'histogram.pdf', 'histogram.tsv', 'typing.histogram.tsv', 'typing.histogram.svg', 'typing.histogram.png', 'typing.histogram.pdf', 'typing.matrix.tsv', 'location.matrix.tsv', 'correlationParameters.tsv',
			'preparationParameters.tsv', 'thresholdParameters.tsv',
		]);
		await removePairResultFiles(thresholdsFolder);
		await writeOutputFiles(thresholdsFolder, thresholds.files, thresholdCharts, chartExports);
	}
	progress.completeStage({ label: 'Threshold output ready', message: zipOutput ? 'Threshold tables and chart staged in the ZIP archive.' : 'Threshold tables and chart written to 3.thresholds.' });
	progress.info(`Threshold summary: median threshold ${thresholds.result.summary.xMedThreshold ?? 'no estimate'}; median-plus-MAD threshold ${thresholds.result.summary.madThreshold ?? 'no estimate'}.`);
	if (zipOutput) {
		progress.startStage('Write ZIP archive', 'Compressing all three step folders.');
		await writeOutputArchive(outputFolder, archiveFiles);
		const bytes = Object.values(archiveFiles).reduce((total, content) => total + new TextEncoder().encode(content).byteLength, 0);
		progress.completeStage({ label: 'ZIP archive saved', message: `Wrote ${Object.keys(archiveFiles).length.toLocaleString()} files to ${outputFolder}.`, stats: { bytes } });
	}
	progress.finish();
}

function findConfigurationPath(argv) {
	let configurationPath;
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (arg === '--') break;
		if (arg === '--configuration') {
			const value = argv[index + 1];
			if (value === undefined || value.startsWith('--')) throw new Error('--configuration requires a path.');
			configurationPath = value;
			index += 1;
			continue;
		}
		if (arg.startsWith('--configuration=')) {
			configurationPath = arg.slice('--configuration='.length);
			if (!configurationPath.trim()) throw new Error('--configuration requires a path.');
		}
	}
	return configurationPath;
}
