export function activateStartView({ shell, tabs, panels, onActivate }) {
	onActivate?.();
	shell?.classList.add('is-start-view');
	tabs.forEach((tab) => {
		tab.classList.remove('is-active');
		tab.setAttribute('aria-pressed', 'false');
	});
	panels.forEach((panel) => { panel.hidden = panel.dataset.panel !== 'start'; });
	document.title = 'Zetoro · Project overview';
}

