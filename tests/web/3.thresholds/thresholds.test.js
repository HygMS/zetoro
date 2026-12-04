import { expect, test } from 'bun:test';
import { jointThresholdDisplay, thresholdCellValue } from '../../../web/3.thresholds/thresholds.js';

test('displays agreed thresholds, including zero and singular values', () => {
	expect(jointThresholdDisplay(0).value).toBe('Threshold ≤ 0 alleles');
	expect(jointThresholdDisplay(1).value).toBe('Threshold ≤ 1 allele');
	expect(jointThresholdDisplay(3).value).toBe('Threshold ≤ 3 alleles');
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
		detail: 'These data and settings do not support a single genetic distance threshold across both methods and all contact settings shown.',
	});
});

test('displays the threshold and last contact setting for partial agreement', () => {
	expect(jointThresholdDisplay(null, { threshold: 3, maxHop: 1 })).toEqual({
		value: 'Threshold ≤ 3 alleles',
		detail: 'Agreement across both methods up to c-hop 1',
	});
});
