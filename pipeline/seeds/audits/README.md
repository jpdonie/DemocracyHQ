# Readers' audits

Each `.json` file in this folder is one audit exported by the site's audit page (`#/evaluation/audit`): a random
sample of the cases a rule selected, or of the issue tags a rule assigned, with one reader's answer for each item.
`dhq/evaluation.py` summarises the files on every release, and the Evaluation page publishes each under the name its
reader gave.

To add an audit, put the exported file here unchanged and open a pull request. Only these fields are read: `schema`
(`dhq-audit-1`), `task`, `release`, `seed`, `population`, `annotator.name`, `annotator.role`, `finishedAt` and, for
each item, `id` and `answer`. A file that does not have this shape is left out and named in the pipeline's log.

A maintainer who adds a file confirms that the person named in it exists, made the audit and agreed to be named.
Nothing checks that for them.

Two audits of the same question that share at least ten items are compared (share answered alike, Cohen's kappa).
Readers who keep the same seed on the same data release judge the same items.
