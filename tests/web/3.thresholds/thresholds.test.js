import { expect, test } from 'bun:test';
import { jointThresholdDisplay } from '../../../web/3.thresholds/thresholds.js';

test('displays agreed thresholds, including zero and singular values', () => {
	expect(jointThresholdDisplay(0).value).toBe('Threshold ≤ 0 alleles');
	expect(jointThresholdDisplay(1).value).toBe('Threshold ≤ 1 allele');
	expect(jointThresholdDisplay(3).value).toBe('Threshold ≤ 3 alleles');
});

test('directs readers to the method tables when there is no agreed threshold', () => {
	expect(jointThresholdDisplay(null)).toEqual({
		value: 'No agreed threshold',
		detail: 'Compare the method tables below for details.',
	});
});

test('displays the threshold and last contact setting for partial agreement', () => {
	expect(jointThresholdDisplay(null, { threshold: 3, maxHop: 1 })).toEqual({
		value: 'Threshold ≤ 3 alleles',
		detail: 'Agreement across both methods up to c-hop 1',
	});
});
