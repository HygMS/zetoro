import PDFDocument from '../external/pdfkit.min.mjs';
import SVGtoPDF from '../external/svg-to-pdfkit.min.mjs';

const fontUrl = new URL('../external/IBMPlexSans.var.ttf', import.meta.url);
const lightFontUrl = new URL('../external/IBMPlexSans-300.ttf', import.meta.url);
let fontPromise;
const CSS_PIXELS_PER_INCH = 96;
const PDF_POINTS_PER_INCH = 72;
const CSS_LENGTH_TO_INCHES = {
	px: 1 / CSS_PIXELS_PER_INCH,
	pt: 1 / PDF_POINTS_PER_INCH,
	pc: 12 / PDF_POINTS_PER_INCH,
	in: 1,
	cm: 1 / 2.54,
	mm: 1 / 25.4,
};

function svgDimension(svg, name) {
	const value = svg.match(new RegExp(`\\b${name}=["']([0-9]+(?:\\.[0-9]+)?)(px|pt|pc|in|cm|mm)?["']`, 'i'));
	if (!value) throw new Error(`SVG must have an absolute ${name} dimension.`);
	const dimension = Number(value[1]);
	const unit = (value[2] ?? 'px').toLowerCase();
	const points = dimension * CSS_LENGTH_TO_INCHES[unit] * PDF_POINTS_PER_INCH;
	if (!Number.isFinite(points) || points <= 0) throw new Error(`SVG ${name} dimension must be greater than zero.`);
	return points;
}

export function svgPdfPageSize(svg) {
	return [svgDimension(svg, 'width'), svgDimension(svg, 'height')];
}

export function prepareSvgForPdf(svg) {
	return svg
		.replace(/<text\b(?=[^>]*\bclass="[^"]*\bapexcharts-subtitle-text\b[^"]*")[^>]*>/, (tag) =>
			/\bxml:space=/.test(tag)
				? tag.replace(/\bxml:space=(['"])[^'"]*\1/, 'xml:space="preserve"')
				: tag.replace(/>$/, ' xml:space="preserve">'))
		.replace(/<tspan dy="(-?\d+(?:\.\d+)?)">\u200B<\/tspan>/g, '<tspan dy="$1" font-size="0"> </tspan>')
		.replace(/[\u200B\u200E]/g, '');
}

async function loadFont() {
	if (!fontPromise) {
		fontPromise = (async () => {
			const load = async (url) => {
				if (typeof Bun !== 'undefined') return new Uint8Array(await Bun.file(url).arrayBuffer());
				const response = await fetch(url);
				if (!response.ok) throw new Error(`Could not load PDF export font (${response.status}).`);
				return new Uint8Array(await response.arrayBuffer());
			};
			const [regular, light] = await Promise.all([load(fontUrl), load(lightFontUrl)]);
			return { regular, light };
		})();
	}
	return fontPromise;
}

export async function svgToPdf(svg) {
	const [width, height] = svgPdfPageSize(svg);
	const fonts = await loadFont();
	const document = new PDFDocument({
		autoFirstPage: false,
		margin: 0,
		font: fonts.regular,
		subset: 'PDF/A-2b',
		pdfVersion: '1.7',
	});
	// PDFKit collapses variable-font axis instances during subsetting, so SVG weight 100 uses a checked-in weight-300 instance derived from the shared variable font.
	document.registerFont('IBM Plex Sans 300', fonts.light);
	document.registerFont('IBM Plex Sans 400', fonts.regular);
	const chunks = [];
	const output = new Promise((resolve, reject) => {
		document.on('data', (chunk) => chunks.push(chunk));
		document.on('end', () => {
			const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
			let offset = 0;
			for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
			resolve(bytes);
		});
		document.on('error', reject);
	});
	try {
		document.addPage({ size: [width, height], margin: 0 });
		SVGtoPDF(document, prepareSvgForPdf(svg), 0, 0, {
			width,
			height,
			fontCallback: (_family, _bold, _italic, _style, weight) => Number(weight) <= 200 ? 'IBM Plex Sans 300' : 'IBM Plex Sans 400',
		});
		document.end();
		return await output;
	} catch (error) {
		document.destroy(error);
		throw error;
	}
}
