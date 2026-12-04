import { expect, test } from 'bun:test';
import { createCliProgressReporter } from '../../cli/lib/progress.js';

function reportForTTY(isTTY) {
	let output = '';
	const reporter = createCliProgressReporter({ stream: { isTTY, write: (text) => { output += text; } } });
	reporter.phase('Correlation');
	reporter.startStage('Compare typing and contact paths');
	reporter.onProgress({ type: 'stage-progress', stage: 'correlate', percent: 17, label: 'Compare typing and contact paths' });
	reporter.onProgress({ type: 'stage-progress', stage: 'correlate', percent: 47, label: 'Compare typing and contact paths' });
	reporter.onProgress({ type: 'stage-progress', stage: 'correlate', percent: 100, label: 'Compare typing and contact paths' });
	reporter.completeStage({ type: 'stage-complete', label: 'Correlation complete', message: 'Compared patient pairs.' });
	reporter.startStage('Render correlation charts');
	return output;
}

test('CLI progress reports each crossed 5% milestone as a plain line in TTY and redirected output', () => {
	const terminalOutput = reportForTTY(true);
	const redirectedOutput = reportForTTY(false);
	expect(terminalOutput).toBe(redirectedOutput);
	expect(terminalOutput.match(/\b100% ready\b/g)).toHaveLength(1);
	expect(terminalOutput).toContain('5% ready\n10% ready\n15% ready');
	expect(terminalOutput).toContain('45% ready\n50% ready');
	expect(terminalOutput).toContain('  ✓ Correlation complete — Compared patient pairs.\n\n  Render correlation charts\n');
	expect(terminalOutput).not.toMatch(/[\r\u001b█░]/);
});

test('CLI progress completes a stage at 100% when no progress event reached it', () => {
	let output = '';
	const reporter = createCliProgressReporter({ stream: { write: (text) => { output += text; } } });
	reporter.startStage('Estimate thresholds');
	reporter.completeStage({ label: 'Threshold estimates complete' });
	expect(output).toContain('100% ready');
});
