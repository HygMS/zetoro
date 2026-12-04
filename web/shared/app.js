import { initializeSettings, selectStepSource, wireParameterHelp } from './settings.js?v=6';
import { activateStartView } from '../start/start.js';

const tabs = [...document.querySelectorAll('[data-step]')];
const modePanels = document.querySelector('#mode-panels');
const toast = document.querySelector('#interaction-toast');
let panels = [...document.querySelectorAll('[data-panel]')];
let toastTimer;
let pendingStep = null;

function showToast(message) {
	toast.textContent = message;
	toast.classList.add('is-visible');
	window.clearTimeout(toastTimer);
	toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2800);
}

const steps = [
	{ name: 'preparation', folder: '1.preparation', initialize: async (panel) => (await import('../1.preparation/preparation.js?v=8')).initializePreparation(panel, showToast) },
	{ name: 'correlation', folder: '2.correlation', initialize: async () => (await import('../2.correlation/correlation.js?v=15')).initializeCorrelation() },
	{ name: 'thresholds', folder: '3.thresholds', initialize: async (panel) => (await import('../3.thresholds/thresholds.js?v=24')).initializeThresholds(panel) },
];

function wireStepGuide(panel, main, step) {
	const guide = main.querySelector(`#${step}-guide`);
	const heading = panel.querySelector('.mode-heading');
	if (!guide || !heading) return;

	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'parameter-help-trigger step-guide-toggle';
	button.textContent = '?';
	button.setAttribute('aria-label', `Toggle ${step} guide`);
	button.setAttribute('aria-controls', guide.id);
	const syncExpanded = () => button.setAttribute('aria-expanded', String(!guide.hidden));
	syncExpanded();
	new MutationObserver(syncExpanded).observe(guide, { attributes: true, attributeFilter: ['hidden'] });
	button.addEventListener('click', () => {
		guide.hidden = !guide.hidden;
		syncExpanded();
		if (!guide.hidden) main.scrollTop = 0;
	});
	heading.append(button);
}

async function fetchFragment(path) {
	const response = await fetch(path, { cache: 'no-cache' });
	if (!response.ok) throw new Error(`Request failed (${response.status})`);
	return response.text();
}

function validateDefaultParameters(parameters) {
	const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
	const isBoolean = (value) => typeof value === 'boolean';
	const isDate = (value) => {
		if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
		const date = new Date(`${value}T00:00:00Z`);
		return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
	};
	const { preparation, correlation, thresholds } = parameters ?? {};
	if (!preparation || !correlation || !thresholds) throw new Error('Missing a preparation, correlation, or thresholds section.');
	if (Object.hasOwn(preparation, 'countNull')) throw new Error('Preparation countNull was removed; use distance-count combinations CALL-MISS, CALL-FAIL, MISS-MISS, MISS-FAIL, and FAIL-FAIL.');
	if (!isDate(preparation.from) || !isDate(preparation.till) || preparation.from > preparation.till) throw new Error('Preparation dates must be valid ISO dates in chronological order.');
	for (const key of ['row-filter', 'column-filter']) if (!isFiniteNumber(preparation[key])) throw new Error(`Preparation ${key} must be a number.`);
	for (const key of ['date-required', 'clinic-required', 'ward-required', 'room-required', 'pseudonymize']) if (!isBoolean(preparation[key])) throw new Error(`Preparation ${key} must be a boolean.`);
	if (!Array.isArray(preparation['distance-count']) || !preparation['distance-count'].every((value) => ['CALL-MISS', 'CALL-FAIL', 'MISS-MISS', 'MISS-FAIL', 'FAIL-FAIL'].includes(value)) || new Set(preparation['distance-count']).size !== preparation['distance-count'].length) throw new Error('Preparation distance-count must be a unique array of supported CALL/MISS/FAIL combinations.');
	for (const key of ['s-gap', 'c-gap', 'c-hop', 't-tol']) if (!isFiniteNumber(correlation[key])) throw new Error(`Correlation ${key} must be a number.`);
	if (!Array.isArray(correlation['c-loc']) || !correlation['c-loc'].every((value) => ['clinic', 'ward', 'room'].includes(value))) throw new Error('Correlation c-loc must be an array of location levels.');
	for (const key of ['s-min', 'f-med', 'f-mad']) if (!isFiniteNumber(thresholds[key])) throw new Error(`Thresholds ${key} must be a number.`);
}

function applyDefaultParameters(container, step, parameters) {
	const setValue = (name, value) => {
		const input = container.querySelector(`[name="${name}"]`);
		if (!input) throw new Error(`Missing settings control: ${name}.`);
		input.value = String(value);
	};
	const setChecked = (name, checked) => {
		const input = container.querySelector(`[name="${name}"]`);
		if (!input) throw new Error(`Missing settings control: ${name}.`);
		input.checked = checked;
		const toggle = input.closest('.toggle');
		toggle?.classList.toggle('is-on', checked);
		const state = input.closest('[data-date-check-row], [data-pseudonymization-row]')?.querySelector('[data-date-check-state], [data-toggle-state]');
		if (state) state.textContent = checked ? 'On' : 'Off';
	};
	const setRadio = (name, value) => {
		const input = container.querySelector(`input[type="radio"][name="${name}"][value="${value}"]`);
		if (!input) throw new Error(`Missing settings option: ${name}=${value}.`);
		input.checked = true;
	};

	if (step === 'preparation') {
		for (const name of ['from', 'till']) {
			const [year, month, day] = parameters[name].split('-');
			const group = container.querySelector(`[name="${name}"]`)?.closest('[data-date-group]');
			if (!group) throw new Error(`Missing date settings control: ${name}.`);
			group.querySelector('[data-date-part="day"]').value = day;
			group.querySelector('[data-date-part="month"]').value = month;
			group.querySelector('[data-date-part="year"]').value = year;
			setValue(name, parameters[name]);
		}
		setValue('row-filter', parameters['row-filter']);
		setValue('column-filter', parameters['column-filter']);
		for (const name of ['date-required', 'clinic-required', 'ward-required', 'room-required', 'pseudonymize']) setChecked(name, parameters[name]);
		container.querySelectorAll('input[name="distance-count"]').forEach((input) => { input.checked = parameters['distance-count'].includes(input.value); });
		return;
	}
	if (step === 'correlation') {
		setValue('s-gap', parameters['s-gap']);
		container.querySelectorAll('input[name="c-loc"]').forEach((input) => { input.checked = parameters['c-loc'].includes(input.value); });
		setValue('c-gap', parameters['c-gap']);
		setRadio('c-hop', parameters['c-hop']);
		setValue('t-tol', parameters['t-tol']);
		return;
	}
	setValue('s-min', parameters['s-min']);
	setValue('f-med', parameters['f-med']);
	setValue('f-mad', parameters['f-mad']);
}

async function loadStepContent() {
	const startContent = document.querySelector('[data-start-content]');
	try {
		startContent.innerHTML = await fetchFragment('./start/help.html');
		wireStudyRecipeDialog();
	} catch {
		startContent.innerHTML = '<div class="settings-error">Could not load the project overview. Open this app from a local web server to load its section files.</div>';
	}
	try {
		document.querySelector('[data-impressum-content]').innerHTML = await fetchFragment('./start/impressum.html');
		wireImpressumDialog();
	} catch {
		document.querySelector('[data-impressum-content]').innerHTML = '<div class="settings-error">Could not load the legal notice. Open this app from a local web server to load its section files.</div>';
	}
	let defaultParameters;
	let configurationError;
	try {
		const response = await fetch('../settings.default.json');
		if (!response.ok) throw new Error(`Request failed (${response.status})`);
		defaultParameters = await response.json();
				validateDefaultParameters(defaultParameters);
	} catch (error) {
		configurationError = error;
	}
	const loaded = await Promise.all(steps.map(async ({ name: step, folder }) => {
		const panelHost = document.createElement('div');
		let panel;
		try {
			const markup = await fetchFragment(`./${folder}/panel.html`, `Could not load ${step} panel.`);
			panelHost.innerHTML = markup;
			panel = panelHost.firstElementChild;
			if (!panel) throw new Error('Panel fragment was empty.');
			modePanels.append(panel);
		} catch (error) {
			return { step, panel, error };
		}
		const settings = panel.querySelector(`[data-settings="${step}"]`);
		const main = panel.querySelector(`[data-main-content="${step}"]`);
		const [fragmentResult, helpResult, mainResult] = await Promise.all([
			fetchFragment(`./${folder}/parameters.html`).then((markup) => ({ markup })).catch((error) => ({ error })),
			fetchFragment(`./${folder}/help.html`).then((markup) => ({ markup })).catch((error) => ({ error })),
			fetchFragment(`./${folder}/main.html`).then((markup) => ({ markup })).catch((error) => ({ error })),
		]);
		let settingsError = configurationError || fragmentResult.error;
		if (settingsError) {
			const message = configurationError
				? 'Could not load default analysis parameters. Check settings.default.json and reload the app.'
				: `Could not load ${step} settings. Open this app from a local web server to load its section files.`;
			settings.innerHTML = `<div class="settings-error">${message}</div>`;
		} else {
			settings.innerHTML = fragmentResult.markup;
			try {
				applyDefaultParameters(settings, step, defaultParameters[step]);
				initializeSettings(settings, step);
				settings.addEventListener('settingschange', (event) => {
					showToast(`${event.detail.step[0].toUpperCase()}${event.detail.step.slice(1)} settings updated`);
				});
			} catch (error) {
				settingsError = error;
				settings.innerHTML = `<div class="settings-error">Could not apply default ${step} parameters. Check settings.default.json and reload the app.</div>`;
			}
		}
		if (mainResult.markup) main.innerHTML = `${helpResult.markup || '<div class="settings-error">Could not load help content. Open this app from a local web server to load its section files.</div>'}${mainResult.markup}`;
		else main.innerHTML = `<div class="settings-error">Could not load ${step} main content. Open this app from a local web server to load its section files.</div>`;
		wireParameterHelp(main, `${step}-charts`);
		wireStepGuide(panel, main, step);
		return { step, panel, error: settingsError || helpResult.error || mainResult.error };
	}));
	panels = [...document.querySelectorAll('[data-panel]')];
	for (const stepName of ['correlation', 'thresholds', 'preparation']) {
		const item = loaded.find(({ step }) => step === stepName);
		if (item?.panel && !item.error) await steps.find((step) => step.name === stepName).initialize(item.panel);
	}
	if (pendingStep) {
		const { step, moveFocus, source } = pendingStep;
		pendingStep = null;
		activateStep(step, moveFocus, source);
	}
}

function wireStudyRecipeDialog() {
	const backdrop = document.querySelector('[data-study-recipe-backdrop]');
	const opener = document.querySelector('[data-open-study-recipe]');
	const closeButton = backdrop?.querySelector('[data-close-study-recipe]');
	if (!backdrop || !opener || !closeButton) return;
	const close = () => {
		backdrop.hidden = true;
		document.body.classList.remove('parameter-help-open');
		opener.setAttribute('aria-expanded', 'false');
		opener.focus();
	};
	opener.setAttribute('aria-expanded', 'false');
	opener.addEventListener('click', () => {
		backdrop.hidden = false;
		document.body.classList.add('parameter-help-open');
		opener.setAttribute('aria-expanded', 'true');
		closeButton.focus();
	});
	closeButton.addEventListener('click', close);
	backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
	backdrop.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') { event.preventDefault(); close(); }
		if (event.key === 'Tab') { event.preventDefault(); closeButton.focus(); }
	});
}

function wireImpressumDialog() {
	const backdrop = document.querySelector('[data-impressum-backdrop]');
	const dialog = backdrop?.querySelector('[role="dialog"]');
	const openers = [...document.querySelectorAll('[data-open-impressum]')];
	const closeButton = backdrop?.querySelector('[data-close-impressum]');
	if (!backdrop || !dialog || !openers.length || !closeButton) return;
	let activeOpener = null;
	const close = () => {
		backdrop.hidden = true;
		document.body.classList.remove('parameter-help-open');
		activeOpener?.setAttribute('aria-expanded', 'false');
		activeOpener?.focus();
	};
	openers.forEach((opener) => {
		opener.setAttribute('aria-expanded', 'false');
		opener.addEventListener('click', () => {
			activeOpener = opener;
			backdrop.hidden = false;
			document.body.classList.add('parameter-help-open');
			opener.setAttribute('aria-expanded', 'true');
			closeButton.focus();
		});
	});
	closeButton.addEventListener('click', close);
	backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
	backdrop.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') { event.preventDefault(); close(); }
		if (event.key === 'Tab') {
			const focusable = [...dialog.querySelectorAll('a[href], button:not([disabled])')];
			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && document.activeElement === last) {
				event.preventDefault();
				first.focus();
			}
		}
	});
}

function activateStep(step, moveFocus = false, source) {
	const selectedTab = tabs.find((tab) => tab.dataset.step === step);
	if (!selectedTab) return;
	if (!panels.some((panel) => panel.dataset.panel === step)) {
		pendingStep = { step, moveFocus, source };
		return;
	}
	if (source) selectStepSource(step, source);
	document.querySelector('.app-shell')?.classList.remove('is-start-view');
	tabs.forEach((tab) => {
		const isSelected = tab === selectedTab;
		tab.classList.toggle('is-active', isSelected);
		tab.setAttribute('aria-pressed', String(isSelected));
	});
	panels.forEach((panel) => { panel.hidden = panel.dataset.panel !== step; });
	document.title = `Zetoro · ${selectedTab.querySelector('.nav-text strong').textContent}`;
	if (moveFocus) selectedTab.focus();
}

function activateStart() {
	activateStartView({ shell: document.querySelector('.app-shell'), tabs, panels, onActivate: () => { pendingStep = null; } });
}

tabs.forEach((tab) => tab.addEventListener('click', () => activateStep(tab.dataset.step)));
document.addEventListener('click', (event) => {
	const link = event.target.closest('[data-go-to]');
	if (!link) return;
	event.preventDefault();
	if (link.dataset.goTo === 'start') activateStart();
	else activateStep(link.dataset.goTo, true, link.dataset.stepSource);
});
document.querySelectorAll('.quiet-button').forEach((button) => button.addEventListener('click', () => showToast('Preview reflects the selected section settings.')));

loadStepContent();
