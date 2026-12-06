import { expect, test } from 'bun:test';
import { jointThresholdDisplay, thresholdCellValue } from '../../../web/3.thresholds/thresholds.js';

test('displays agreed thresholds, including zero and singular values', () => {
	expect(jointThresholdDisplay(0).value).toBe('≤ 0 alleles');
	expect(jointThresholdDisplay(1).value).toBe('≤ 1 allele');
	expect(jointThresholdDisplay(3)).toEqual({
		value: '≤ 3 alleles',
		detail: 'Both methods agree across all contact settings shown. Use this estimate to prioritize patient pairs whose samples differ by this many alleles or fewer. Establishing transmission requires additional evidence.',
	});
});

test('distinguishes method outcomes from valid allele distances', () => {
	expect(thresholdCellValue(-1)).toBe('x');
	expect(thresholdCellValue(null)).toBe('Never drops below cutoff');
	expect(thresholdCellValue(0)).toBe(0);
	expect(thresholdCellValue(7)).toBe(7);
});

test('explains when there is no agreed threshold', () => {
	expect(jointThresholdDisplay(null)).toEqual({
		value: 'No agreed threshold',
		detail: 'The methods and contact settings shown do not yield a shared threshold. Review the individual estimates below to see where they differ before using genetic distance to prioritize pairs.',
	});
});

test('displays the threshold and last contact setting for partial agreement', () => {
	expect(jointThresholdDisplay(null, { threshold: 3, maxHop: 1 })).toEqual({
		value: '≤ 3 alleles',
		detail: 'Both methods agree from direct contact through settings that allow up to 1 intermediary patient. Use this estimate to prioritize patient pairs only within that range of contact settings. Establishing transmission requires additional evidence.',
	});
	expect(jointThresholdDisplay(null, { threshold: 3, maxHop: 0 }).detail).toStartWith('Both methods agree for direct contact only.');
});
