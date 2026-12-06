# Thresholds

Calculate thresholds from a prepared study dataset, a browser-saved Correlation result, or an uploaded correlation ZIP. This step uses the contact rules already applied in Correlation; rerun that step to change them.

## Estimates

Only distances with at least the minimum number of patient pairs contribute to the median and median absolute deviation (MAD) of connectivity percentages. The default minimum is 20, including distances with exactly 20 pairs. Each method scans eligible distances from smallest upward and returns the last eligible distance before connectivity first falls below its cutoff:

- **Baseline-relative cutoff:** median connectivity multiplied by the median factor, default 3.
- **Hampel cutoff:** median connectivity plus the MAD multiplied by the MAD factor, default 7. MAD is the median absolute deviation from the median.

The Münster study used these defaults. Lowering the minimum admits estimates based on fewer pairs; increasing a factor raises its cutoff when the relevant median or MAD is positive.

## Worked example

| Distance (alleles) | Patient pairs | Connectivity |
| --- | --- | --- |
| 0 | 100 | 30% |
| 1 | 100 | 25% |
| 2 | 5 | Skipped |
| 3 | 100 | 4% |
| 4 | 100 | 5% |
| 5 | 100 | 6% |

With a minimum of 20 pairs, the eligible distances have median connectivity 6% and MAD 2 percentage points. The baseline-relative cutoff is 3 × 6% = 18%; the Hampel cutoff is 6% + 7 × 2 percentage points = 20%. Connectivity first falls below both at distance 3. Distance 2 is skipped, so both thresholds are **1 allele**.

## Reading results

Each results table gives an estimate for every available intermediary setting. The joint threshold is shown when both methods agree at every available setting. An `x` means connectivity was already below the cutoff at the first eligible distance; zero is a valid threshold. If connectivity never falls below the cutoff, eligible distances show no boundary.

If no distance meets the minimum, consider lowering it and inspect the pair counts: small counts can cause large percentage changes. Thresholds can prioritize cases for investigation, but establishing transmission requires additional evidence. Estimates depend on the organism, data, and contact rules.
