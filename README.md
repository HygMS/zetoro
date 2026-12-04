# Zetoro

Zetoro compares bacterial typing profiles with patient stays to estimate the genetic distances at which recorded contact is elevated. Open the [web app](web/index.html) through a web server. To run locally, change into the `zetoro` repository directory, serve it with `python3 -m http.server 8000` and open [Zetoro in your browser](http://localhost:8000/web/).

## Try the workflow

- **Run the fictional example.** In Preparation, choose **Use fictional data and start Preparation**, or download the [typing TSV](_data/_pre/demo/typing.tsv) and [stays TSV](_data/_pre/demo/stays.tsv) and select them yourself. The compact on-page tables illustrate the format. With the defaults, all 100 samples and 113 stays pass. Continue to Step 2 to compare 4,950 patient pairs at distances up to 30 alleles. Follow P1–P4 through emergency observation, acute medicine, and geriatric rehabilitation: P1 and P3 link through one intermediary at distance 2, and P1 and P4 through two at distance 3. With up to two intermediaries, about 58% of pairs link at distances 0 and 1, falling to 18% at distance 7 and below 6% across distances 10–30. Step 3 gives a joint threshold of **7 alleles** for this fictional cohort.
- **Reproduce a study result.** Choose “Reproduce the study results” on the Start page for the settings and expected outputs. Under those settings the joint threshold is 8 alleles for UKM MRSA and 3 for UKM MDR E. coli. UKM VRE has no agreed threshold.

The [Preparation guide](web/1.preparation/help.html) describes the file schemas and filters. The [Correlation guide](web/2.correlation/help.html) explains how a patient pair qualifies as linked, and the [Thresholds guide](web/3.thresholds/help.html) works through both estimates. The same workflows are available through the [command-line interface](cli/README.md).

## Documentation and development

- [CLI guide](cli/README.md): commands, options, inputs, and outputs.
- [Parameter sweep guide](cli/parameter-sweep.md): sweep axes, caching, and results.
- [Library guide](lib/README.md): architecture, workflows, and developer contracts.
- [Vendored dependencies](lib/external/README.md): PDF libraries, font provenance, and licenses.

Run tests from the `zetoro` directory with Bun:

```sh
bun test                         # Full suite, including integration tests
bun test tests/lib               # Self-contained library tests
bun run test:lib                 # Library and web library tests
bun run test:integration         # Published-dataset integration tests
```

Integration tests require the datasets in `_data`. Web tests use browser API fakes and do not require a browser or server.
