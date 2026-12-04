# Library guide

For test commands and other project documentation, see the [project README](../README.md). Vendored PDF dependencies and font provenance are documented in [external/README.md](external/README.md).

## What the library does

The library turns typing and location TSV data into patient-pair contact summaries and estimated thresholds. Its main flow has three stages:

1. **Prepare the input** (`preparation/pipeline.js`): the shared pipeline validates and filters typing and location records, keeps patients present in both datasets, optionally pseudonymizes identifiers, calculates sample-date and typing distances, then calculates location-contact distances. Browser and CLI adapters use this same step order and report the two matrix calculations as separate progress stages.
2. **Correlate typing and contact** (`correlation/engine.js`): match sample pairs to distinct patients, apply the sample-date gap limit, and compare typing distances with direct or indirect contact paths through selected location levels. Results count patient pairs by typing distance and contact-path hop.
3. **Estimate thresholds** (`thresholds/engine.js`): exclude distance bins below the minimum pair count, calculate cumulative contact percentages by hop, and estimate cutoffs using median-based and median-absolute-deviation methods.

## Main functions and helpers

- `parseTSV` and `parseTSVStream` read headered TSV text or stream a `File`/`Blob` into records. `filterPreparationData` validates and filters the typing and location records.
- `pseudonymizePreparationData` consistently replaces identifiers when enabled. `calculatePreparationMatrices` builds the date, typing, and location matrices; `serializePreparationTableFiles` writes one TSV string per table.
- `calculateCorrelation` creates the correlation summary and histogram from prepared tables and correlation settings.
- `calculateThresholds` reads correlation tables and threshold settings, then returns threshold estimates and chart data.
- `tables/tables.js` parses legacy TSV bundles and ZIP archives containing one `<table>.tsv` file per table, validates the tables, and provides shared cell and serialization helpers.
- `preparation/progress.js` provides the common rate-limited worker progress ticker. Browser-local persistence and legacy-storage migration live in `../web/lib/indexeddb.js`.

The browser adapters in `../web/lib/` coordinate these functions with the browser UI, report progress, and load or save individual table TSVs in the `preparation` and `correlation` object stores of the `zetoro` IndexedDB database. The calculation functions can also be imported and used directly in tests.

`workflows/index.js` is the shared application layer used by both the browser workers and CLI commands. It owns source normalization, stage validation, calculations, chart requests, and the canonical table/archive files. The browser supplies File/Blob, IndexedDB, and chart-worker adapters; the CLI supplies file-system and terminal-progress adapters. Outputs for the same stage and settings use the same files and content in both interfaces.

Shared chart option builders and SVG rendering live in `charts/`. The browser chart worker and client live in `../web/lib/`, and CLI table rendering lives in `../cli/lib/`.

## Boundaries and contracts

- `preparation/tsv.js` parses raw input; filtering, pseudonymization, typing matrices, location matrices, and serialization have separate modules. `preparation/matrices.js` retains the established calculation and serialization exports. `pseudonymizePreparationData` mutates the supplied typing and location rows in place when enabled and returns the same data object; disabled pseudonymization leaves the rows unchanged. Treat the filtered rows returned by preparation as owned by that workflow.
- `correlation/intermediates.js` builds and restores typing and location intermediates; `paths.js` evaluates contact paths and `serialization.js` formats pair outputs. `correlation/engine.js` retains the public calculation and intermediate exports, including those used by the parameter sweep.
- `tables/tables.js` handles TSV bundles, per-table files, ZIP archives, canonical preparation names, and legacy names. `tables/table-values.js` contains table access, serialization, validation and histogram helpers. Archives contain flat TSV files and may include SVG charts; parsing also accepts the existing legacy TSV bundles and preparation aliases.
- The three workflow functions in `workflows/index.js` accept stage inputs, settings, optional callbacks, and optional renderer adapters. Preparation accepts typing and location row arrays; correlation accepts preparation table files or a supported bundle; thresholds accepts correlation tables or a supported bundle. Results include `result`, artifact `files`, `charts`, and an `archive`; preparation and correlation also expose `storedFiles`, and preparation exposes `filteredLists`. Correlation accepts restored intermediates and optional pair-output controls.
- Renderer adapters are async `histogram(options)` and `correlation(options)` functions returning SVG strings. Without an adapter, workflows load the shared renderer. `onProgress` receives stage events with `type` (`stage-start`, `stage-progress`, or `stage-complete`), `stage`, and stage-specific details; workers add their own step metadata. Other workflow callbacks signal source loading, calculation completion, chart readiness, or result generation as applicable.
- Worker entry points, the IndexedDB adapter, and the chart worker client live in `../web/lib/`.
