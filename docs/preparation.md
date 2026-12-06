# Preparation

Prepare two tab-separated files with column names on the first line. Use the same `patientID` in both files; patients may have multiple samples and stays.

## Typing data

Use one organism and cgMLST typing scheme per file, with one row per sample. Include a unique `sequenceID`, `patientID`, `sampleDate` in `YYYY-MM-DD` format, and one column per allele position. Every other column is interpreted as an allele position, so omit comments and other metadata. Allele cells contain a nonnegative integer, `MISS` (locus not detected), or `FAIL` (detected but did not meet allele-call criteria).

| sequenceID | patientID | sampleDate | allele_A | allele_B | allele_C |
| --- | --- | --- | --- | --- | --- |
| seq001 | pat001 | 2023-03-01 | 12 | 4 | 8 |
| seq002 | pat002 | 2023-03-04 | 12 | 7 | MISS |

## Patient stays

Use one row per stay at a location, with a unique `locationID`, `patientID`, `from`, `till`, `clinic`, `ward`, and `room`. Dates use `YYYY-MM-DD`. Add a new row when a patient moves. Clinic and ward values are required by default; room cells may be blank.

| locationID | patientID | from | till | clinic | ward | room |
| --- | --- | --- | --- | --- | --- | --- |
| loc001 | pat001 | 2023-02-28 | 2023-03-03 | Clinic A | Ward 2 | Room 14 |
| loc002 | pat002 | 2023-03-02 | 2023-03-06 | Clinic A | Ward 2 | Room 15 |

## Filters and preparation

- **Dates:** The preset window is 1 January 2016 through 1 January 2024, inclusive. Each stay must fit entirely inside it. Date Checks removes missing, invalid, and year-4000 placeholder dates.
- **Typing:** Sample completeness defaults to 90% numbered calls; allele-position completeness defaults to 0%. Differences between numbered calls always count. The five combinations involving `MISS` or `FAIL` count only when selected, and all start unchecked. For example, 12 versus `MISS` contributes zero by default, or one when CALL–MISS is selected.
- **Locations:** A stay missing any required location value is excluded at every contact level. Leave Room optional to retain stays without room values; the Correlation settings separately determine which retained locations establish links.
- **Privacy:** Pseudonymization consistently replaces identifiers but leaves dates unchanged during processing. Treat exports as potentially sensitive.

Choose both files, check the date window and filters, and select **Prepare data**. Review the counts, then continue to Correlation using the result saved in the browser or download the matrices ZIP. If no shared patient records remain, check matching IDs and whether the filters removed them.

The fictional example can be started from Preparation. With default settings, all 100 samples and 113 stays pass; the resulting joint threshold is 7 alleles.
