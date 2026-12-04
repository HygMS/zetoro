import { CORRELATION_TABLES, parseTableBundle, PREPARATION_TABLES, requireTables, serializeTableFiles } from '../../lib/tables/tables.js';

export const DATABASE_NAME = 'zetoro';
export const DATABASE_VERSION = 1;
export const TABLE_STORES = {
	preparation: [...PREPARATION_TABLES, 'parameters', 'statistics', 'typing.histogram', 'typing.histogram.svg', 'typing.row.stats', 'typing.col.stats'],
	correlation: [...CORRELATION_TABLES, 'parameters', 'statistics'],
};
const REQUIRED_TABLES = {
	preparation: PREPARATION_TABLES,
	correlation: ['correlation'],
};

const LEGACY_DATABASE_NAME = 'IDBKV';
const LEGACY_STORE_NAME = 'default';
let opening;

async function openLegacyDatabase() {
	if (typeof indexedDB.databases === 'function') {
		const databases = await indexedDB.databases();
		if (!databases.some((database) => database.name === LEGACY_DATABASE_NAME)) return null;
	}
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(LEGACY_DATABASE_NAME);
		let absent = false;
		request.onupgradeneeded = (event) => {
			if (event.oldVersion === 0) {
				absent = true;
				request.transaction.abort();
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => absent ? resolve(null) : reject(request.error || new Error('Could not open legacy Zetoro storage.'));
		request.onblocked = () => reject(new Error('Legacy Zetoro storage is blocked by another tab.'));
	});
}

async function readLegacyValues() {
	const database = await openLegacyDatabase();
	if (!database) return null;
	try {
		if (!database.objectStoreNames.contains(LEGACY_STORE_NAME)) return null;
		return await new Promise((resolve, reject) => {
			const transaction = database.transaction(LEGACY_STORE_NAME, 'readonly');
			const store = transaction.objectStore(LEGACY_STORE_NAME);
			const preparation = store.get('prep');
			const correlation = store.get('corr');
			const values = {};
			preparation.onsuccess = () => { values.preparation = preparation.result ?? null; };
			correlation.onsuccess = () => { values.correlation = correlation.result ?? null; };
			transaction.oncomplete = () => resolve(values);
			transaction.onerror = () => reject(transaction.error || new Error('Could not read legacy Zetoro storage.'));
			transaction.onabort = () => reject(transaction.error || new Error('Reading legacy Zetoro storage was interrupted.'));
		});
	} finally {
		database.close();
	}
}

async function legacyText(value) {
	if (typeof value === 'string') return value;
	if (value && typeof value.text === 'function') return value.text();
	return null;
}

function migrateFiles(database, storeName, names, files) {
	if (!files) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(storeName, 'readwrite');
		const store = transaction.objectStore(storeName);
		const keys = store.getAllKeys();
		keys.onsuccess = () => {
			const present = new Set(keys.result);
			for (const key of names) if (!present.has(key) && typeof files[key] === 'string') store.put(files[key], key);
		};
		transaction.oncomplete = resolve;
		transaction.onerror = () => reject(transaction.error || new Error(`Could not migrate saved ${storeName} data.`));
		transaction.onabort = () => reject(transaction.error || new Error(`Migrating saved ${storeName} data was interrupted.`));
	});
}

async function migrateLegacyStorage(database) {
	const storesToMigrate = [];
	for (const [storeName, required] of Object.entries(REQUIRED_TABLES)) {
		const present = await new Promise((resolve, reject) => {
			const transaction = database.transaction(storeName, 'readonly');
			const request = transaction.objectStore(storeName).getAllKeys();
			request.onsuccess = () => resolve(new Set(request.result));
			request.onerror = () => reject(request.error || new Error(`Could not inspect local ${storeName} data.`));
			transaction.onabort = () => reject(transaction.error || new Error(`Inspecting local ${storeName} data was interrupted.`));
		});
		if (!required.every((key) => present.has(key))) storesToMigrate.push([storeName, required]);
	}
	if (!storesToMigrate.length) return;
	const values = await readLegacyValues();
	if (!values) return;
	for (const [storeName, required] of storesToMigrate) {
		const names = TABLE_STORES[storeName];
		const value = values[storeName];
		const text = await legacyText(value);
		if (!text) continue;
		const parsed = parseTableBundle(text, `Legacy ${storeName} source`, names);
		const selected = requireTables(parsed, required, `Legacy ${storeName} source`);
		await migrateFiles(database, storeName, names, serializeTableFiles({ ...parsed, ...selected }));
	}
}

export function openZetoroDatabase() {
	if (opening) return opening.then((database) => database);
	opening = new Promise((resolve, reject) => {
		const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
		request.onupgradeneeded = () => {
			for (const name of Object.keys(TABLE_STORES)) {
				if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
			}
		};
		request.onsuccess = async () => {
			try {
				await migrateLegacyStorage(request.result);
				resolve(request.result);
			} catch (error) {
				request.result.close();
				reject(error);
			}
		};
		request.onerror = () => reject(request.error || new Error('Could not open local Zetoro storage.'));
		request.onblocked = () => reject(new Error('Local Zetoro storage is blocked by another tab.'));
	}).finally(() => { opening = null; });
	return opening;
}

export async function readTableFiles(storeName) {
	const database = await openZetoroDatabase();
	try {
		return await new Promise((resolve, reject) => {
			const transaction = database.transaction(storeName, 'readonly');
			const store = transaction.objectStore(storeName);
			const keys = store.getAllKeys();
			const values = store.getAll();
			transaction.oncomplete = () => resolve(Object.fromEntries(keys.result.map((key, index) => [key, values.result[index]])));
			transaction.onerror = () => reject(transaction.error || new Error(`Could not read local ${storeName} data.`));
			transaction.onabort = () => reject(transaction.error || new Error(`Reading local ${storeName} data was interrupted.`));
		});
	} finally {
		database.close();
	}
}

export async function replaceTableFiles(storeName, files) {
	const names = TABLE_STORES[storeName];
	const required = REQUIRED_TABLES[storeName];
	if (!required) throw new Error(`Unknown local Zetoro table store “${storeName}”.`);
	for (const name of required) {
		if (typeof files[name] !== 'string') throw new Error(`Local ${storeName} source is missing required table “${name}”.`);
	}
	const database = await openZetoroDatabase();
	try {
		await new Promise((resolve, reject) => {
			const transaction = database.transaction(storeName, 'readwrite');
			const store = transaction.objectStore(storeName);
			store.clear();
			for (const key of names) if (typeof files[key] === 'string') store.put(files[key], key);
			transaction.oncomplete = resolve;
			transaction.onerror = () => reject(transaction.error || new Error(`Could not save local ${storeName} data.`));
			transaction.onabort = () => reject(transaction.error || new Error(`Saving local ${storeName} data was interrupted.`));
		});
	} finally {
		database.close();
	}
}

export function hasCompleteTableFiles(files, storeName) {
	const required = REQUIRED_TABLES[storeName] || [];
	const allowed = TABLE_STORES[storeName] || [];
	return required.length > 0
		&& Object.keys(files || {}).every((name) => allowed.includes(name))
		&& required.every((name) => typeof files?.[name] === 'string');
}
