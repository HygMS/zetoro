const groups = [
	['configuration', 'Configuration'],
	['preparation', 'Preparation'],
	['correlation', 'Correlation'],
	['thresholds', 'Thresholds'],
	['exports', 'Exports'],
];

function style(text, code) {
	if (!process.stdout.isTTY || process.env.NO_COLOR !== undefined || process.env.TERM === 'dumb') return text;
	return `\x1b[${code}m${text}\x1b[0m`;
}

function section(title, content) {
	return `${style(title, 1)}\n${content}`;
}

function entry(label, description) {
	return `  ${style(label, 36)}\n    ${description}`;
}

function optionEntry({ name, type, min, max, choices, description, parameterless, default: defaultValue }) {
	const hints = {
		boolean: parameterless ? '' : '[=true|false]',
		'optional-number': '[=<integer>|true|false]',
		'optional-ranges': '[=<distance[,distance...|all]>|true|false]',
		ranges: '=<distance[,distance...|all]>',
		number: ' <integer>',
		decimal: ' <number>',
	};
	const list = type === 'list' || type === 'unique-list';
	const valueHint = list ? ` <${choices.join('|')}[,...]>` : (hints[type] ?? ' <value>');
	const hasDefault = defaultValue !== undefined && (!Array.isArray(defaultValue) || defaultValue.length > 0);
	const defaultHint = hasDefault ? ` (default: ${defaultValue})` : '';
	const rangeHint = min !== undefined || max !== undefined ? ` [${min ?? '−∞'}..${max ?? '∞'}]` : '';
	const canDisable = ['boolean', 'optional-ranges', 'optional-number'].includes(type);
	const disableHint = canDisable ? ` Use --no-${name} to disable.` : '';
	return entry(`--${name}${valueHint}`, description + defaultHint + rangeHint + disableHint);
}

function ukmOptions() {
	return section('UKM options for bun zetoro ukm', [
		entry('--zip', 'Write ZIP archives. With --3, write one ZIP per stage.'),
		entry('--1', 'Run the combined pipeline (default).'),
		entry('--3', 'Run preparation, correlation, and threshold as separate stages.'),
		'  Choose at most one of --1 and --3.',
	].join('\n'));
}

const subcommands = [
	['preparation', 'Prepare typing and location data.'],
	['correlation', 'Correlate a preparation bundle or a built-in UKM dataset.'],
	['threshold', 'Calculate thresholds from a correlation bundle or a built-in UKM dataset.'],
	['ukm [all|coli|mrsa|vre]', 'Run the pipeline on local UKM inputs. The default is all.'],
];

export function usage(command, positionals, options, { ukmInput = false } = {}) {
	const pipeline = command === 'zetoro';
	const args = positionals.map((name) => `<${name}>`).join(' ');
	const sections = [
		section('Usage', `  ${style(`bun ${command}`, 36)} ${args} [options]`),
		'Use an output folder or give the output path a .zip suffix to write a ZIP archive.',
	];

	if (pipeline) {
		sections.push(section('Subcommands', subcommands.map(([name, description]) =>
			entry(`bun zetoro ${name}`, description)).join('\n') + '\n  Run bun zetoro <subcommand> --help for details.'));
		sections.push(ukmOptions());
	} else {
		sections.push('Stages also accept shared workflow flags for chaining. See bun zetoro --help for the full list.');
	}

	if (ukmInput) sections.push('Built-in UKM input names are ukm.coli, ukm.mrsa, and ukm.vre.');

	for (const [group, title] of groups) {
		const flags = options.filter((option) => (option.group ?? 'exports') === group);
		if (flags.length > 0) sections.push(section(title, flags.map(optionEntry).join('\n')));
	}
	sections.push(section('Help', entry('--help', 'Show this help.')));
	return sections.join('\n\n') + '\n';
}

export function ukmUsage() {
	return [
		section('Usage', `  ${style('bun zetoro ukm', 36)} [all|coli|mrsa|vre] [options]`),
		'Runs all datasets by default. See bun zetoro --help for shared pipeline options.',
		ukmOptions(),
		section('Help', entry('--help', 'Show this help.')),
	].join('\n\n') + '\n';
}

