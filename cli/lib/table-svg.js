function escapeXml(value) {
	return String(value).replace(/[&<>"']/g, (character) => ({
		'&': '&amp;',
		'<': '&lt;',
		'>': '&gt;',
		'"': '&quot;',
		"'": '&apos;',
	})[character]);
}

function truncate(value, width) {
	const text = String(value ?? '');
	const limit = Math.max(1, Math.floor((width - 20) / 8));
	return text.length > limit ? `${text.slice(0, Math.max(0, limit - 1))}…` : text;
}

export function renderTableSvg(tsv, { rowLimit = Infinity, firstColumnLabel } = {}) {
	if (typeof tsv !== 'string' || !tsv.trim()) throw new TypeError('Table SVG input must be non-empty TSV text.');
	const lines = tsv.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
	const header = lines[0].split('\t');
	if (firstColumnLabel !== undefined) header[0] = firstColumnLabel;
	const rows = lines.slice(1, 1 + rowLimit).map((line) => line.split('\t'));
	const columnWidths = header.map((heading, columnIndex) => {
		const longest = Math.max(String(heading).length, ...rows.map((row) => String(row[columnIndex] ?? '').length));
		return Math.min(260, Math.max(84, longest * 8 + 24));
	});
	const width = columnWidths.reduce((total, columnWidth) => total + columnWidth, 0);
	const rowHeight = 30;
	const height = rowHeight * (rows.length + 1);
	const xPositions = columnWidths.map((_, index) => columnWidths.slice(0, index).reduce((total, value) => total + value, 0));
	const rects = [];
	const texts = [];
	for (let rowIndex = 0; rowIndex <= rows.length; rowIndex += 1) {
		const y = rowIndex * rowHeight;
		rects.push(`<rect x="0" y="${y}" width="${width}" height="${rowHeight}" fill="${rowIndex === 0 ? '#e9eff7' : rowIndex % 2 ? '#ffffff' : '#f6f8fb'}"/>`);
		const values = rowIndex === 0 ? header : rows[rowIndex - 1];
		for (let columnIndex = 0; columnIndex < header.length; columnIndex += 1) {
			const x = xPositions[columnIndex];
			const cellWidth = columnWidths[columnIndex];
			texts.push(`<text x="${x + 10}" y="${y + 20}" font-weight="${rowIndex === 0 ? 600 : 400}">${escapeXml(truncate(values[columnIndex] ?? '', cellWidth))}</text>`);
			if (columnIndex > 0) rects.push(`<path d="M${x} ${y}V${y + rowHeight}" stroke="#d7dee8"/>`);
		}
		rects.push(`<path d="M0 ${y + rowHeight}H${width}" stroke="#d7dee8"/>`);
	}
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g font-family="IBM Plex Sans, sans-serif" font-size="13" fill="#243246">${rects.join('')}${texts.join('')}</g></svg>`;
}
