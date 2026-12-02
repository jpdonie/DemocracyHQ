"""How much of the election litigation the release holds, measured against lists other people compiled, and what
readers found when they checked the rules' output by hand.

Two measurements, published together in ``evaluation.json`` with every release:

* **Completeness (recall).** Three outside lists of election cases are kept in ``pipeline/seeds/reference``. Each row
  names a case by something a program can compare exactly: the court and docket number (Federal Judicial Center) or
  the id of the docket in the RECAP Archive (the other two, looked up once; see ``README.md`` beside the files). On
  every release each list is compared with the cases about to be published. A case counts as found only on such an
  exact match; no title is compared.
* **Correctness of the rules (precision).** A reader's audit, exported by the site's audit page, is a file in
  ``pipeline/seeds/audits``. Each records, for a random sample drawn by a published seed, whether the reader agreed
  that a selected case is an election case or that an issue tag fits. The files are summarised here, and two audits
  that judged the same items are compared with each other.

Every proportion is published with its Wilson score interval at 95 percent. The interval describes sampling error
only. For the reference lists it answers "if these cases were a random draw of the cases such a list would hold";
it says nothing about cases that are on nobody's list.
"""

from __future__ import annotations

import csv
import logging
import math
import re
from pathlib import Path
from typing import Callable, Dict, Iterable, List, Optional

from .util import read_json

log = logging.getLogger("dhq.evaluation")

#: The published file.
FILE = "evaluation.json"
RECALL_RULE_ID = "eval-recall-1"
AUDIT_RULE_ID = "eval-audit-1"
AUDIT_SCHEMA = "dhq-audit-1"
#: The audit tasks the site offers: whether a selected case is an election case, and whether an issue tag fits.
AUDIT_TASKS = ("selection", "tags")
ANSWERS = ("yes", "no", "unsure")
#: Two audits are compared when they judged at least this many of the same items.
MIN_SHARED_ITEMS = 10
#: A committed audit file larger than this is not read.
MAX_AUDIT_ITEMS = 2000
Z_95 = 1.959963984540054

#: The district codes of the Federal Judicial Center's Integrated Database and the ids CourtListener gives the courts.
FJC_DISTRICTS: Dict[str, str] = {
    "00": "med", "01": "mad", "02": "nhd", "03": "rid", "04": "prd", "05": "ctd", "06": "nynd", "07": "nyed", "08": "nysd",
    "09": "nywd", "10": "vtd", "11": "ded", "12": "njd", "13": "paed", "14": "pamd", "15": "pawd", "16": "mdd", "17": "nced",
    "18": "ncmd", "19": "ncwd", "20": "scd", "22": "vaed", "23": "vawd", "24": "wvnd", "25": "wvsd", "26": "alnd", "27": "almd",
    "28": "alsd", "29": "flnd", "3A": "flmd", "3C": "flsd", "3E": "gand", "3G": "gamd", "3J": "gasd", "3L": "laed", "3N": "lamd",
    "36": "lawd", "37": "msnd", "38": "mssd", "39": "txnd", "40": "txed", "41": "txsd", "42": "txwd", "43": "kyed", "44": "kywd",
    "45": "mied", "46": "miwd", "47": "ohnd", "48": "ohsd", "49": "tned", "50": "tnmd", "51": "tnwd", "52": "ilnd", "53": "ilcd",
    "54": "ilsd", "55": "innd", "56": "insd", "57": "wied", "58": "wiwd", "60": "ared", "61": "arwd", "62": "iand", "63": "iasd",
    "64": "mnd", "65": "moed", "66": "mowd", "67": "ned", "68": "ndd", "69": "sdd", "7-": "akd", "70": "azd", "71": "cand",
    "72": "caed", "73": "cacd", "74": "casd", "75": "hid", "76": "idd", "77": "mtd", "78": "nvd", "79": "ord", "80": "waed",
    "81": "wawd", "82": "cod", "83": "ksd", "84": "nmd", "85": "oknd", "86": "oked", "87": "okwd", "88": "utd", "89": "wyd",
    "90": "dcd", "91": "vid", "93": "gud", "94": "nmid",
}
#: What the database's ORIGIN code says about how a case reached the docket.
FJC_ORIGINS: Dict[str, str] = {
    "1": "Original proceeding", "2": "Removed from a state court", "3": "Remanded from a court of appeals",
    "4": "Reinstated or reopened", "5": "Transferred from another district", "6": "Multidistrict litigation transfer",
    "7": "Appeal to a district judge", "8": "Second reopening", "9": "Third reopening", "10": "Fourth reopening",
    "11": "Fifth reopening", "12": "Sixth reopening", "13": "Multidistrict litigation, filed directly",
}
#: The first year the courts are read from (``cl_dockets.SINCE``). A docket numbered in an earlier year is older.
FIRST_YEAR = 2024

_DOCKET_NUMBER_RE = re.compile(r"(?:(\d{1,2}):)?(\d{2})-([a-z]{2})-0*(\d{1,6})", re.I)

MISSED_OLDER = "The docket was opened before 2024 and was reopened, remanded or transferred in the period. Dockets are read by the date they were opened, from January 1, 2024."
MISSED_NOT_LISTED = "The RECAP Archive does not list this docket under the nature of suit 441: it lacks the docket, or holds it without that label."
MISSED_NOT_LOCATED = "No docket for it was found in the RECAP Archive when the list was looked up."
MISSED_NOT_ASSIGNED = "No single docket could be assigned to it when the list was looked up: the search found no civil docket with this title in the court and year, or more than one."
MISSED_VOTING_LABEL = "The archive holds it as a voting case, but it is not among the published dockets: it was opened before 2024, or it has not been read yet."


def round4(value: float) -> float:
    """Rounded to four places, halves up, exactly as JavaScript's ``Math.round(value * 10000) / 10000`` does it: the
    data check works every share out again in JavaScript, and Python's own ``round`` sends some halves down."""
    return math.floor(value * 10000 + 0.5) / 10000


def wilson_interval(successes: int, trials: int, z: float = Z_95) -> Optional[Dict[str, float]]:
    """The Wilson score interval of a proportion, rounded to four places; ``None`` for no trials."""
    if trials <= 0 or successes < 0 or successes > trials:
        return None
    p = successes / trials
    denominator = 1 + z * z / trials
    centre = (p + z * z / (2 * trials)) / denominator
    half = z * math.sqrt(p * (1 - p) / trials + z * z / (4 * trials * trials)) / denominator
    return {"low": round4(max(0.0, centre - half)), "high": round4(min(1.0, centre + half))}


def proportion(successes: int, trials: int) -> dict:
    """A count out of a total with its share and interval, as every figure of the evaluation is published."""
    return {"count": successes, "of": trials, "share": round4(successes / trials) if trials else None,
            "interval": wilson_interval(successes, trials)}


def docket_key(court: str, number: str) -> Optional[tuple[str, str, str, int]]:
    """What identifies a district court docket: the court, the two-digit year, the case type and the sequence number.

    The office digit before the colon is left out: a court may renumber a case that moves between its divisions, and
    the year, type and number are unique within a court without it."""
    match = _DOCKET_NUMBER_RE.search(number or "")
    return (court, match.group(2), match.group(3).lower(), int(match.group(4))) if match and court else None


def _rows(path: Path) -> List[Dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return [{key: (value or "").strip() for key, value in row.items()} for row in csv.DictReader(handle)]


def _code(value: str) -> str:
    """An integer the database's export wrote as a decimal number ("4.0") in its plain form ("4")."""
    return value[:-2] if value.endswith(".0") else value


def _strata(dimension: str, pairs: Iterable[tuple[str, bool]], order: Optional[Callable[[str], object]] = None) -> dict:
    listed: Dict[str, int] = {}
    found: Dict[str, int] = {}
    for label, hit in pairs:
        listed[label] = listed.get(label, 0) + 1
        found[label] = found.get(label, 0) + (1 if hit else 0)
    labels = sorted(listed, key=order or (lambda label: (-listed[label], label)))
    return {"dimension": dimension, "rows": [{"label": label, **proportion(found[label], listed[label])} for label in labels]}


class Published:
    """The cases of the district and state courts about to be published, by what a reference list can name."""

    def __init__(self, cases: List[dict]):
        self.by_docket_id: Dict[str, dict] = {}
        self.by_key: Dict[tuple, dict] = {}
        for case in cases:
            docket_id = str((case.get("externalIds") or {}).get("courtlistenerDocketId") or "")
            if docket_id:
                self.by_docket_id[docket_id] = case
            if (case.get("court") or {}).get("courtType") == "federal_district":
                key = docket_key(str(case.get("courtId") or ""), str(case.get("docketNumber") or ""))
                if key:
                    self.by_key.setdefault(key, case)


def _fjc(rows: List[Dict[str, str]], published: Published) -> dict:
    hits: List[bool] = []
    missed: List[dict] = []
    years: List[tuple[str, bool]] = []
    origins: List[tuple[str, bool]] = []
    # The database has one record for each time a case is opened or reopened. The unit here is the docket, so a docket
    # with several records in the period is counted once, by its earliest record.
    first: Dict[tuple[str, str], Dict[str, str]] = {}
    for row in sorted(rows, key=lambda row: row["FILEDATE"]):
        first.setdefault((row["DISTRICT"], row["DOCKET"]), row)
    rows = list(first.values())
    for row in rows:
        court = FJC_DISTRICTS.get(row["DISTRICT"])
        number = row["DOCKET"]
        year, sequence = number[:2], int(number[2:])
        hit = bool(court) and (court, year, "cv", sequence) in published.by_key
        hits.append(hit)
        years.append((row["FILEDATE"][:4], hit))
        origins.append((FJC_ORIGINS.get(_code(row["ORIGIN"]), "Not recorded"), hit))
        if not hit:
            missed.append({
                "title": f"{row['PLT']} v. {row['DEF']}", "court": court, "docketNumber": f"{row['OFFICE']}:{year}-cv-{sequence:05d}",
                "date": row["FILEDATE"], "docketId": None,
                "reason": MISSED_OLDER if 2000 + int(year) < FIRST_YEAR else MISSED_NOT_LISTED,
            })
    return {
        "listed": len(rows), "steps": [],
        "found": proportion(sum(hits), len(rows)),
        "strata": [_strata("Year filed", years, order=lambda label: label), _strata("How the case reached the docket", origins)],
        "missed": sorted(missed, key=lambda item: (item["date"], item["title"])),
    }


def _nature_label(value: str) -> str:
    """The nature of suit as the archive showed it, grouped: its code, or its words when the sheet gave no code."""
    if not value:
        return "No nature of suit recorded"
    names = {"441": "441 Civil Rights: Voting", "440": "440 Civil Rights: Other", "890": "890 Other Statutory Actions",
             "899": "899 Administrative Procedure Act", "950": "950 Constitutionality of State Statutes"}
    match = re.match(r"(\d{3})\b", value)
    if match:
        return names.get(match.group(1), value)
    for pattern, code in ((r"(?:Civil Rights: )?Voting", "441"), (r"Civil Rights: Other(?: Civil Rights)?", "440"),
                          (r"Constitutional - State Statute", "950")):
        if re.fullmatch(pattern, value, re.I):
            return names[code]
    return value


#: The step that shows how much of a researcher's or tracker's list the clerk's label covers at all.
LABEL_STEP = "Filed under the nature of suit 441, Civil Rights: Voting, of those located"


def _by_docket_id(rows: List[Dict[str, str]], published: Published, *, date_field: str, extra: Optional[tuple[str, str]] = None, not_located: Optional[str] = None) -> dict:
    """A list whose rows were looked up in the RECAP Archive once: listed, located there, published here."""
    located = [row for row in rows if row["cl_docket_id"]]
    hits = {id(row): row["cl_docket_id"] in published.by_docket_id for row in rows}
    found = sum(hits.values())
    # How many of the located cases the clerk filed under the label the district court dockets are selected by. Where
    # this share and the share published agree, the label alone explains what is missing among the located cases.
    voting = sum(1 for row in located if _nature_label(row["cl_nature_of_suit"]).startswith("441"))
    missed = []
    for row in rows:
        if hits[id(row)]:
            continue
        nature = _nature_label(row["cl_nature_of_suit"])
        if not row["cl_docket_id"]:
            reason = not_located or MISSED_NOT_LOCATED
        elif nature.startswith("441"):
            reason = MISSED_VOTING_LABEL
        elif not row["cl_nature_of_suit"]:
            reason = "The archive holds it without a nature of suit. Dockets are selected by the nature of suit 441."
        else:
            reason = f"The archive holds it under another nature of suit ({nature}). Dockets are selected by the nature of suit 441."
        missed.append({"title": row["name"], "court": row["cl_court"] or None, "docketNumber": None, "date": row[date_field] if re.fullmatch(r"\d{4}-\d{2}-\d{2}", row[date_field]) else None,
                       "docketId": row["cl_docket_id"] or None, "reason": reason})
    strata = [_strata("Nature of suit in the archive", ((_nature_label(row["cl_nature_of_suit"]), hits[id(row)]) for row in located))]
    if extra:
        strata.insert(0, _strata(extra[1], ((row[extra[0]] or "Not recorded", hits[id(row)]) for row in rows)))
    return {
        "listed": len(rows),
        "steps": [{"label": "Located as a district court docket in the RECAP Archive", **proportion(len(located), len(rows))},
                  {"label": LABEL_STEP, **proportion(voting, len(located))},
                  {"label": "Published here, of those located", **proportion(found, len(located))}],
        "found": proportion(found, len(rows)),
        "strata": strata,
        "missed": sorted(missed, key=lambda item: (item["reason"], item["title"])),
    }


#: The lists, in the order the site shows them. ``build`` is given the rows and the published cases.
REFERENCES: List[dict] = [
    {
        "id": "fjc-idb", "file": "fjc_idb_nos441_2024_2026h1.csv",
        "name": "Federal Judicial Center, Integrated Database",
        "publisher": "Federal Judicial Center",
        "url": "https://www.fjc.gov/research/idb",
        "scope": "Civil cases of the federal district courts filed, reopened or received from January 1, 2024 to June 30, 2026 that the clerk recorded under the nature of suit 441, Civil Rights: Voting. The database has a record for each time a case is opened or reopened; a docket is counted once here.",
        "definition": "The clerk of the court assigns the nature of suit when a case is opened. The courts report every case to the Administrative Office, so the list is a census of that label, not a sample.",
        "matching": "By court, year and sequence number of the docket number. No title is compared.",
        "caveat": "The published dockets are selected by the same label, so this figure measures how much of the courts' own category reaches the RECAP Archive and this site. It does not measure election cases filed under other labels.",
        "periodFrom": "2024-01-01", "periodTo": "2026-06-30", "retrievedOn": "2026-11-23",
        "build": _fjc,
    },
    {
        "id": "sdri-2024", "file": "sdri_2024_federal.csv",
        "name": "State Democracy Research Initiative, Election-Litigation Data, federal filings of 2024",
        "publisher": "State Democracy Research Initiative, University of Wisconsin Law School (Miriam Seifter and Adam Sopko)",
        "url": "https://statedemocracy.law.wisc.edu/research/2025/election-litigation-data-2018-2020-2022-2024-state-and-federal-court-filings/",
        "scope": "The election-related lawsuits filed in federal courts in 2024 that the survey lists.",
        "definition": "Researchers read news, court records and trackers and listed the lawsuits they judged election-related, each with an issue category. The list does not depend on how a clerk labelled the case.",
        "matching": "Each case was looked up once in the RECAP Archive by its title, court and filing date (November 23, 2026), and the id of the docket found was recorded. A case counts as published when a published case carries that id.",
        "caveat": "The lookup was done by a program and has not been checked by hand: a case listed as not located may be in the archive under a title the search did not match.",
        "periodFrom": "2024-01-01", "periodTo": "2024-12-31", "retrievedOn": "2026-11-23",
        "build": lambda rows, published: _by_docket_id(rows, published, date_field="filed", extra=("category", "Issue category of the survey")),
    },
    {
        "id": "democracy-docket", "file": "democracy_docket_2024_2025.csv",
        "name": "Democracy Docket, case database, cases of 2024 and 2025",
        "publisher": "Democracy Docket",
        "url": "https://www.democracydocket.com/cases/",
        "scope": "The cases of 2024 and 2025 in the publisher's database of voting and election lawsuits that it places in a federal district court. Its cases in state courts and in appellate courts are left out, because the archive holds no dockets for them.",
        "definition": "The publisher's staff list the lawsuits they follow. The publisher takes a side in this litigation; the list is used here only as a list of cases, and none of its labels or outcomes are.",
        "matching": "Each case was looked up once in the RECAP Archive by its title and court (December 2, 2026). A docket id was recorded only when exactly one civil docket of that court and year carries the title; where two or more do, or none does, the case counts as not located. A case counts as published when a published case carries the recorded id.",
        "caveat": "The lookup was done by a program and has not been checked by hand. Counting every ambiguous title as not located understates the share located, and with it the share published.",
        "periodFrom": "2024-01-01", "periodTo": "2025-12-31", "retrievedOn": "2026-12-02",
        "build": lambda rows, published: _by_docket_id(rows, published, date_field="year", extra=("year", "Year"), not_located=MISSED_NOT_ASSIGNED),
    },
]


def references(reference_dir: Path, published: Published) -> List[dict]:
    """Each list that has a file, compared with the cases about to be published."""
    out: List[dict] = []
    for spec in REFERENCES:
        path = reference_dir / spec["file"]
        if not path.is_file():
            continue
        try:
            measured = spec["build"](_rows(path), published)
        except (KeyError, ValueError, csv.Error) as exc:
            log.warning("reference list %s could not be read (%s); it is left out of the evaluation", spec["file"], exc)
            continue
        out.append({**{key: value for key, value in spec.items() if key not in ("file", "build")}, "ruleId": RECALL_RULE_ID, **measured})
    return out


# --- audits ------------------------------------------------------------------------------------------------------

def _clean(value: object, limit: int) -> str:
    return re.sub(r"\s+", " ", str(value if value is not None else "")).strip()[:limit]


def read_audit(obj: object) -> Optional[dict]:
    """An exported audit, reduced to what is published; ``None`` when it is not one.

    Notes a reader wrote are not published, and neither is anything else the file holds beyond the fields read here."""
    if not isinstance(obj, dict) or obj.get("schema") != AUDIT_SCHEMA or obj.get("task") not in AUDIT_TASKS:
        return None
    items = obj.get("items")
    if not isinstance(items, list) or not 0 < len(items) <= MAX_AUDIT_ITEMS:
        return None
    answers: Dict[str, str] = {}
    for item in items:
        if not isinstance(item, dict) or item.get("answer") not in ANSWERS or not re.fullmatch(r"[A-Za-z0-9|:._-]{1,160}", str(item.get("id") or "")):
            return None
        answers[str(item["id"])] = item["answer"]
    annotator = obj.get("annotator") if isinstance(obj.get("annotator"), dict) else {}
    finished = _clean(obj.get("finishedAt"), 20)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", finished):
        return None
    return {
        "task": obj["task"], "answers": answers,
        "annotator": _clean(annotator.get("name"), 80) or "Not named",
        "role": _clean(annotator.get("role"), 120) or None,
        "finishedAt": finished,
        "release": _clean(obj.get("release"), 64) or None,
        "seed": _clean(obj.get("seed"), 40) or None,
        "population": obj["population"] if isinstance(obj.get("population"), int) and obj["population"] > 0 else None,
    }


def cohen_kappa(pairs: List[tuple[str, str]]) -> Optional[float]:
    """Cohen's kappa of two readers over the same items; ``None`` when chance agreement is complete."""
    if not pairs:
        return None
    total = len(pairs)
    observed = sum(1 for a, b in pairs if a == b) / total
    expected = sum((sum(1 for a, _ in pairs if a == answer) / total) * (sum(1 for _, b in pairs if b == answer) / total) for answer in ANSWERS)
    return None if expected >= 1 else round4((observed - expected) / (1 - expected))


def audits(audit_dir: Path) -> dict:
    """The committed audits, one summary each, and every pair of audits of a task that judged enough of the same items."""
    read: List[dict] = []
    for path in sorted(audit_dir.glob("*.json")) if audit_dir.is_dir() else []:
        try:
            audit = read_audit(read_json(path))
        except ValueError:
            audit = None
        if audit is None:
            log.warning("audit file %s is not a complete audit export; it is left out", path.name)
            continue
        read.append({**audit, "file": path.stem})
    summaries, comparisons = [], []
    for audit in read:
        counts = {answer: sum(1 for value in audit["answers"].values() if value == answer) for answer in ANSWERS}
        summaries.append({
            "id": audit["file"], "task": audit["task"], "annotator": audit["annotator"], "role": audit["role"],
            "finishedAt": audit["finishedAt"], "release": audit["release"], "seed": audit["seed"], "population": audit["population"],
            "judged": len(audit["answers"]), **counts,
            # Of the items the reader could decide. "Could not tell" is reported beside it, not counted as either.
            "confirmed": proportion(counts["yes"], counts["yes"] + counts["no"]),
            "ruleId": AUDIT_RULE_ID,
        })
    for index, first in enumerate(read):
        for second in read[index + 1:]:
            if first["task"] != second["task"]:
                continue
            shared = sorted(set(first["answers"]) & set(second["answers"]))
            if len(shared) < MIN_SHARED_ITEMS:
                continue
            pairs = [(first["answers"][item], second["answers"][item]) for item in shared]
            comparisons.append({"task": first["task"], "first": first["file"], "second": second["file"], "shared": len(shared),
                                "agreed": proportion(sum(1 for a, b in pairs if a == b), len(pairs)), "kappa": cohen_kappa(pairs)})
    return {"ruleId": AUDIT_RULE_ID, "schema": AUDIT_SCHEMA, "minSharedItems": MIN_SHARED_ITEMS, "audits": summaries, "comparisons": comparisons}


def build(release_root: Path, seeds_dir: Path, now: str) -> dict:
    """The evaluation of the release in ``release_root``."""
    index = read_json(release_root / "decisions" / "index.json") or {}
    published = Published(index.get("cases", []))
    return {
        "generatedAt": now,
        "interval": {"level": 0.95, "method": "wilson"},
        "publishedDistrictAndStateCases": len(index.get("cases", [])),
        "references": references(seeds_dir / "reference", published),
        "audits": audits(seeds_dir / "audits"),
    }


#: Published with the other rules, so that the ids the evaluation cites can be looked up.
RULES = [
    {"ruleId": RECALL_RULE_ID, "appliesTo": "How much of an outside list of election cases is published here",
     "description": "Lists of election cases compiled by others are kept with the pipeline, each row with the court and docket number "
                    "or with the id of the docket in the RECAP Archive. On every release each list is compared with the cases of the "
                    "district and state courts about to be published. A case counts as found only when a published case has the same "
                    "court, year and sequence number of the docket number, or the same docket id. No title is compared at that point; "
                    "where a list gave titles only, each title was looked up in the archive once and the id found was recorded with "
                    "the date of the lookup. Every share is published with its Wilson score interval at 95 percent, which describes "
                    "sampling error only, and every case not found is listed with the reason a program can give."},
    {"ruleId": AUDIT_RULE_ID, "appliesTo": "What a reader found when checking the output of a rule by hand",
     "description": "The audit page draws a random sample, by a seed the reader chooses, of the cases a selection rule included or of the "
                    "issue tags a tag rule assigned, and asks one question about each: whether the case concerns the law of public "
                    "elections, or whether the tag fits. The reader answers yes, no or cannot tell from the record. The export is a "
                    "file; a maintainer adds it to pipeline/seeds/audits, and the next release publishes its counts under the name the "
                    "reader gave. The share confirmed is yes out of yes and no, with its Wilson interval. Two audits of the same task "
                    f"that judged at least {MIN_SHARED_ITEMS} of the same items are compared: the share of items they answered alike, "
                    "and Cohen's kappa. An audit measures only items a rule selected, so it says nothing about what a rule missed, "
                    "and the reader knows that every item was selected."},
]
