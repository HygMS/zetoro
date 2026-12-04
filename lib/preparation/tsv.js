/** Parse a headered TSV into records, preserving empty cells as empty strings. */
export function parseTSV(text, label = 'Input') {
	if (typeof text !== 'string' || !text.trim()) throw new Error(`${label} TSV is empty.`);
	const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '');
	if (lines.length < 2) throw new Error(`${label} TSV must contain a header and at least one record.`);
	const headers = lines[0].split('\t').map((header) => header.trim());
	if (headers.some((header) => !header)) throw new Error(`${label} TSV contains an empty column name.`);
	const duplicateHeaders = headers.filter((header, index) => headers.indexOf(header) !== index);
	if (duplicateHeaders.length) throw new Error(`${label} TSV contains duplicate column “${duplicateHeaders[0]}”.`);
	return lines.slice(1).map((line, index) => {
		const cells = line.split('\t');
		if (cells.length > headers.length) throw new Error(`${label} TSV row ${index + 2} has more cells than the header.`);
		return Object.fromEntries(headers.map((header, cellIndex) => [header, (cells[cellIndex] ?? '').trim()]));
	});
}

/** Parse a Blob/File in chunks so the worker does not retain a second full-file copy. */
export async function parseTSVStream(file, label = 'Input', onBytesRead) {
	if (!file || typeof file.stream !== 'function') throw new TypeError(`${label} input must be a File or Blob.`);
	const reader = file.stream().getReader();
	const decoder = new TextDecoder();
	const rows = [];
	let headers = null;
	let buffer = '';
	let recordNumber = 1;
	let firstLine = true;
	const consumeLine = (rawLine) => {
		let line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
		if (firstLine) {
			line = line.replace(/^\uFEFF/, '');
			firstLine = false;
		}
		if (line.trim() === '') return;
		if (!headers) {
			headers = line.split('\t').map((header) => header.trim());
			if (headers.some((header) => !header)) throw new Error(`${label} TSV contains an empty column name.`);
			const seen = new Set();
			for (const header of headers) {
				if (seen.has(header)) throw new Error(`${label} TSV contains duplicate column “${header}”.`);
				seen.add(header);
			}
			return;
		}
		recordNumber += 1;
		const cells = line.split('\t');
		if (cells.length > headers.length) throw new Error(`${label} TSV row ${recordNumber} has more cells than the header.`);
		rows.push(Object.fromEntries(headers.map((header, column) => [header, (cells[column] ?? '').trim()])));
	};
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) {
				buffer += decoder.decode();
				if (buffer.length) consumeLine(buffer);
				break;
			}
			onBytesRead?.(value.byteLength);
			buffer += decoder.decode(value, { stream: true });
			let newline = buffer.indexOf('\n');
			while (newline !== -1) {
				consumeLine(buffer.slice(0, newline));
				buffer = buffer.slice(newline + 1);
				newline = buffer.indexOf('\n');
			}
		}
	} finally {
		reader.releaseLock();
	}
	if (!headers) throw new Error(`${label} TSV is empty.`);
	if (!rows.length) throw new Error(`${label} TSV must contain a header and at least one record.`);
	return rows;
}

