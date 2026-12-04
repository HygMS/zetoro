# Zetoro command-line interface

These Bun commands and the browser workers call the same preparation, correlation, and threshold workflows from `../lib/workflows/index.js`. The adapters handle only input/output, settings, and progress presentation. Each output argument is a folder unless it ends with `.zip`; folder and ZIP outputs contain the same TSV artifacts, plus chart formats explicitly requested with `--svg`, `--png`, or `--pdf`. Errors go to stderr and return a nonzero exit code. Defaults come from `../settings.default.json`.

Commands report their current stage, progress, and completion summaries to stderr. Progress is printed as plain `5% ready`, `10% ready`, and subsequent 5% milestone lines in both interactive and redirected output. Preparation reports sample-date and typing matrix construction separately from location-contact matrix construction. Correlation reports typing-matrix construction, location-matrix construction, and correlation as separate stages. Preparation summaries include removed rows and matrix counts, while correlation and threshold summaries include pair and distance counts.

## Quick start

Run these commands from the Zetoro repository root:

```sh
bun zetoro preparation cgmlst.tsv locations.tsv output/preparation
bun zetoro correlation output/preparation output/correlation
bun zetoro threshold output/correlation output/thresholds
```

To run all three steps from the original TSV inputs, use the combined command:

```sh
bun zetoro cgmlst.tsv location.tsv output-folder
bun zetoro cgmlst.tsv location.tsv output.zip
```

It writes each step's files into `output-folder/1.preparation/`, `output-folder/2.correlation/`, and `output-folder/3.thresholds/`. When the output argument ends with `.zip`, those same three folders and their files are stored inside the archive. The combined command accepts all options documented for the three individual commands below; option defaults and validation are the same. Use `--help` to list them together.

## Output formats

Chart files are opt-in: without `--svg`, `--png`, or `--pdf`, no chart files are written. These options are independent: bare flags export standard charts, while `--svg=100,500,all`, `--png=100,500,all`, or `--pdf=100,500,all` export only those ranged variants. Numeric limits render the x-axis from 0 through that distance; `all` uses the largest distance present in each chart's source data. Ranged files are named with the limit before the extension, such as `correlation.100.svg`, `typing.histogram.all.png`, and `correlation.500.pdf`. PDF pages match the SVG's physical dimensions. Add `--png-tables` independently to create PNG previews of selected tables: the first 31 data rows of `correlation.tsv` and all rows of `xMED.tsv` and `MEDxMAD.tsv`. Full pair results are always exported in Correlation: `pairs.full.json` includes pairs before `s-gap`, and `pairs.sgap.json` includes pairs after `s-gap`. Each file groups pairs first by minimum cgMLST distance, then by `none` or the smallest qualifying c-hop value (`0` is direct contact; `1` is one intermediary, and so on). Each group contains two-ID arrays such as `["pat1", "pat2"]`; `none` means no qualifying contact path was found within the configured c-hop limit and typing tolerance. Empty distance bins and hop groups are included. Use `--save-pair-results=N` to add shortened variants `pairs.full.N.json` and `pairs.sgap.N.json`, containing distance bins 0 through N inclusive. In individual correlation exports pair files are under `correlation/`; in combined exports they are under `2.correlation/`. Thresholds does not export pair files. Pair values do not encode contact days, and `s-min` does not filter these exports. The JSON uses tab indentation. The threshold TSVs and their PNG previews use the web app's metrics-as-rows orientation. The table previews are `correlation.table.png`, `xMED.png`, and `MEDxMAD.png` beside their TSVs; `correlation.table.png` is separate from the correlation chart's `correlation.png`. Intermediate SVGs are not included. PNG rendering uses the locally bundled resvg assets and works offline.

## UKM datasets

Run a UKM pipeline for the local coli, MRSA, or VRE input list:

```sh
bun zetoro ukm
bun zetoro ukm coli
bun zetoro ukm mrsa
bun zetoro ukm vre
```

`bun zetoro ukm` runs all three germs in sequence and forwards the same options to each. For example, `bun zetoro ukm --row-filter=85 --s-gap=180 --s-min=10` applies those settings to all three runs.

By default, the UKM command runs the combined pipeline and writes folders under `cli/_output/`, one per dataset. Pass `--zip` to write a ZIP instead, such as `cli/_output/coli.zip`. Pass `--1` to select combined mode explicitly. Pass `--3` to run each step separately; it writes step folders under `cli/_output/<dataset>/` by default, or three ZIPs there when `--zip` is supplied. The UKM command resolves relative paths in forwarded options from `cli/`. Pipeline options are forwarded to the selected command; in three-step mode, the same options are sent to all three steps, and each step applies only its own options:

```sh
bun zetoro ukm coli
bun zetoro ukm coli --1 --row-filter=85 --s-gap=180 --s-min=10
bun zetoro ukm coli --3 --row-filter=85 --s-gap=180 --s-min=10
bun zetoro ukm coli --row-filter=85 --s-gap=180 --s-min=10
```

Use only one mode flag; `--1` and `--3` together are rejected. The mode flags work with all dataset selections.

## Parameter sweeps

Run `bun parameter-sweep` to evaluate settings across the UKM datasets. See the [parameter sweep guide](parameter-sweep.md) for dataset selection, sweep axes, caching, and outputs.

## Configuration and inputs

Use `--configuration` to merge a custom JSON file over the bundled defaults. Paths are resolved from the current working directory, and explicit command-line settings take precedence:

```sh
bun zetoro cgmlst.tsv location.tsv output-folder --configuration=path/to/config.json
bun zetoro --configuration path/to/config.json cgmlst.tsv location.tsv output-folder --s-gap 180
```

Correlation and threshold also accept published dataset keywords. Each step uses its corresponding ZIP archive:

```sh
bun zetoro correlation ukm.coli output/correlation
bun zetoro correlation ukm.mrsa output/correlation
bun zetoro correlation ukm.vre output/correlation

bun zetoro threshold ukm.coli output/thresholds
bun zetoro threshold ukm.mrsa output/thresholds
bun zetoro threshold ukm.vre output/thresholds
```

The keywords map to `_data/{coli,mrsa,vre}/1.preparation.zip` for correlation and `_data/{coli,mrsa,vre}/2.correlation.zip` for thresholds. File inputs may be ZIP bundles, legacy combined TSV bundles, or folders containing one TSV file per table. Folder inputs are useful for chaining CLI steps. Published paths are resolved relative to the CLI files; other paths are resolved from the current working directory.

The commands accept optional settings flags. Flags may be written as `--name value` or `--name=value`. Use `--help` with any command for its usage summary.

For example, correlation accepts `--s-gap=180` or `--s-gap 180`, and `--c-loc clinic,ward`.

## Preparation

```sh
bun zetoro preparation <typing.tsv> <locations.tsv> <output-folder|output.zip> [options]
```

Preparation outputs include `parameters.tsv` and `statistics.tsv` alongside the seven preparation tables, plus `typing.histogram.tsv` and optional `typing.histogram.svg` (`typing.histogram.png` with `--png`). This histogram counts sample pairs in `typing.matrix.tsv` after all preparation filters and before the correlation `s-gap` rule. Folder and ZIP outputs use the same matrix filenames: `typing.matrix.tsv`, `typing.date.matrix.tsv`, `clinic.matrix.tsv`, `ward.matrix.tsv`, and `room.matrix.tsv`; the other preparation table names remain unchanged. Statistics include input/output counts, per-filter deletion counts for typing rows and columns and location rows, shared-patient and retained-allele counts, all calculated matrix pair counts, and matrix processing times in seconds. The `matrixProcessing_typings` time covers both typing and date matrices. `info.tsv` remains the source for organism name and schema length.

Use `--save-filtered-lists` to also write `typing.list.tsv` and `location.list.tsv` with rows remaining after all filters and pseudonymization, before distance calculation. This option works with both folder and ZIP outputs.

Use a nonnegative integer, `MISS`, or `FAIL` in every allele cell. `MISS` means the locus was not detected. `FAIL` means the locus was detected, but the result did not meet the criteria for an allele call.

| Option | Default | Description |
| --- | --- | --- |
| `--from DATE` | `2016-01-01` | First included date (`YYYY-MM-DD`). |
| `--till DATE` | `2024-01-01` | Last included date (`YYYY-MM-DD`). |
| `--date-required` / `--no-date-required` | on | Require valid sample and stay dates. |
| `--row-filter N` | `90` | Minimum decoded allele calls per sample, percent (0–100). |
| `--column-filter N` | `0` | Minimum decoded calls per allele column, percent (0–100). |
| `--distance-count=CALL-MISS,CALL-FAIL,MISS-MISS,MISS-FAIL,FAIL-FAIL` | none | Set listed marker combinations to weight 1 in typing distances. CALL is a numbered allele call. CALL–CALL mismatches always count as 1. |
| `--call-miss N` | `0` | Weight for CALL–MISS loci. |
| `--call-fail N` | `0` | Weight for CALL–FAIL loci. |
| `--miss-fail N` | `0` | Weight for MISS–FAIL loci. |
| `--miss-miss N` | `0` | Weight for MISS–MISS loci. |
| `--fail-fail N` | `0` | Weight for FAIL–FAIL loci. |
| `--clinic-required` / `--no-clinic-required` | on | Require clinic values in location rows. |
| `--ward-required` / `--no-ward-required` | on | Require ward values in location rows. |
| `--room-required` / `--no-room-required` | off | Require room values in location rows. |
| `--pseudonymize` / `--no-pseudonymize` | on | Replace identifiers with consistent random pseudonyms. |
| `--save-filtered-lists` | off | Save filtered typing and location records before distance calculation. |
| `--germ-name NAME` | `unknown germ` | Organism name stored in the preparation tables. |
| `--png[=DISTANCES]` | off | Export standard PNG charts, or only ranged PNGs when limits such as `100,500,all` are provided. |
| `--png-tables` | off | Export PNG previews of selected TSV tables (no table previews are emitted during preparation). |
| `--svg[=DISTANCES]` | off | Export standard SVG charts, or only ranged SVGs when limits such as `100,500,all` are provided. |
| `--pdf[=DISTANCES]` | off | Export standard PDF charts, or only ranged PDFs when limits such as `100,500,all` are provided. |

Weights may be nonnegative decimals. The distance is the sum of weighted locus differences, rounded to the nearest integer once per sample pair before it is written to the typing matrix. `distance-count` sets a listed combination to weight 1 unless that combination's weight flag is supplied; the explicit weight takes precedence, including 0. For example, `--call-miss=0.5 --call-fail=0.3` weights those combinations fractionally.

For example, count CALL–FAIL and CALL–MISS pairs with `--distance-count=CALL-FAIL,CALL-MISS`.

## Correlation

```sh
bun zetoro correlation <preparation.zip|preparation.tsv|preparation-folder> <output-folder|output.zip> [options]
```

Correlation outputs contain `correlation.tsv`, `typing.histogram.tsv`, `typing.matrix.tsv`, `location.matrix.tsv`, `parameters.tsv`, `statistics.tsv`, `pairs.full.json`, and `pairs.sgap.json`; chart files are optional. `pairs.full.json` contains distinct patient pairs before the date-gap rule; `pairs.sgap.json` contains pairs after it. The typing matrix contains patient-pair typing distances after the date-gap rule (`s-gap = 0` disables that restriction); the location matrix merges selected location levels by their maximum day value, retaining cells only when the value is strictly greater than `c-gap`. The typing histogram counts those distinct patient pairs after `s-gap` for every distance bin, including bins outside the default chart range. Statistics include sample-pair scan totals, matched and compared patient-pair counts, contact counts, organism, schema length, maximum distance, and distance-bin counts.

| Option | Default | Description |
| --- | --- | --- |
| `--s-gap N` | `365` | Maximum sample collection date gap in days (0–9999). |
| `--c-loc LIST` | `clinic,ward,room` | Comma-separated levels from `clinic`, `ward`, and `room`. |
| `--c-gap N` | `-7` | Minimum shared-location contact value in days (-100–100). |
| `--c-hop N` | `2` | Maximum intermediary count in a contact chain (0–3). |
| `--t-tol N` | `5` | Allowed typing-distance deviation for indirect paths (0–50). |
| `--png[=DISTANCES]` | off | Export standard PNG charts, or only ranged PNGs when limits such as `100,500,all` are provided. |
| `--png-tables` | off | Export a PNG preview of the first 31 data rows of `correlation.tsv` (including distance 30). |
| `--svg[=DISTANCES]` | off | Export standard SVG charts, or only ranged SVGs when limits such as `100,500,all` are provided. |
| `--pdf[=DISTANCES]` | off | Export standard PDF charts, or only ranged PDFs when limits such as `100,500,all` are provided. |

## Thresholds

```sh
bun zetoro threshold <correlation.zip|correlation.tsv|correlation-folder> <output-folder|output.zip> [options]
```

Threshold outputs contain `xMED.tsv`, `MEDxMAD.tsv`, `parameters.tsv`, and `statistics.tsv`; chart files are optional. They contain threshold findings only; correlation tables and charts remain in the correlation output. Parameter and statistics files are key/value TSV tables. Statistics include eligible and total distance-bin counts, overall threshold values, and each hop series’ median, MAD, cutoffs, and inferred threshold distances.

| Option | Default | Description |
| --- | --- | --- |
| `--s-min N` | `20` | Minimum sample pairs required for a distance bin (0–99). |
| `--f-med N` | `3` | Multiplier for the median connectivity cutoff (0–99). |
| `--f-mad N` | `7` | Multiplier for the median plus MAD cutoff (0–99). |
| `--png[=DISTANCES]` | off | Export standard PNG charts, or only ranged PNGs when limits such as `100,500,all` are provided. |
| `--png-tables` | off | Export PNG previews of `xMED.tsv` and `MEDxMAD.tsv`. |
| `--svg[=DISTANCES]` | off | Export standard SVG charts, or only ranged SVGs when limits such as `100,500,all` are provided. |
| `--pdf[=DISTANCES]` | off | Export standard PDF charts, or only ranged PDFs when limits such as `100,500,all` are provided. |

Parameter keys use kebab-case in configuration files, CLI flags, and parameter metadata. Results created with older camelCase or underscore parameter keys must be regenerated before import.
