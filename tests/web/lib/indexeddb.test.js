import { expect, test } from 'bun:test';
import { replaceTableFiles, hasCompleteTableFiles } from '../../../web/lib/indexeddb.js';

test('local storage validates the store and required files before opening a database', async () => {
	await expect(replaceTableFiles('unknown', {})).rejects.toThrow(/Unknown local Zetoro table store/);
	await expect(replaceTableFiles('preparation', {})).rejects.toThrow(/missing required table/);
	expect(hasCompleteTableFiles({}, 'preparation')).toBe(false);
	expect(hasCompleteTableFiles({}, 'unknown')).toBe(false);
});
