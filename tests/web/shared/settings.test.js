import { expect, test } from 'bun:test';
import { initializeSettings } from '../../../web/shared/settings.js';

test('numeric settings clamp to allowed bounds on change', () => {
	const handlers = {};
	const input = { value: '100', min: '1', max: '10', type: 'number', addEventListener: (event, handler) => { handlers[event] = handler; }, hasAttribute: () => false };
	const container = {
		querySelector: () => null,
		querySelectorAll: (selector) => selector === 'input[type="number"]' ? [input] : [],
	};
	initializeSettings(container, 'correlation');
	handlers.change();
	expect(input.value).toBe('10');
	input.value = '-4';
	handlers.change();
	expect(input.value).toBe('1');
	input.value = '';
	handlers.change();
	expect(input.value).toBe('');
});
