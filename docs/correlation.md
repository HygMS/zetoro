# Correlation

Correlation reports the percentage of patient pairs linked under the selected contact rules at each genetic distance. Choose a prepared study dataset, the browser-saved Preparation result, a matrices ZIP, or a legacy combined TSV bundle, then run Correlation.

## Contact rules

- **Sample day gap:** The default is 365 days, including samples exactly 365 days apart. Enter 0 to disregard collection dates. When multiple sample pairs qualify for two patients, their smallest genetic distance is used.
- **Contact location level:** A direct link requires a qualifying stay at any selected level. Clinic, Ward, and Room are selected by default, so a shared clinic alone can suffice. Select only Room to require a shared room.
- **Contact day gap:** The default, −7, allows overlap or a gap shorter than seven days; a gap of exactly seven days does not qualify. Zero requires overlap, while a positive value such as 2 requires more than two days of overlap.
- **Intermediary patients:** Zero requires a direct link. One also permits a path through one patient, subject to typing tolerance. The default allows up to two intermediaries; the maximum is three.
- **Typing tolerance:** For an indirect path, the sum of genetic distances along the path may exceed the endpoint distance by at most this tolerance. For example, distances 3 and 4 between endpoints at distance 5 require tolerance 2. The default is 5 alleles. Direct links use the location and time rules alone.

The histogram counts each patient pair once at its smallest eligible sample-pair distance. The connectivity chart shows the percentage linked at each distance. Continue to Thresholds with the browser-saved result or download the correlation ZIP.
