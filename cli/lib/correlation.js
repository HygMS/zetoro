import { usage } from './help.js';
import { createCliProgressReporter } from './progress.js';
import { parseCommandLine, readDefaultSettings, readSource, removeOutputFiles, removePairResultFiles, writeOutputFiles } from './shared.js';
import { runCorrelationWorkflow } from '../../lib/workflows/index.js';
import { pipelineOptionsWithDefaults, pngOptionDefinition, pngTablesOptionDefinition, pdfOptionDefinition } from './options.js';
import { svgOptionDefinition } from './options.js';
import { correlationChartOptions } from '../../lib/charts/options.js';
import { addChartRangeVariants } from './chart-ranges.js';
import { pairsOptionDefinition } from './options.js';
import { join } from 'node:path';

const command = 'zetoro correlation';
const stage = 'correlation';

const progress = createCliProgressReporter({ command });

export async function run(argv) {
	const defaults = await readDefaultSettings();
	const correlationDefaults = {
		's-gap': defaults.correlation['s-gap'],
		'c-loc': defaults.correlation['c-loc'],
		'c-gap': defaults.correlation['c-gap'],
		'c-hop': defaults.correlation['c-hop'],
		't-tol': defaults.correlation['t-tol'],
	};
	const allOptions = pipelineOptionsWithDefaults(defaults);
	const stageOptions = allOptions.filter((option) => option.group === stage);
	const options = [...stageOptions, pngOptionDefinition, pngTablesOptionDefinition, svgOptionDefinition, pdfOptionDefinition, pairsOptionDefinition];
	const parsed = parseCommandLine({ argv, command, positionals: ['preparation.zip|preparation.tsv', 'output-folder'], options: [...allOptions, pngOptionDefinition, pngTablesOptionDefinition, svgOptionDefinition, pdfOptionDefinition, pairsOptionDefinition] });
	if (parsed.help) {
		process.stdout.write(usage(command, ['ukm.dataset|preparation.zip|preparation.tsv|preparation-folder', 'output-folder'], options, { ukmInput: true }));
		return;
	}
	const pairDistanceLimit = parsed.values.savePairResults;
	progress.phase('Correlation');
	progress.startStage('Load correlation source', 'Reading the preparation tables.');
	const source = await readSource(parsed.files[0], 'correlation');
	const settings = { ...correlationDefaults, ...Object.fromEntries(stageOptions.map(({ key }) => [key, parsed.values[key]])) };
	const outputPath = parsed.files[1];
	const workflow = await runCorrelationWorkflow({
		source,
		settings,
		includePairsJSON: true,
		pairDistanceLimit,
		onSourceLoaded: (input) => {
			const sampleProfiles = Object.keys(input.typingMatrix.rows).length;
			progress.completeStage({ label: 'Correlation source loaded', message: 'Preparation tables are ready.', stats: { sampleProfiles, possibleSamplePairs: sampleProfiles * (sampleProfiles - 1) / 2 } });
		},
		onProgress: progress.onProgress,
		onResultsStart: () => progress.startStage('Render correlation charts', 'Building histogram and contact-path charts.'),
	});
	const { result, files, charts } = workflow;
	progress.completeStage({ label: 'Correlation charts ready' });
	progress.startStage('Save correlation results', 'Packaging result tables and charts.');
	if (!outputPath.endsWith('.zip')) await removeOutputFiles(outputPath, ['correlationParameters.tsv', 'preparationParameters.tsv', 'histogram.tsv', 'histogram.svg', 'histogram.png', 'histogram.pdf']);
	const chartExports = { png: parsed.values.png, pngTables: parsed.values.pngTables, svg: parsed.values.svg, pdf: parsed.values.pdf };
	const chartOptions = correlationChartOptions(result);
	const rangedCharts = await addChartRangeVariants({ ...charts }, [
		{ name: 'typing.histogram', kind: 'histogram', options: chartOptions.histogram },
		{ name: 'correlation', kind: 'correlation', options: chartOptions.correlation },
	], chartExports.png, chartExports.svg, chartExports.pdf);
	if (!outputPath.endsWith('.zip')) await removePairResultFiles(join(outputPath, 'correlation'));
	const pairFiles = {
		'correlation/pairs.full.json': result.pairsJSON,
		'correlation/pairs.sgap.json': result.filteredPairsJSON,
	};
	if (Number.isSafeInteger(pairDistanceLimit)) {
		pairFiles[`correlation/pairs.full.${pairDistanceLimit}.json`] = result.limitedPairsJSON;
		pairFiles[`correlation/pairs.sgap.${pairDistanceLimit}.json`] = result.limitedFilteredPairsJSON;
	}
	await writeOutputFiles(outputPath, files, rangedCharts, chartExports, pairFiles);
	progress.completeStage({ label: 'Correlation saved', message: `Correlation tables and charts written to ${outputPath}.`, stats: { patientPairsCompared: result.summary.pairs, qualifyingContactPairs: result.summary.contactPairs } });
	progress.info(`Correlation summary: ${result.summary.pairs.toLocaleString()} patient pairs compared; ${result.summary.contactPairs.toLocaleString()} qualifying contact pairs across ${result.summary.levels.join(', ') || 'no selected locations'}.`);
	progress.finish();
}
