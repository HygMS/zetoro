import { expect, test } from 'bun:test';
import { parseCommandLine } from '../../cli/lib/shared.js';

const option = { name: 'distance-count', key: 'distance-count', type: 'unique-list', choices: ['VM', 'VF', 'MM', 'MF', 'FF'], default: [] };

test('count option accepts selected error combinations and rejects invalid or duplicate values', () => {
	const parsed = parseCommandLine({ command: 'count.test.js', positionals: ['input'], options: [option], argv: ['input.tsv', '--distance-count=VM,VF,MF'] });
	expect(parsed.values['distance-count']).toEqual(['VM', 'VF', 'MF']);
	expect(() => parseCommandLine({ command: 'count.test.js', positionals: ['input'], options: [option], argv: ['input.tsv', '--distance-count=VM,VM'] })).toThrow(/duplicate/);
	expect(() => parseCommandLine({ command: 'count.test.js', positionals: ['input'], options: [option], argv: ['input.tsv', '--distance-count=MV'] })).toThrow(/Choose from/);
	expect(() => parseCommandLine({ command: 'count.test.js', positionals: ['input'], options: [option], argv: ['input.tsv', '--distance-count=VM,,MF'] })).toThrow(/empty entries/);
});

test('decimal weight options accept nonnegative fractions and track explicit zero', () => {
	const weight = { name: 'call-miss', key: 'call-miss', type: 'decimal', min: 0, default: 0 };
	const parsed = parseCommandLine({ command: 'count.test.js', positionals: ['input'], options: [weight], argv: ['input.tsv', '--call-miss=0.5'] });
	expect(parsed.values['call-miss']).toBe(0.5);
	expect(parsed.provided.has('call-miss')).toBe(true);
	const zero = parseCommandLine({ command: 'count.test.js', positionals: ['input'], options: [weight], argv: ['input.tsv', '--call-miss=0'] });
	expect(zero.provided.has('call-miss')).toBe(true);
	expect(() => parseCommandLine({ command: 'count.test.js', positionals: ['input'], options: [weight], argv: ['input.tsv', '--call-miss=-0.1'] })).toThrow(/at least 0/);
	expect(() => parseCommandLine({ command: 'count.test.js', positionals: ['input'], options: [weight], argv: ['input.tsv', '--call-miss=NaN'] })).toThrow(/finite number/);
});
