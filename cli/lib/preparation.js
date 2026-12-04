import { usage } from './help.js';
import { parseTSV } from '../../lib/preparation/filters.js';
import { runPreparationWorkflow } from '../../lib/workflows/index.js';
import { createCliProgressReporter } from './progress.js';
import { parseCommandLine, readDefaultSettings, readInput, serializeFilteredLists, writeOutputFiles } from './shared.js';
import { pairsOptionDefinition, pipelineOptionsWithDefaults, pngOptionDefinition, pngTablesOptionDefinition, saveFilteredListsOptionDefinition, svgOptionDefinition, pdfOptionDefinition } from './options.js';
import { addChartRangeVariants } from './chart-ranges.js';

const command = 'zetoro preparation';
const stage = 'preparation';

const progress = createCliProgressReporter({ command });
export async function run(argv) {
	const defaults = await readDefaultSettings();
	const prepDefaults = { ...defaults.preparation, 'germ-name': 'unknown germ' };
	const allOptions = pipelineOptionsWithDefaults(defaults);
	const stageOptions = allOptions.filter((option) => option.group === stage);
	const options = [...stageOptions, saveFilteredListsOptionDefinition, pngOptionDefinition, pngTablesOptionDefinition, svgOptionDefinition, pdfOptionDefinition];
	const parsed = parseCommandLine({ argv, command, positionals: ['typing.tsv', 'locations.tsv', 'output-folder'], options: [...allOptions, saveFilteredListsOptionDefinition, pngOptionDefinition, pngTablesOptionDefinition, svgOptionDefinition, pdfOptionDefinition, pairsOptionDefinition] });
	if (parsed.help) {
		process.stdout.write(usage(command, ['typing.tsv', 'locations.tsv', 'output-folder'], options));
		return;
	}
	progress.phase('Preparation');
	progress.startStage('Read input files', 'Loading typing and location TSV files.');
	const [typingText, locationText] = await Promise.all(parsed.files.slice(0, 2).map(readInput));
	const settings = { ...prepDefaults, ...Object.fromEntries(stageOptions.map(({ key }) => [key, parsed.values[key]])) };
	settings['distance-weight-overrides'] = stageOptions.filter(({ type, key }) => type === 'decimal' && parsed.provided.has(key)).map(({ key }) => key);
	const typing = parseTSV(typingText, 'Typing');
	const locations = parseTSV(locationText, 'Location');
	progress.completeStage({ label: 'Input files loaded', message: 'Parsed the TSV inputs.', stats: { sampleProfiles: typing.length, locationRows: locations.length } });
	const outputPath = parsed.files[2];
	const workflow = await runPreparationWorkflow({
		typingRows: typing,
		locationRows: locations,
		settings,
		onProgress: progress.onProgress,
		onResultsStart: () => progress.startStage('Save prepared tables', outputPath.endsWith('.zip') ? 'Packaging one TSV per preparation table into a ZIP archive.' : 'Writing one TSV per preparation table.'),
	});
	const chartExports = { png: parsed.values.png, pngTables: parsed.values.pngTables, svg: parsed.values.svg, pdf: parsed.values.pdf };
	const charts = await addChartRangeVariants({ ...workflow.charts }, [{
		name: 'typing.histogram',
		kind: 'histogram',
		options: { histogram: workflow.result.histogram, organism: workflow.result.organism, schemaLength: workflow.result.summary.alleleColumns, pairKind: 'sample' },
	}], chartExports.png, chartExports.svg, chartExports.pdf);
	const extraFiles = parsed.values.saveFilteredLists ? serializeFilteredLists(workflow.filteredLists) : {};
	await writeOutputFiles(outputPath, workflow.files, charts, chartExports, extraFiles);
	progress.completeStage({ label: 'Preparation saved', message: `Prepared tables written to ${outputPath}.` });
	const { summary } = workflow.result;
	progress.info(`Preparation summary: ${summary.typingRows.toLocaleString()} typing rows, ${summary.locationRows.toLocaleString()} location rows, ${summary.patients.toLocaleString()} shared patients, ${summary.alleleColumns.toLocaleString()} allele columns; ${summary.typingPairs.toLocaleString()} typing pairs and ${summary.datePairs.toLocaleString()} date pairs.`);
	progress.finish();
}
