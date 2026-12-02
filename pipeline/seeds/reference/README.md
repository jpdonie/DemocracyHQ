# Reference lists

Lists of election cases that other people compiled. `dhq/evaluation.py` compares each with the cases about to be
published, on every release, and the site shows the result on its Evaluation page. Nothing here is published as a
record of this site: a listed case appears on the site only as a line in the table of cases not found.

Each row holds only what identifies a case (a title as the list gives it, a court, a date, a docket number or a
docket id). No label, outcome or description of a list is copied.

| File | List | How a row is matched |
|---|---|---|
| `fjc_idb_nos441_2024_2026h1.csv` | Federal Judicial Center, Integrated Database, civil cases: every record with nature of suit 441 and a filing date from 2024-01-01 to 2026-06-30. Columns are the database's own (`DISTRICT`, `OFFICE`, `DOCKET`, `FILEDATE`, `ORIGIN`, `PLT`, `DEF`, `TERMDATE`, `DISP`, `TAPEYEAR`). A work of the U.S. Government. Read on 2026-11-23. | Court (`DISTRICT`, translated by `FJC_DISTRICTS`), two-digit year and sequence number of `DOCKET`. The database has one record for each opening or reopening of a case; a docket is counted once, by its earliest record. |
| `sdri_2024_federal.csv` | Miriam Seifter and Adam Sopko, *Election-Litigation Data: 2018, 2020, 2022, 2024 State and Federal Court Filings*, State Democracy Research Initiative, University of Wisconsin Law School: the federal filings of 2024, with the survey's issue category. Read on 2026-11-23. | `cl_docket_id`: the docket found for the case in the RECAP Archive by a search for its title, court and filing date on 2026-11-23, with the nature of suit the archive showed then. Empty when no docket was found. |
| `democracy_docket_2024_2025.csv` | Democracy Docket, case database: the cases of 2024 and 2025 that the database places in a federal district court. Read on 2026-12-02. | `cl_docket_id`: the docket found for the case in the RECAP Archive by a search for its title in that court, recorded only when exactly one civil docket of that court and year carries the title. Empty when none or more than one does. |

## The lookups

The two lists that give titles were looked up in the RECAP Archive once, by a program. That lookup is the weakest step
of the comparison and is stated on the site beside each figure: a case recorded here as not located may be in the
archive under a title the search did not match, and a docket id recorded here may be the id of another case between
the same parties. A row can be corrected by hand; the next release then measures with the corrected row.

A nature of suit recorded here is what the archive showed on the day of the lookup. Courts change it, and the archive
learns of it later, so a case recorded under 440 may be published today because it has since been given 441. The
comparison goes by the docket id alone; the recorded nature of suit only explains a case that is not published.

## Adding a list

Add the file, add an entry to `REFERENCES` in `dhq/evaluation.py` (who compiled the list, what it holds, who decides
what is on it, how its rows are matched and what the figure cannot show), and run `python -m tools.evaluate --print`
from `pipeline/`. `pipeline/tests/test_evaluation.py` checks that every list adds up.

## Corrections by hand

| Date | List | Row | Correction |
|---|---|---|---|
| 2026-12-02 | `sdri_2024_federal.csv` | United States v. Alabama (2024) | The lookup had recorded RECAP docket 69179077, which is *Mitchell v. State of Alabama* (S.D. Ala. 1:24-cv-00344), another case. The id was removed; the case now counts as not located. Found when every located case filed under a label other than 441 in both title lists (86 rows) was compared with the case name of its docket; the other 85 named the listed case. One docket (Palo Pinto County Conservatives v. Long) no longer resolves in the archive and was left as recorded. |
