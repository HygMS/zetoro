import { usage } from './help.js';
import { createCliProgressReporter } from './progress.js';
import { parseCommandLine, readDefaultSettings, readSource, removeOutputFiles, removePairResultFiles, writeOutputFiles } from './shared.js';
import { runThresholdWorkflow } from '../../lib/workflows/index.js';
import { pairsOptionDefinition, pipelineOptionsWithDefaults, pngOptionDefinition, pngTablesOptionDefinition, svgOptionDefinition, pdfOptionDefinition } from './options.js';
import { thresholdChartOptions } from '../../lib/charts/options.js';
import { addChartRangeVariants } from './chart-ranges.js';

const command = 'zetoro threshold';
const stage = 'thresholds';

const progress = createCliProgressReporter({ command });

export async function run(argv) {
	const defaults = await readDefaultSettings();
	const thresholdDefaults = {
		's-min': defaults.thresholds['s-min'],
		'f-med': defaults.thresholds['f-med'],
		'f-mad': defaults.thresholds['f-mad'],
	};
	const allOptions = pipelineOptionsWithDefaults(defaults);
	const stageOptions = allOptions.filter((option) => option.group === stage);
	const options = [...stageOptions, pngOptionDefinition, pngTablesOptionDefinition, svgOptionDefinition, pdfOptionDefinition];
	const parsed = parseCommandLine({ argv, command, positionals: ['correlation.zip|correlation.tsv|correlation-folder', 'output-folder'], options: [...allOptions, pngOptionDefinition, pngTablesOptionDefinition, svgOptionDefinition, pdfOptionDefinition, pairsOptionDefinition] });
	if (parsed.help) {
		process.stdout.write(usage(command, ['ukm.dataset|correlation.zip|correlation.tsv|correlation-folder', 'output-folder'], options, { ukmInput: true }));
		return;
	}
	progress.phase('Thresholds');
	progress.startStage('Load threshold source', 'Reading the correlation tables.');
	const source = await readSource(parsed.files[0], 'threshold');
	const settings = { ...thresholdDefaults, ...Object.fromEntries(stageOptions.map(({ key }) => [key, parsed.values[key]])) };
	const outputPath = parsed.files[1];
	const workflow = await runThresholdWorkflow({
		source,
		settings,
		onSourceLoaded: () => {
			progress.completeStage({ label: 'Threshold source loaded', message: 'Correlation table is ready.' });
			progress.startStage('Estimate thresholds', 'Filtering sparse distances and calculating median and MAD limits.');
		},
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
			progress.startStage('Save threshold results', outputPath.endsWith('.zip') ? 'Packaging threshold tables and chart into a ZIP archive.' : 'Writing threshold tables and chart.');
		},
		onProgress: progress.onProgress,
	});
	const { result, files, charts } = workflow;
	if (!outputPath.endsWith('.zip')) {
		await removeOutputFiles(outputPath, ['correlation.tsv', 'correlation.svg', 'correlation.png', 'correlation.pdf', 'histogram.svg', 'histogram.png', 'histogram.pdf', 'histogram.tsv', 'typing.histogram.tsv', 'typing.histogram.svg', 'typing.histogram.png', 'typing.histogram.pdf', 'typing.matrix.tsv', 'location.matrix.tsv', 'correlationParameters.tsv', 'preparationParameters.tsv', 'thresholdParameters.tsv']);
		await removePairResultFiles(outputPath);
	}
	const chartExports = { png: parsed.values.png, pngTables: parsed.values.pngTables, svg: parsed.values.svg, pdf: parsed.values.pdf };
	const rangedCharts = await addChartRangeVariants({ ...charts }, [{
		name: 'thresholds',
		kind: 'correlation',
		options: thresholdChartOptions(result),
	}], chartExports.png, chartExports.svg, chartExports.pdf);
	await writeOutputFiles(outputPath, files, rangedCharts, chartExports);
	progress.completeStage({ label: 'Threshold results saved', message: `Threshold tables and chart written to ${outputPath}.` });
	progress.info(`Threshold summary: median threshold ${result.summary.xMedThreshold ?? 'no estimate'}; median-plus-MAD threshold ${result.summary.madThreshold ?? 'no estimate'}.`);
	progress.finish();
}
