import { run as runCorrelation } from './lib/correlation.js';
import { run as runPipeline } from './lib/pipeline.js';
import { run as runPreparation } from './lib/preparation.js';
import { reportError } from './lib/shared.js';
import { run as runThreshold } from './lib/threshold.js';
import { run as runUkm } from './lib/ukm.js';

const subcommands = new Map([
	['preparation', runPreparation],
	['correlation', runCorrelation],
	['threshold', runThreshold],
	['ukm', runUkm],
]);

const args = process.argv.slice(2);
const subcommand = subcommands.get(args[0]);
const command = subcommand ? `zetoro ${args[0]}` : 'zetoro';

try {
	if (subcommand) {
		await subcommand(args.slice(1));
	} else {
		await runPipeline(args);
	}
} catch (error) {
	reportError(command, error);
	if (error.exitCode === 2) process.exitCode = 2;
}
