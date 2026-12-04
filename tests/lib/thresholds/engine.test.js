import { expect, test } from 'bun:test';
import { calculateThresholds, partialThresholdAgreement } from '../../../lib/thresholds/engine.js';
import { thresholdChartOptions } from '../../../lib/charts/options.js';

const input = [
	'preparationParameters\tvalue\nMDRO\tFixture\nT_len\t3',
	'correlationParameters\tvalue\ns-gap\t365\nc-gap\t-7',
	'correlation\ttotal\tc_hop_0\tc_hop_1\n0\t100\t80\t10\n1\t100\t60\t20\n2\t10\t2\t2\n3\t2\t0\t0',
].join('\n\n');

test('threshold calculation filters sparse counts, computes both estimates, and emits metric-row TSV tables', () => {
	const result = calculateThresholds(input, { 's-min': 7, 'f-med': 1, 'f-mad': 1 });
	expect(result.summary.eligibleDistances).toBe(3);
	expect(result.thresholds.xMED[0].key).toBe('c_hop_0');
	expect(result.thresholds.MEDxMAD[0].key).toBe('c_hop_0');
	expect(result.thresholdsTSV).toMatch(/thresholdParameters\tvalue\ns-min\t7/);
	expect(result.thresholdsTSV).toContain('\n\nxMED\tc_hop_0\tc_hop_1\nmedian\t60%\t80%\ncutOff\t60%\t80%\nthreshold\t1\t1');
	expect(result.thresholdsTSV).toContain('\n\nMEDxMAD\tc_hop_0\tc_hop_1\nmedian\t60%\t80%\nmedianAbsoluteDeviation\t20%\t10%\ncutOff\t80%\t90%\nthreshold\t0\t0');
	expect(result.chart.series[0].data.every(Number.isFinite)).toBe(true);
	expect(result.summary.jointThreshold).toBeNull();
	expect(thresholdChartOptions(result).thresholdMarker).toBeNull();
});

test('threshold agreement uses only the calculated c-hops, including a single available hop', () => {
	const singleHop = [
		'preparationParameters\tvalue\nMDRO\tFixture\nT_len\t2',
		'correlation\ttotal\tc_hop_0\n0\t100\t50\n1\t100\t30\n2\t100\t20',
	].join('\n\n');
	const result = calculateThresholds(singleHop, { 's-min': 0, 'f-med': 1, 'f-mad': 0 });
	expect(result.summary.baselineConsensusThreshold).toBe(1);
	expect(result.summary.hampelConsensusThreshold).toBe(1);
	expect(result.summary.jointThreshold).toBe(1);
	expect(thresholdChartOptions(result).thresholdMarker).toBe(1);
});

test('threshold agreement rejects disagreement among available c-hops', () => {
	const disagreeingHops = input.replace('c_hop_0\tc_hop_1', 'c_hop_0\tc_hop_1\tc_hop_2')
		.replace('100\t80\t10', '100\t80\t10\t10')
		.replace('100\t60\t20', '100\t60\t20\t20')
		.replace('10\t2\t2', '10\t2\t2\t96')
		.replace('2\t0\t0', '2\t0\t0\t100');
	const result = calculateThresholds(disagreeingHops, { 's-min': 7, 'f-med': 1, 'f-mad': 1 });
	expect(result.summary.baselineConsensusThreshold).toBeNull();
	expect(result.summary.hampelConsensusThreshold).toBeNull();
	expect(result.summary.jointThreshold).toBeNull();
	expect(thresholdChartOptions(result).thresholdMarker).toBeNull();
});

test('threshold calculation reports sparse and malformed input clearly', () => {
	expect(() => calculateThresholds(input, { 's-min': 101, 'f-med': 3, 'f-mad': 7 })).toThrow(/No allele distances meet/);
	expect(() => calculateThresholds('correlation\ttotal\n0\t2', { 's-min': 0 })).toThrow(/no c_hop columns/);
});

test('partial agreement follows the initial common threshold only', () => {
	const rows = (values) => values.map((threshold, index) => ({ key: `c_hop_${index}`, threshold }));
	expect(partialThresholdAgreement(rows([3, 4, 5]), rows([3, 3, 7]))).toEqual({ threshold: 3, maxHop: 0 });
	expect(partialThresholdAgreement(rows([3, 3, 5]), rows([3, 3, 7]))).toEqual({ threshold: 3, maxHop: 1 });
	expect(partialThresholdAgreement(rows([3, 4, 4]), rows([3, 4, 4]))).toEqual({ threshold: 3, maxHop: 0 });
	expect(partialThresholdAgreement(rows([3, 3]), rows([4, 3]))).toBeNull();
	expect(partialThresholdAgreement(rows([0, -1]), rows([0, -1]))).toEqual({ threshold: 0, maxHop: 0 });
	expect(partialThresholdAgreement(rows([null]), rows([null]))).toBeNull();
	expect(partialThresholdAgreement([{ key: 'c_hop_1', threshold: 3 }], [{ key: 'c_hop_1', threshold: 3 }])).toBeNull();
});
