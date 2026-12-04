# Parameter sweep

Run these commands from the Zetoro repository root. See the [CLI guide](README.md) for the individual pipeline commands and their options.

Run the bounded parameter sweep across all three UKM datasets (or select one with `--dataset=coli`, `--dataset=mrsa`, or `--dataset=vre`):

```sh
bun parameter-sweep
bun parameter-sweep --dataset=coli --output=cli/_output/coli-sweep
```

With default settings, the runner evaluates 32 `column-filter`/`call-miss`/`call-fail` combinations per dataset and 72 `s-min`/`f-med`/`f-mad` combinations for each resulting correlation. It accepts UKM preparation, correlation, and threshold settings as sweep axes. Supplied values replace that setting's sweep values; omitted settings keep the normal configuration default, except for the existing default sweep axes. Dataset and output controls remain single-value options. UKM mode and chart/table/pair-export options are not swept.

The runner caches reusable work beneath each dataset's `cache/` folder in parameter-named directories, so interrupted sweeps can resume and downstream variants can share preparation artifacts. Generated cache tables are stored in ZIP archives containing their TSVs. Filtered lists, location and typing matrices, reusable `typing.sgap_<value>.tsv` and `contacts.cgap_<value>__cloc_<levels>.tsv` tables, and each variant's `correlation.tsv` use individual `.tsv.zip` files. Each correlation variant also contains one `thresholds.zip` with all threshold tables, named `smin_<value>__fmed_<value>.tsv` (`xMED`) and `smin_<value>__fmad_<value>.tsv` (`MEDxMAD`). A threshold setting is reused only when both corresponding tables inside `thresholds.zip` are readable. After each germ's sweep, `<germ>/thresholds.tsv.zip` contains `thresholds.tsv`, which summarizes every cached fmed/fmad pairing with all calculation parameters and a `threshold` column containing hop-ordered values where xMED and MEDxMAD agree (`?` otherwise). When summaries for coli, MRSA, and VRE are available, the runner also writes a root-level `thresholds.tsv` containing every shared combination whose valid thresholds agree between fmed and fmad and remain constant across hops within each germ, ordered by the total threshold sum ascending. Its first columns are `threshold_coli`, `threshold_mrsa`, and `threshold_vre`. Cache contents remain ZIP-only, with no JSON summaries, checkpoints, manifests, or metadata sidecars. Source TSV inputs outside the output directory are unchanged. Agreement between xMED and MEDxMAD is a consistency signal, not validation against known transmission labels.

For every row in the joint root `thresholds.tsv`, the runner renders one threshold chart per germ from the cached correlation table. PNGs are stored beside `correlation.tsv.zip` in that parameter variant's cache folder, named `threshold__smin_<value>__fmed_<value>__fmad_<value>.png`. Existing sweeps refresh these charts after rebuilding the joint summary.

The runner also writes a separate root-level `thresholds.min27.tsv`. It keeps only joint combinations with at least 27 populated bins among distances 0–29 in each germ after applying `s-min`; a bin must have at least one pair and its pair count must meet `s-min`. The unfiltered `thresholds.tsv` remains unchanged.

The runner additionally writes `thresholds.min9.tsv`, retaining only combinations with at least 9 populated bins among distances 0–9 in each germ after applying `s-min`. A bin must contain at least one typed pair and meet the `s-min` pair-count requirement; `c_hop` counts do not determine eligibility. Both filtered files preserve the columns and ranking from `thresholds.tsv`.

Override one or more calculation axes with pipe-separated values to refine or broaden a run. Quote values containing `|` so the shell passes them as one argument. Existing comma-separated numeric lists remain supported. For example:

```sh
bun parameter-sweep --column-filter='80|90|95' --call-miss='0.3|0.4|0.5' --call-fail='0.2|0.3|0.4' --miss-fail='0|0.3|0.5|1.0' --s-min='10|15|20' --f-med='2|3|4' --f-mad='6|7|8'
bun parameter-sweep --row-filter='80|90' --date-required='true|false' --c-loc='clinic,ward|clinic' --c-gap='-7|-3'
```

Calculation options may use the pipeline spelling (such as `--column-filter`) or the existing sweep aliases (such as `--column-filters`), with `--name=value` or `--name value` syntax. Boolean axes accept `true|false`, `--name`, and `--no-name`. List-valued settings such as `c-loc` and `distance-count` use commas within one variant and pipes between variants. Unknown options and invalid values are rejected. The number of runs is the product of all active preparation/correlation and threshold axis lengths; the runner evaluates the expanded grid using those settings.

