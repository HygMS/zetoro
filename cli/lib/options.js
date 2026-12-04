export const pipelineOptionDefinitions = [
	{ name: 'from', key: 'from', type: 'string', group: 'preparation', description: 'First date included (YYYY-MM-DD).' },
	{ name: 'till', key: 'till', type: 'string', group: 'preparation', description: 'Last date included (YYYY-MM-DD).' },
	{ name: 'date-required', key: 'date-required', type: 'boolean', group: 'preparation', description: 'Remove records without valid dates.' },
	{ name: 'row-filter', key: 'row-filter', type: 'number', min: 0, max: 100, group: 'preparation', description: 'Minimum decoded allele calls per sample, in percent.' },
	{ name: 'column-filter', key: 'column-filter', type: 'number', min: 0, max: 100, group: 'preparation', description: 'Minimum decoded calls per allele column, in percent.' },
	{ name: 'distance-count', key: 'distance-count', type: 'unique-list', choices: ['CALL-MISS', 'CALL-FAIL', 'MISS-MISS', 'MISS-FAIL', 'FAIL-FAIL'], group: 'preparation', description: 'Count selected CALL/MISS/FAIL combinations in typing distances (for example CALL-FAIL,CALL-MISS).' },
	{ name: 'call-miss', key: 'call-miss', type: 'decimal', min: 0, group: 'preparation', description: 'Weight for CALL–MISS loci in typing distances.' },
	{ name: 'call-fail', key: 'call-fail', type: 'decimal', min: 0, group: 'preparation', description: 'Weight for CALL–FAIL loci in typing distances.' },
	{ name: 'miss-fail', key: 'miss-fail', type: 'decimal', min: 0, group: 'preparation', description: 'Weight for MISS–FAIL loci in typing distances.' },
	{ name: 'miss-miss', key: 'miss-miss', type: 'decimal', min: 0, group: 'preparation', description: 'Weight for MISS–MISS loci in typing distances.' },
	{ name: 'fail-fail', key: 'fail-fail', type: 'decimal', min: 0, group: 'preparation', description: 'Weight for FAIL–FAIL loci in typing distances.' },
	{ name: 'clinic-required', key: 'clinic-required', type: 'boolean', group: 'preparation', description: 'Require clinic values in location records.' },
	{ name: 'ward-required', key: 'ward-required', type: 'boolean', group: 'preparation', description: 'Require ward values in location records.' },
	{ name: 'room-required', key: 'room-required', type: 'boolean', group: 'preparation', description: 'Require room values in location records.' },
	{ name: 'pseudonymize', key: 'pseudonymize', type: 'boolean', group: 'preparation', description: 'Replace identifiers with random pseudonyms.' },
	{ name: 'germ-name', key: 'germ-name', type: 'string', group: 'preparation', description: 'Organism name stored in the preparation bundle.' },
	{ name: 's-gap', key: 's-gap', type: 'number', min: 0, max: 9999, group: 'correlation', description: 'Maximum sample collection date gap, in days.' },
	{ name: 'c-loc', key: 'c-loc', type: 'list', choices: ['clinic', 'ward', 'room'], group: 'correlation', description: 'Comma-separated contact location levels.' },
	{ name: 'c-gap', key: 'c-gap', type: 'number', min: -100, max: 100, group: 'correlation', description: 'Minimum shared-location contact value, in days.' },
	{ name: 'c-hop', key: 'c-hop', type: 'number', min: 0, max: 3, choices: [0, 1, 2, 3], group: 'correlation', description: 'Maximum contact-chain intermediary count.' },
	{ name: 't-tol', key: 't-tol', type: 'number', min: 0, max: 50, group: 'correlation', description: 'Allowed typing-distance deviation for indirect paths.' },
	{ name: 's-min', key: 's-min', type: 'number', min: 0, max: 99, group: 'thresholds', description: 'Minimum sample pairs required for a distance bin.' },
	{ name: 'f-med', key: 'f-med', type: 'number', min: 0, max: 99, group: 'thresholds', description: 'Multiplier for the median connectivity cutoff.' },
	{ name: 'f-mad', key: 'f-mad', type: 'number', min: 0, max: 99, group: 'thresholds', description: 'Multiplier for the median plus MAD cutoff.' },
];

export const saveFilteredListsOptionDefinition = {
	name: 'save-filtered-lists', key: 'saveFilteredLists', type: 'boolean', parameterless: true,
	description: 'Save filtered, pseudonymized typing and location lists before distance calculation',
};

export const pngOptionDefinition = {
	name: 'png',
	key: 'png',
	type: 'optional-ranges',
	description: 'Export standard PNG charts; pass comma-separated distance limits to export only ranged PNG charts (for example --png=100,500,all)',
};

export const pngTablesOptionDefinition = {
	name: 'png-tables',
	key: 'pngTables',
	type: 'boolean',
	parameterless: true,
	description: 'Export PNG previews of selected TSV tables.',
};

export const svgOptionDefinition = {
	name: 'svg',
	key: 'svg',
	type: 'optional-ranges',
	description: 'Export standard SVG charts; pass comma-separated distance limits to export only ranged SVG charts (for example --svg=100,500,all).',
};

export const pdfOptionDefinition = {
	name: 'pdf',
	key: 'pdf',
	type: 'optional-ranges',
	description: 'Export standard PDF charts; pass comma-separated distance limits to export only ranged PDF charts (for example --pdf=100,500,all).',
};

export const pairsOptionDefinition = {
	name: 'save-pair-results',
	key: 'savePairResults',
	type: 'number',
	min: 0,
	description: 'Add shortened pair-results variants limited to cgMLST distance N inclusive; full pair files are always exported.',
};

export function pipelineOptionsWithDefaults(defaults) {
	const defaultsByGroup = {
		preparation: { ...defaults.preparation, 'germ-name': 'unknown germ' },
		correlation: {
			's-gap': defaults.correlation['s-gap'],
			'c-loc': defaults.correlation['c-loc'],
			'c-gap': defaults.correlation['c-gap'],
			'c-hop': defaults.correlation['c-hop'],
			't-tol': defaults.correlation['t-tol'],
		},
		thresholds: {
			's-min': defaults.thresholds['s-min'],
			'f-med': defaults.thresholds['f-med'],
			'f-mad': defaults.thresholds['f-mad'],
		},
	};
	return pipelineOptionDefinitions.map((option) => ({
		...option,
		default: defaultsByGroup[option.group][option.key],
	}));
}
