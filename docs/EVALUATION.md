# Evaluation

How DemocracyHQ measures what it holds and what its rules get right. The site
shows the results at `#/evaluation`; this page says how they are made and what
they cannot show. The code is `pipeline/dhq/evaluation.py`, and the figures are
in `public/data/evaluation.json`, rebuilt with every data release.

Two questions are kept apart, because they need different evidence:

| Question | Evidence | Where |
| --- | --- | --- |
| How much of the election litigation is here? (completeness, recall) | Lists of election cases that other people compiled | `pipeline/seeds/reference/` |
| Is what the rules selected and labelled right? (correctness, precision) | A person reading a random sample of the output | `pipeline/seeds/audits/` |

A comparison of lists cannot answer the second question, and an audit of what
was selected cannot answer the first.

## Completeness against outside lists

Three lists are compared (`REFERENCES` in `dhq/evaluation.py`; provenance of each
file in `pipeline/seeds/reference/README.md`):

1. **Federal Judicial Center, Integrated Database.** Every civil case of the
   district courts under the nature of suit 441, Civil Rights: Voting, from
   January 2024 to June 2026. A census of the courts' own label.
2. **State Democracy Research Initiative (Seifter and Sopko), federal filings of
   2024.** Lawsuits that researchers judged election-related, whatever the
   clerk's label.
3. **Democracy Docket, federal district court cases of 2024 and 2025.** The
   lawsuits a tracker's staff follow. The publisher takes a side in this
   litigation; only its list of cases is used, none of its labels or outcomes.
   A docket id was recorded only where exactly one civil docket of the court and
   year carries the title, so ambiguous titles count as not located.

The lists disagree about what an election case is, and that is the point of
using three. The district court dockets are selected by the clerk's label (rule
`docket-select-2`), so the first list measures how much of that label reaches
the RECAP Archive and this site. The other two measure what the label leaves
out: election cases filed as "440 Civil Rights: Other", under the
Administrative Procedure Act, or as challenges to a state statute.

### Matching

A listed case counts as published only on an exact match (rule
`eval-recall-1`): the same court, year and sequence number of the docket number
(first list), or the same docket id in the RECAP Archive (the other two). Titles
are not compared at that point. Two cases against the same board of elections
often differ in one name, and a fuzzy match on titles produced both false hits
and false misses when it was tried.

The second and third lists give titles, not docket numbers. Each title was
looked up in the archive once, by a program, and the id of the docket found was
recorded with the date. This lookup is the weakest step. It is stated beside
each figure, and a wrong row can be corrected in the file.

The Integrated Database has a record for each time a case is opened or reopened.
The unit here is the docket: a docket with several records in the period is
counted once, by its earliest record.

### What is published

For each list: the cases listed, the cases found, the share with its interval,
the steps at which cases drop out (not in the archive; in the archive under
another label; for the two lists that give titles, the share of the cases
located that the clerk filed under 441 at all, which shows how much of the gap
the label alone explains), the share by year or by issue category, and every case not found
with the reason a program can give for it.

### The interval

Every share has a Wilson score interval at 95 percent. It describes sampling
error only: how far the share could move if the listed cases were a random draw
from the cases such a list would hold. It does not cover a case on nobody's
list, an error in a list or an error in the lookup. For the first list, which
is a census, it is best read as a measure of how much the figure can move from
one period to the next.

## Correctness: readers' audits

The audit page (`#/evaluation/audit`) asks one of two questions about a random
sample (rule `eval-audit-1`):

- **Is it an election case?** Drawn from the cases a rule selected in the courts
  of appeals, the district courts and the state courts. The Supreme Court
  dockets are left out, because a maintainer lists them by hand.
- **Does the issue tag fit?** Drawn from every issue tag a keyword rule assigned
  to a case or a measure.

The answers are yes, no, and cannot tell from the record. The share confirmed is
yes out of yes and no.

**The sample.** A simple random sample without replacement, drawn in the browser:
the ids of the population are sorted, shuffled by a generator (mulberry32) seeded
with a hash (xmur3) of the question and the seed the reader chose, and the first
20, 50 or 100 are taken (`src/lib/audit.ts`). The same seed on the same release
draws the same items. A larger sample of a seed begins with the smaller one.

**The file.** The page exports the ids, the answers, the seed, the release and
the name the reader gave. Nothing is sent anywhere by the page. A maintainer adds
the file to `pipeline/seeds/audits/`, and the next release publishes its counts.

**Agreement.** Two audits of the same question that share at least ten items are
compared: the share of items answered alike, and Cohen's kappa.

### Limits of an audit

- It covers only what a rule selected. It cannot find what a rule missed.
- The reader knows that every item was selected, which can pull answers towards
  "yes". A sample that mixes in rejected candidates would remove that; the
  rejected candidates are not published, so the page cannot draw them.
- A reader judges from the passage shown and the source. For a district court
  docket the record carries no passage, only the clerk's label, so the reader
  has to open the docket.
- A maintainer who adds a file vouches that its reader exists and agreed to be
  named. Nothing verifies that.
- **No audit has been recorded yet.** Until one is, the site publishes no figure
  for the correctness of its rules, and says so.

## What neither measures

- **State courts.** Their cases are published only where CourtListener holds a
  decision. No outside list has been matched to them.
- **Legislation.** No outside list of election bills has been compared.
- **The Supreme Court dockets and the courts of appeals** are not compared with
  a list either.
- **The outcome of a case, the effect of a bill, or any legal conclusion.** The
  site does not state them, so there is nothing to score.

## Running it

```
cd pipeline
python -m tools.evaluate --print   # the evaluation of the published data, printed
python -m tools.evaluate           # written to public/data/evaluation.json
python -m pytest -q tests/test_evaluation.py
```

`scripts/validate-data.mjs` works every share out again from its counts and
checks that the cases found and not found add up to each list. A release whose
evaluation does not add up is not published.
