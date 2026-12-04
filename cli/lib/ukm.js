import { ukmUsage } from './help.js';
import { join } from 'node:path';
import { run as runCorrelation } from './correlation.js';
import { run as runPipeline } from './pipeline.js';
import { run as runPreparation } from './preparation.js';
import { run as runThreshold } from './threshold.js';

const germNames = new Map([
	['coli', 'MDR E.coli'],
	['mrsa', 'MRSA'],
	['vre', 'VRE'],
]);

export async function run(argv) {
	const [selection, ...rest] = argv;
	const hasSelection = selection !== undefined && !selection.startsWith('-');
	const dataset = hasSelection ? selection : 'all';
	if (dataset !== 'all' && !germNames.has(dataset)) {
		throw new Error(`Unknown UKM dataset “${dataset}”. Choose all, coli, mrsa, or vre.`);
	}

	let mode;
	let zipOutput = false;
	const cliArgs = [];
	const preparationArgs = [];
	for (const arg of hasSelection ? rest : argv) {
		switch (arg) {
		case '--1':
		case '--3':
			if (mode && mode !== arg) {
				throw Object.assign(new Error('--1 and --3 cannot be used together.'), { exitCode: 2 });
			}
			mode = arg;
			break;
		case '--zip':
			zipOutput = true;
			break;
		case '--save-filtered-lists':
		case '--no-save-filtered-lists':
			preparationArgs.push(arg);
			break;
		default:
			cliArgs.push(arg);
		}
	}

	if (cliArgs.includes('--help')) {
		process.stdout.write(ukmUsage());
		return;
	}

	const previousDirectory = process.cwd();
	process.chdir(join(import.meta.dir, '..'));
	try {
		const suffix = zipOutput ? '.zip' : '';
		const datasets = dataset === 'all' ? germNames.keys() : [dataset];
		for (const name of datasets) {
			const source = join('..', '_data', '_pre', name);
			const inputs = [join(source, 'cgmlst.tsv'), join(source, 'locations.tsv')];
			const output = join('_output', name);
			const args = [`--germ-name=${germNames.get(name)}`, ...cliArgs, ...preparationArgs];
			if (mode === '--3') {
				const preparation = join(output, `1.preparation${suffix}`);
				const correlation = join(output, `2.correlation${suffix}`);
				await runPreparation([...args, ...inputs, preparation]);
				await runCorrelation([...cliArgs, preparation, correlation]);
				await runThreshold([...cliArgs, correlation, join(output, `3.threshold${suffix}`)]);
			} else {
				await runPipeline([...args, ...inputs, output + suffix]);
			}
		}
	} finally {
		process.chdir(previousDirectory);
	}
}
