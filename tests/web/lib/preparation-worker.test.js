import { expect, test } from 'bun:test';
import { unzipSync } from '../../../lib/external/fflate.min.js';
import { parseTableArchive, PREPARATION_TABLES, CORRELATION_TABLES } from '../../../lib/tables/tables.js';

function fakeIndexedDB(legacyValues = null) {
	const databases = new Map();
	if (legacyValues) databases.set('IDBKV', { version: 1, stores: new Map([['default', new Map(Object.entries(legacyValues))]]) });
	const databaseHandle = (name, state) => ({
		objectStoreNames: { contains: (storeName) => state.stores.has(storeName) },
		createObjectStore(storeName) { state.stores.set(storeName, new Map()); },
		close() {},
		transaction(storeName) {
			const tx = { pending: 0, completeQueued: false, completed: false };
			const finish = () => {
				if (tx.pending || tx.completeQueued || tx.completed) return;
				tx.completeQueued = true;
				queueMicrotask(() => {
					tx.completeQueued = false;
					if (!tx.pending && !tx.completed) { tx.completed = true; tx.oncomplete?.(); }
				});
			};
			const run = (request, action) => {
				tx.pending += 1;
				queueMicrotask(() => {
					try {
						if (request) request.result = action();
						else action();
						request?.onsuccess?.();
					} catch (error) {
						tx.error = error;
						tx.onerror?.();
					} finally {
						tx.pending -= 1;
						finish();
					}
				});
			};
			return {
				get error() { return tx.error; },
				set oncomplete(callback) { tx.oncomplete = callback; finish(); },
				set onerror(callback) { tx.onerror = callback; },
				set onabort(callback) { tx.onabort = callback; },
				objectStore(name) {
					const store = state.stores.get(name);
					if (!store) throw new Error(`Missing fake object store: ${name}`);
					return {
						put(value, key) { run(null, () => store.set(key, value)); },
						get(key) { const request = {}; run(request, () => store.get(key)); return request; },
						getAllKeys() { const request = {}; run(request, () => [...store.keys()]); return request; },
						getAll() { const request = {}; run(request, () => [...store.values()]); return request; },
						clear() { run(null, () => store.clear()); },
					};
				},
			};
		},
	});
	return {
		open(name, version = 1) {
			const request = {};
			queueMicrotask(() => {
				let state = databases.get(name);
				const oldVersion = state?.version ?? 0;
				if (!state) { state = { version, stores: new Map() }; databases.set(name, state); }
				request.result = databaseHandle(name, state);
				if (oldVersion < version) {
					state.version = version;
					request.onupgradeneeded?.({ oldVersion });
				}
				queueMicrotask(() => request.onsuccess?.());
			});
			return request;
		},
		databases: async () => [...databases.keys()].map((name) => ({ name })),
		stores: (name) => databases.get(name)?.stores,
	};
}

test('preparation saves individual tables in zetoro and downloads them as a ZIP bundle', async () => {
	const messages = [];
	let onMessage;
	const previousSelf = globalThis.self;
	const previousIndexedDB = globalThis.indexedDB;
	globalThis.self = {
		addEventListener(type, handler) { if (type === 'message') onMessage = handler; },
		postMessage(message) {
			messages.push(message);
			if (message.type === 'chart-render-request') queueMicrotask(() => onMessage({ data: {
				type: 'chart-render-response', runId: message.runId, requestId: message.requestId, svg: '<svg></svg>',
			} }));
		},
	};
	const legacyPreparation = PREPARATION_TABLES.map((table) => `${table}\tvalue\nrow\t1`).join('\n\n');
	const legacyCorrelation = CORRELATION_TABLES.map((table) => `${table}\tvalue\nrow\t1`).join('\n\n');
	globalThis.indexedDB = fakeIndexedDB({ prep: new Blob([legacyPreparation]), corr: legacyCorrelation });

	try {
		await import(`../../../web/lib/preparation-worker.js?test=${Date.now()}`);
		await onMessage({ data: {
			type: 'run', runId: 'run-1',
			typingFile: new Blob(['sequenceID\tpatientID\tsampleDate\tallele1\ns1\tp1\t2024-01-05\tMISS']),
			locationFile: new Blob(['locationID\tpatientID\tfrom\ttill\tclinic\tward\troom\nl1\tp1\t2024-01-01\t2024-01-31\tClinic\tWard\tRoom']),
			settings: {
				from: '2024-01-01', till: '2024-01-31', 'date-required': true,
				'row-filter': 0, 'column-filter': 0, 'clinic-required': false,
				'ward-required': false, 'room-required': false,
			},
		} });

		expect(messages.some((message) => message.type === 'files-loaded' && message.runId === 'run-1')).toBe(true);
		const loadedIndex = messages.findIndex((message) => message.type === 'files-loaded');
		const healthIndex = messages.findIndex((message) => message.type === 'preparation-summary' && message.section === 'typingHealth');
		const typingFilterIndex = messages.findIndex((message) => message.type === 'preparation-summary' && message.section === 'typingFilters');
		expect(healthIndex).toBeGreaterThan(loadedIndex);
		expect(healthIndex).toBeLessThan(typingFilterIndex);
		expect(messages[healthIndex].data).toEqual({ thresholds: [50, 90, 95, 97, 99], rows: { MISS: [1, 1, 1, 1, 1], FAIL: [0, 0, 0, 0, 0], ANY: [1, 1, 1, 1, 1] }, columns: { MISS: [1, 1, 1, 1, 1], FAIL: [0, 0, 0, 0, 0], ANY: [1, 1, 1, 1, 1] } });
		expect(messages.some((message) => message.type === 'stage-progress' && message.runId === 'run-1')).toBe(true);
		const completion = messages.find((message) => message.type === 'run-complete');
		expect(completion.summary).toEqual({ typingRows: 1, locationRows: 1, patients: 1, alleleColumns: 1, datePairs: 0, typingPairs: 0, clinicPairs: 0, wardPairs: 0, roomPairs: 0 });
		for (const stage of ['validateInputs', 'filterInputs', 'pseudonymize', 'calculateTypingMatrices', 'calculateClinicMatrix', 'calculateWardMatrix', 'calculateRoomMatrix', 'saveResults']) {
			expect(messages.some((message) => message.type === 'stage-start' && message.stage === stage)).toBe(true);
			expect(messages.some((message) => message.type === 'stage-complete' && message.stage === stage)).toBe(true);
		}
		expect(messages.filter((message) => message.type.startsWith('stage-')).every((message) => message.totalSteps === 8)).toBe(true);
		expect(completion.saved).toBe(true);
		const prepStore = globalThis.indexedDB.stores('zetoro').get('preparation');
		const preparationAssets = [...PREPARATION_TABLES, 'parameters', 'statistics', 'typing.histogram', 'typing.histogram.svg', 'typing.row.stats', 'typing.col.stats'];
		expect([...prepStore.keys()].sort()).toEqual(preparationAssets.sort());
		expect(prepStore.get('dateMatrix')).toMatch(/^dateMatrix(?:\t|\n)/);

		const corrStore = globalThis.indexedDB.stores('zetoro').get('correlation');
		expect([...corrStore.keys()].sort()).toEqual([...CORRELATION_TABLES].sort());
		expect(corrStore.get('correlation')).toBe('correlation\tvalue\nrow\t1');
		for (const table of CORRELATION_TABLES) corrStore.set(table, `${table}\tvalue\nrow\t1`);
		expect(globalThis.indexedDB.stores('IDBKV').get('default').has('prep')).toBe(true);
		messages.length = 0;
		await onMessage({ data: { type: 'check-local-sources', requestId: 'check-1' } });
		expect(messages.at(-1)).toEqual({ type: 'local-sources-availability', requestId: 'check-1', preparation: true, correlation: true });
		corrStore.set('extra', 'extra\tvalue\nrow\t1');
		messages.length = 0;
		await onMessage({ data: { type: 'check-local-sources', requestId: 'check-2' } });
		expect(messages.at(-1).correlation).toBe(false);
		corrStore.delete('extra');

		messages.length = 0;
		await onMessage({ data: { type: 'download-prepared', requestId: 'download-1' } });
		expect(messages.at(-1).filename).toBe('zetoro-preparation.zip');
		const archiveBytes = new Uint8Array(await messages.at(-1).blob.arrayBuffer());
		expect(Object.keys(unzipSync(archiveBytes))).toContain('typing.patient.map.tsv');
		const downloaded = parseTableArchive(archiveBytes);
		expect(Object.keys(downloaded).sort()).toEqual(preparationAssets.filter((name) => name !== 'typing.histogram.svg').sort());
		expect(downloaded['typing.row.stats'].columns).toEqual(['50%', '90%', '95%', '97%', '99%']);
		expect(downloaded['typing.row.stats'].rows.ANY).toEqual({ '50%': '1', '90%': '1', '95%': '1', '97%': '1', '99%': '1' });

		const savedBeforeFailure = new Map(prepStore);
		messages.length = 0;
		await onMessage({ data: {
			type: 'run', runId: 'run-2',
			typingFile: new Blob(['sequenceID\tpatientID\ns1\tp1']),
			locationFile: new Blob(['locationID\tpatientID\tfrom\ttill\tclinic\tward\troom\nl1\tp1\t2024-01-01\t2024-01-31\tClinic\tWard\tRoom']),
			settings: { from: '2024-01-01', till: '2024-01-31' },
		} });
		expect(messages.at(-1).type).toBe('run-error');
		expect(messages.at(-1).runId).toBe('run-2');
		expect(messages.at(-1).message).toMatch(/missing required column: sampleDate/);
		expect(prepStore).toEqual(savedBeforeFailure);
	} finally {
		if (previousSelf === undefined) delete globalThis.self;
		else globalThis.self = previousSelf;
		if (previousIndexedDB === undefined) delete globalThis.indexedDB;
		else globalThis.indexedDB = previousIndexedDB;
	}
});

test('local table replacement removes stale entries and preserves data on validation failure', async () => {
	const previous = globalThis.indexedDB;
	globalThis.indexedDB = fakeIndexedDB();
	try {
		const { readTableFiles, replaceTableFiles, hasCompleteTableFiles } = await import('../../../web/lib/indexeddb.js');
		await replaceTableFiles('correlation', { correlation: 'first', parameters: 'old', ignored: 'ignored' });
		expect(await readTableFiles('correlation')).toEqual({ correlation: 'first', parameters: 'old' });
		await replaceTableFiles('correlation', { correlation: 'second' });
		expect(await readTableFiles('correlation')).toEqual({ correlation: 'second' });
		await expect(replaceTableFiles('correlation', { parameters: 'invalid' })).rejects.toThrow('missing required table');
		expect(await readTableFiles('correlation')).toEqual({ correlation: 'second' });
		expect(hasCompleteTableFiles({ correlation: 'second' }, 'correlation')).toBe(true);
		expect(hasCompleteTableFiles({ correlation: 'second', extra: 'x' }, 'correlation')).toBe(false);
	} finally {
		if (previous === undefined) delete globalThis.indexedDB;
		else globalThis.indexedDB = previous;
	}
});

test('correlation worker processes a preparation archive and persists results for thresholds', async () => {
	const previousSelf = globalThis.self;
	const previousIndexedDB = globalThis.indexedDB;
	let onMessage;
	let finish;
	const messages = [];
	globalThis.indexedDB = fakeIndexedDB();
	globalThis.self = {
		addEventListener(type, handler) { if (type === 'message') onMessage = handler; },
		postMessage(message) {
			messages.push(message);
			if (message.type === 'chart-render-request') queueMicrotask(() => onMessage({ data: { type: 'chart-render-response', runId: message.runId, requestId: message.requestId, svg: '<svg/>' } }));
			if (message.type === 'run-complete' || message.type === 'run-error') finish(message);
		},
	};
	try {
		const { runPreparationWorkflow } = await import('../../../lib/workflows/index.js');
		const prepared = await runPreparationWorkflow({
			typingRows: [{ sequenceID: 's1', patientID: 'p1', sampleDate: '2020-01-03', allele: '1' }, { sequenceID: 's2', patientID: 'p2', sampleDate: '2020-01-04', allele: '2' }],
			locationRows: [{ locationID: 'l1', patientID: 'p1', from: '2020-01-01', till: '2020-01-10', clinic: 'A', ward: '', room: '' }, { locationID: 'l2', patientID: 'p2', from: '2020-01-05', till: '2020-01-15', clinic: 'A', ward: '', room: '' }],
			settings: { from: '2020-01-01', till: '2020-01-31', 'date-required': true, 'row-filter': 0, 'column-filter': 0, 'clinic-required': false, 'ward-required': false, 'room-required': false, pseudonymize: false, 'distance-count': [] },
			renderers: { histogram: async () => '<svg/>' },
		});
		await import(`../../../web/lib/correlation-worker.js?success-test=${Date.now()}`);
		const completed = new Promise((resolve) => { finish = resolve; });
		onMessage({ data: { type: 'run', runId: 'correlation-success', data: 'file', file: new Blob([prepared.archive]), settings: { 's-gap': 365, 'c-loc': ['clinic'], 'c-gap': 0, 'c-hop': 0, 't-tol': 0 } } });
		const result = await completed;
		expect(result.type).toBe('run-complete');
		expect(result.saved).toBe(true);
		expect(result.result.summary.pairs).toBe(1);
		expect(result.result.summary.contactPairs).toBe(1);
		expect(Object.keys(unzipSync(new Uint8Array(await result.blob.arrayBuffer())))).toContain('correlation.tsv');
		expect(globalThis.indexedDB.stores('zetoro').get('correlation').has('correlation')).toBe(true);
		expect(messages.some((message) => message.type === 'stage-complete' && message.stage === 'saveResults')).toBe(true);
	} finally {
		if (previousSelf === undefined) delete globalThis.self; else globalThis.self = previousSelf;
		if (previousIndexedDB === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = previousIndexedDB;
	}
});
