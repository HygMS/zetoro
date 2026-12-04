import { expect, test } from 'bun:test';
import { renderCorrelationChart } from '../../../lib/charts/render.js';
import { svgToPng } from '../../../lib/charts/svg-to-png.js';
import { prepareSvgForPdf, svgPdfPageSize, svgToPdf } from '../../../lib/charts/svg-to-pdf.js';

test('PDF page dimensions match the source SVG CSS pixel dimensions', async () => {
	const svg = await renderCorrelationChart({ organism: 'Synthetic', subtitle: 'Synthetic data', correlation: { columns: ['total', 'c_hop_0'], rows: [{ distance: 0, total: 3, c_hop_0: 2 }, { distance: 1, total: 2, c_hop_0: 1 }] }, width: 900, height: 600 });
	const png = await svgToPng(svg, 2);
	expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
	const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
	expect([header.getUint32(16), header.getUint32(20)]).toEqual([1800, 1200]);
	const pdf = await svgToPdf(svg);
	const pdfText = new TextDecoder('latin1').decode(pdf);

	const [width, height] = svgPdfPageSize(svg);
	expect(width).toBeCloseTo(675);
	expect(height).toBeCloseTo(450);
	expect(pdfText).toContain('/MediaBox [0 0 675 450]');
	expect(pdfText).toMatch(/\b[mlc]\s/);
	expect(pdfText.startsWith('%PDF-')).toBe(true);
	expect(pdfText.startsWith('%PDF-1.7')).toBe(true);
	expect(pdfText).toContain('pdfaid:part>2');
	expect(pdfText).toContain('pdfaid:conformance>B');
	expect(pdfText).toContain('/OutputIntents');
	expect(pdfText.match(/\/FontFile2/g)).toHaveLength(2);
	expect(pdfText).toMatch(/\/BaseFont \/[^\s/]+\+IBMPlexSans-Regular/);
	expect(pdfText).toMatch(/\/BaseFont \/[^\s/]+\+IBMPlexSansRoman-Light/);
	expect(pdfText.match(/\/ToUnicode/g)).toHaveLength(2);
});

test('PDF SVG preparation retains baseline reset while removing zero-width glyphs', () => {
	const svg = '<text>a\u200e \u200e<tspan dy="-4">\u200b</tspan>\u00a0b</text>';
	expect(prepareSvgForPdf(svg)).toBe('<text>a <tspan dy="-4" font-size="0"> </tspan>\u00a0b</text>');
});

test('PDF SVG preparation preserves repeated subtitle whitespace like the legend', () => {
	const svg = '<text class="apexcharts-subtitle-text">S = 365\u00a0\u00a0\u00a0C = -7</text>';
	expect(prepareSvgForPdf(svg)).toBe('<text class="apexcharts-subtitle-text" xml:space="preserve">S = 365\u00a0\u00a0\u00a0C = -7</text>');
	expect(prepareSvgForPdf(svg.replace('class="', 'xml:space="default" class="')))
		.toBe('<text xml:space="preserve" class="apexcharts-subtitle-text">S = 365\u00a0\u00a0\u00a0C = -7</text>');
});

test('SVG dimensions accept physical units and reject missing or invalid sizes', () => {
	expect(svgPdfPageSize('<svg width="12.5in" height="8.333333in"></svg>')[0]).toBe(900);
	expect(() => svgPdfPageSize('<svg viewBox="0 0 1200 800"></svg>')).toThrow(/absolute width dimension/);
	expect(() => svgPdfPageSize('<svg width="0" height="10"></svg>')).toThrow(/greater than zero/);
});
