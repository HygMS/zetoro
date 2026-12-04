import { Resvg, initWasm } from '../external/resvg.min.js';

const wasmUrl = new URL('../external/resvg.wasm', import.meta.url);
const fontUrl = new URL('../external/IBMPlexSans.var.ttf', import.meta.url);
let initialization;
let fontBuffer;

async function readAsset(url) {
	if (typeof Bun !== 'undefined') return new Uint8Array(await Bun.file(url).arrayBuffer());
	const response = await fetch(url);
	if (!response.ok) throw new Error(`Could not load chart export asset (${response.status}).`);
	return new Uint8Array(await response.arrayBuffer());
}

async function initialize() {
	if (!initialization) {
		initialization = (async () => {
			const [wasm, font] = await Promise.all([readAsset(wasmUrl), readAsset(fontUrl)]);
			fontBuffer = font;
			await initWasm(wasm);
		})();
	}
	return initialization;
}

export async function svgToPng(svg, scale = 2) {
	await initialize();
	const renderer = new Resvg(svg, {
		background: '#fff',
		fitTo: { mode: 'zoom', value: scale },
		font: {
			fontBuffers: [fontBuffer],
			defaultFontFamily: 'IBM Plex Sans',
			sansSerifFamily: 'IBM Plex Sans',
		},
	});
	try {
		const image = renderer.render();
		try { return image.asPng(); } finally { image.free(); }
	} finally {
		renderer.free();
	}
}
