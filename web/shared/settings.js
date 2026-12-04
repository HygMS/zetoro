import { hasCompleteTableFiles, readTableFiles } from '../lib/indexeddb.js';

const sourcePopupControllers = new Map();
let sourceAvailabilityRequest = 0;

function wireSettings(container, step) {
	container.querySelectorAll('input[type="radio"]').forEach((input) => {
		input.addEventListener('change', () => {
			container.querySelectorAll(`input[name="${input.name}"]`).forEach((peer) => {
				peer.closest('.dataset-option, .source-option')?.classList.toggle('is-selected', peer.checked);
			});
		});
	});

	container.querySelectorAll('input[type="checkbox"]').forEach((input) => {
		input.addEventListener('change', () => {
			input.closest('.toggle')?.classList.toggle('is-on', input.checked);
		});
	});

	container.querySelectorAll('input[type="number"]').forEach((input) => {
		input.addEventListener('change', () => {
			if (input.value === '') return;
			const min = input.min === '' ? -Infinity : Number(input.min);
			const max = input.max === '' ? Infinity : Number(input.max);
			input.value = String(Math.min(max, Math.max(min, Number(input.value))));
		});
	});

	container.querySelectorAll('[data-numeric-control]').forEach((input) => {
		input.addEventListener('focus', () => input.select());
		input.addEventListener('input', () => {
			const allowNegative = Number(input.dataset.min) < 0;
			const digits = input.value.replace(/[^0-9-]/g, '');
			input.value = allowNegative ? (digits.startsWith('-') ? `-${digits.slice(1).replace(/-/g, '')}` : digits.replace(/-/g, '')) : digits.replace(/-/g, '');
		});
		input.addEventListener('change', () => {
			const error = container.querySelector(`#${input.getAttribute('aria-describedby')}`);
			const validInteger = /^-?\d+$/.test(input.value);
			if (!validInteger) {
				input.closest('.parameter-value-wrap').classList.add('has-error');
				error.textContent = 'Enter a whole number.';
				return;
			}
			const min = Number(input.dataset.min);
			const max = Number(input.dataset.max);
			input.value = String(Math.min(max, Math.max(min, Number(input.value))));
			input.closest('.parameter-value-wrap').classList.remove('has-error');
			error.textContent = '';
		});
	});

	container.querySelectorAll('input[type="range"]').forEach((input) => {
		const output = container.querySelector(`#${input.id}-value`);
		const updateRange = () => {
			input.style.setProperty('--range-progress', `${input.value}%`);
			if (output) output.value = `${input.value}%`;
		};
		input.addEventListener('input', updateRange);
		updateRange();
	});

	container.querySelectorAll('input, button, select').forEach((control) => {
		if (control.hasAttribute('data-suppress-settings-change') || control.type === 'file') return;
		control.addEventListener('change', () => container.dispatchEvent(new CustomEvent('settingschange', { bubbles: true, detail: { step } })));
	});
}

export function wireParameterHelp(container, step) {
	const triggers = [...container.querySelectorAll('[data-help-content]')];
	if (!triggers.length) return;

	const backdrop = document.createElement('div');
	backdrop.className = 'parameter-help-backdrop';
	backdrop.hidden = true;
	backdrop.innerHTML = `<section id="parameter-help-dialog-${step}" class="parameter-help-dialog" role="dialog" aria-modal="true" aria-labelledby="parameter-help-title-${step}" tabindex="-1"><header><h2 id="parameter-help-title-${step}"></h2><button class="parameter-help-close" type="button" aria-label="Close help">×</button></header><div class="parameter-help-copy"></div></section>`;
	const dialog = backdrop.querySelector('[role="dialog"]');
	const heading = dialog.querySelector('h2');
	const copy = dialog.querySelector('.parameter-help-copy');
	const closeButton = dialog.querySelector('.parameter-help-close');
	let previousFocus = null;
	document.body.append(backdrop);

	const close = () => {
		backdrop.hidden = true;
		document.body.classList.remove('parameter-help-open');
		previousFocus?.setAttribute('aria-expanded', 'false');
		previousFocus?.focus();
	};
	triggers.forEach((trigger) => {
		trigger.setAttribute('aria-controls', `parameter-help-dialog-${step}`);
		trigger.setAttribute('aria-expanded', 'false');
	});
	container.addEventListener('click', (event) => {
		const trigger = event.target.closest('[data-help-content]');
		if (!trigger || !container.contains(trigger)) return;
		trigger.setAttribute('aria-controls', `parameter-help-dialog-${step}`);
		const scope = trigger.closest(trigger.dataset.helpScope || '.parameter-setting');
		const contentSelector = trigger.dataset.helpContent;
		const content = scope.querySelector(contentSelector);
		const contentHeading = content.content.querySelector('strong');
		heading.textContent = contentHeading.textContent;
		copy.replaceChildren(...[...content.content.childNodes].filter((node) => node !== contentHeading).map((node) => node.cloneNode(true)));
		previousFocus = trigger;
		trigger.setAttribute('aria-expanded', 'true');
		backdrop.hidden = false;
		document.body.classList.add('parameter-help-open');
		closeButton.focus();
	});
	closeButton.addEventListener('click', close);
	backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
	backdrop.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') {
			event.preventDefault();
			close();
		} else if (event.key === 'Tab') {
			event.preventDefault();
			closeButton.focus();
		}
	});
}

function wireSourcePopup(container, step) {
	const backdrop = container.querySelector('[data-source-popup]');
	if (!backdrop) return;
	const dialog = backdrop.querySelector('[role="dialog"]');
	const sourceButtons = [...backdrop.querySelectorAll('.source-option[data-source]')];
	const fileInput = backdrop.querySelector('input[type="file"]');
	const openButton = container.querySelector('[data-open-source]');
	const fileButton = backdrop.querySelector('[data-select-source-file]');
	let selectedValue = sourceButtons.find((button) => button.getAttribute('aria-pressed') === 'true')?.dataset.source || 'coli';
	let previousFocus = null;
	let userSelectedSource = false;
	let summaryInitialized = false;
	const sourceAvailability = new Map();
	document.body.append(backdrop);

	const syncOptions = () => {
		sourceButtons.forEach((button) => {
			const selected = button.dataset.source === selectedValue;
			button.classList.toggle('is-selected', selected);
			button.setAttribute('aria-pressed', String(selected));
		});
	};
	const syncSummary = () => {
		const selected = sourceButtons.find((button) => button.dataset.source === selectedValue);
		if (!selected) return;
		const name = selected.querySelector('.dataset-option-copy strong');
		const avatar = container.querySelector('[data-source-avatar]');
		const sourceName = container.querySelector('[data-source-name]');
		const isZetoroSource = selected.hasAttribute('data-source-status');
		avatar.textContent = selectedValue === 'file' ? (/\.tsv$/i.test(fileInput.files[0]?.name ?? '') ? 'TSV' : 'ZIP') : isZetoroSource ? 'Z' : selected.querySelector('.dataset-avatar')?.textContent || 'DATA';
		avatar.classList.remove('avatar-blue', 'avatar-teal', 'avatar-violet', 'source-symbol-ukm', 'source-symbol-tsv', 'source-symbol-zetoro');
		avatar.classList.add(selectedValue === 'file' ? 'source-symbol-tsv' : isZetoroSource ? 'source-symbol-zetoro' : 'source-symbol-ukm');
		sourceName.textContent = selectedValue === 'file' ? fileInput.files[0]?.name || name.textContent : name.textContent;
		summaryInitialized = true;
	};
	const close = () => {
		backdrop.hidden = true;
		document.body.classList.remove('source-popup-open');
		previousFocus?.focus();
	};
	const selectSource = (value, { automatic = false, closePopup = true } = {}) => {
		const selected = sourceButtons.find((button) => button.dataset.source === value);
		if (!selected || selected.disabled) return false;
		if (value !== 'file') fileInput.value = '';
		selectedValue = value;
		if (!automatic) userSelectedSource = true;
		syncOptions();
		syncSummary();
		if (!automatic) container.dispatchEvent(new CustomEvent('settingschange', { bubbles: true, detail: { step } }));
		if (closePopup) close();
		return true;
	};
	const setSourceAvailable = (value, available, selectAsDefault = false) => {
		const button = sourceButtons.find((item) => item.dataset.source === value);
		if (!button) return;
		sourceAvailability.set(value, available);
		const group = button.closest('[data-local-source-group]');
		if (group) group.hidden = !available;
		button.disabled = !available;
		button.classList.toggle('is-unavailable', !available);
		const status = button.querySelector('[data-source-status-text]');
		if (status) status.textContent = available ? 'Saved locally · ready to use' : value === 'prep' ? 'Prepare data first' : 'Run correlation first';
		if (available && selectAsDefault && !userSelectedSource) selectSource(value, { automatic: true, closePopup: false });
		if (!available && selectedValue === value) {
			const fallback = sourceButtons.find((item) => item.dataset.source === 'coli' && !item.disabled);
			if (fallback) selectSource('coli', { automatic: true, closePopup: false });
		}
	};
	const selectFile = (file) => {
		if (!file) return;
		selectSource('file');
	};
	fileInput.addEventListener('change', () => selectFile(fileInput.files?.[0]));

	openButton.addEventListener('click', () => {
		previousFocus = openButton;
		backdrop.hidden = false;
		document.body.classList.add('source-popup-open');
		(sourceButtons.find((button) => button.dataset.source === selectedValue && !button.disabled) || dialog).focus();
	});
	sourceButtons.filter((button) => !button.hasAttribute('data-select-source-file')).forEach((button) => button.addEventListener('click', () => selectSource(button.dataset.source)));
	backdrop.querySelectorAll('[data-close-source]').forEach((button) => button.addEventListener('click', close));
	fileButton.addEventListener('click', () => {
		fileInput.click();
		close();
	});
	backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
	backdrop.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') {
			event.preventDefault();
			close();
			return;
		}
		if (event.key !== 'Tab') return;
		const focusable = [...dialog.querySelectorAll('button')].filter((item) => !item.disabled);
		const first = focusable[0];
		const last = focusable[focusable.length - 1];
		if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
		else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
	});
	syncOptions();
	sourcePopupControllers.set(step, { setSourceAvailable, selectSource });
}


export function initializeSettings(container, step) {
	wireSettings(container, step);
	wireParameterHelp(container, step);
	wireSourcePopup(container, step);
}

export function selectStepSource(step, source) {
	const controller = sourcePopupControllers.get(step);
	if (source === 'prep' || source === 'correlation') controller?.setSourceAvailable(source, true);
	controller?.selectSource(source, { closePopup: false });
}

export function setLocalSourcesAvailable({ preparation, correlation }) {
	sourcePopupControllers.get('correlation')?.setSourceAvailable('prep', preparation, true);
	sourcePopupControllers.get('thresholds')?.setSourceAvailable('correlation', correlation, true);
}

export async function refreshLocalSourcesAvailable() {
	const request = ++sourceAvailabilityRequest;
	try {
		const [preparation, correlation] = await Promise.all([
			readTableFiles('preparation'),
			readTableFiles('correlation'),
		]);
		if (request !== sourceAvailabilityRequest) return;
		setLocalSourcesAvailable({
			preparation: hasCompleteTableFiles(preparation, 'preparation'),
			correlation: hasCompleteTableFiles(correlation, 'correlation'),
		});
	} catch {
		if (request !== sourceAvailabilityRequest) return;
		setLocalSourcesAvailable({ preparation: false, correlation: false });
	}
}
