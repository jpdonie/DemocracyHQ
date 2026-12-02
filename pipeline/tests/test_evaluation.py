"""The evaluation: outside lists compared with the published cases, and readers' audits.

SYNTHETIC TEST DATA. Every case, docket number and audit below is invented for the tests.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from dhq import evaluation
from dhq import run as pipeline
from dhq.util import write_json

FJC_HEAD = "DISTRICT,OFFICE,DOCKET,FILEDATE,ORIGIN,PLT,DEF,TERMDATE,DISP,TAPEYEAR\n"
LOOKUP_HEAD = "name,state,filed,category,cl_docket_id,cl_court,cl_nature_of_suit\n"


def district_case(docket_id: str, court: str, number: str) -> dict:
    return {"id": f"cl-{docket_id}", "courtId": court, "docketNumber": number, "court": {"courtType": "federal_district"},
            "externalIds": {"courtlistenerDocketId": docket_id}}


def release(tmp_path: Path, cases: list) -> Path:
    root = tmp_path / "public"
    write_json(root / "decisions" / "index.json", {"cases": cases})
    return root


def seeds(tmp_path: Path, **files: str) -> Path:
    folder = tmp_path / "seeds"
    (folder / "reference").mkdir(parents=True)
    for name, text in files.items():
        (folder / "reference" / f"{name}.csv").write_text(text, encoding="utf-8")
    return folder


def audit(task: str = "selection", name: str = "Synthetic Reader", **answers: str) -> dict:
    return {"schema": "dhq-audit-1", "task": task, "release": "abc", "seed": "A", "population": 500,
            "annotator": {"name": name, "role": "tester"}, "finishedAt": "2026-01-02T03:04:05Z",
            "items": [{"id": item.replace("_", "-"), "answer": answer} for item, answer in answers.items()]}


# --- the figures ---------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("successes, trials, low, high", [
    # Textbook values of the Wilson score interval at 95 percent.
    (0, 10, 0.0, 0.2775), (10, 10, 0.7225, 1.0), (5, 10, 0.2366, 0.7634), (81, 263, 0.2553, 0.3662),
])
def test_the_interval_is_the_wilson_score_interval(successes, trials, low, high):
    assert evaluation.wilson_interval(successes, trials) == {"low": low, "high": high}


def test_nothing_counted_has_no_share_and_no_interval():
    assert evaluation.proportion(0, 0) == {"count": 0, "of": 0, "share": None, "interval": None}
    assert evaluation.wilson_interval(3, 2) is None


def test_a_share_is_rounded_as_the_data_check_rounds_it():
    """scripts/validate-data.mjs works each share out again with Math.round, which sends a half up; Python's round
    sends 1/32 = 0.03125 down."""
    assert round(1 / 32, 4) == 0.0312
    assert evaluation.proportion(1, 32)["share"] == 0.0313


@pytest.mark.parametrize("number, key", [
    ("3:24-cv-00198", ("nvd", "24", "cv", 198)), ("24-cv-198", ("nvd", "24", "cv", 198)), ("1:26-CV-13917-ABC", ("nvd", "26", "cv", 13917)),
    ("2:26-at-01431", ("nvd", "26", "at", 1431)), ("SC-2025-1006", None), ("", None),
])
def test_a_district_docket_is_identified_without_its_office(number, key):
    assert evaluation.docket_key("nvd", number) == key


def test_kappa_discounts_agreement_by_chance():
    assert evaluation.cohen_kappa([("yes", "yes"), ("no", "no"), ("yes", "yes"), ("no", "no")]) == 1.0
    # 20 yes/yes, 5 yes/no, 10 no/yes, 15 no/no: observed 0.7, expected 0.5.
    pairs = [("yes", "yes")] * 20 + [("yes", "no")] * 5 + [("no", "yes")] * 10 + [("no", "no")] * 15
    assert evaluation.cohen_kappa(pairs) == 0.4
    assert evaluation.cohen_kappa([("yes", "yes")] * 5) is None  # both always say yes: chance agreement is complete
    assert evaluation.cohen_kappa([]) is None


# --- the court's own list ------------------------------------------------------------------------------------------

def test_the_fjc_list_is_matched_by_court_year_and_number_and_never_by_title(tmp_path):
    rows = (FJC_HEAD
            + '78,3,2400198,2024-05-03,1.0,"SYNTHETIC ALPHA","BETA, ET AL",2024-07-17,3.0,2024.0\n'   # published, another office digit
            + "71,3,2400832,2024-02-12,1.0,SYNTHETIC GAMMA,DELTA,2024-08-13,5.0,2024.0\n"            # same number, another court: not it
            + "79,3,2201675,2024-04-24,4.0,SYNTHETIC EPSILON,ZETA,2024-04-30,1.0,2024.0\n")          # an older docket, reopened
    root = release(tmp_path, [district_case("1", "nvd", "2:24-cv-00198"), district_case("2", "cacd", "3:24-cv-00832"),
                              district_case("3", "ord", "3:22-cr-01675")])
    [fjc] = evaluation.build(root, seeds(tmp_path, fjc_idb_nos441_2024_2026h1=rows), "2026-01-01T00:00:00Z")["references"]
    assert fjc["id"] == "fjc-idb" and fjc["listed"] == 3 and fjc["found"]["count"] == 1
    assert [(m["court"], m["docketNumber"], m["reason"]) for m in fjc["missed"]] == [
        ("cand", "3:24-cv-00832", evaluation.MISSED_NOT_LISTED), ("ord", "3:22-cv-01675", evaluation.MISSED_OLDER)]
    origins = {row["label"]: (row["count"], row["of"]) for row in fjc["strata"][1]["rows"]}
    assert origins == {"Original proceeding": (1, 2), "Reinstated or reopened": (0, 1)}


def test_a_docket_with_a_record_for_each_reopening_is_counted_once(tmp_path):
    rows = (FJC_HEAD
            + "38,1,2400025,2025-03-24,4.0,SYNTHETIC ALPHA,BETA,1900-01-01,-8.0,2099.0\n"
            + "38,1,2400025,2024-01-26,1.0,SYNTHETIC ALPHA,BETA,2024-07-29,14.0,2024.0\n")
    [fjc] = evaluation.build(release(tmp_path, []), seeds(tmp_path, fjc_idb_nos441_2024_2026h1=rows), "2026-01-01T00:00:00Z")["references"]
    assert fjc["listed"] == 1 and fjc["found"]["of"] == 1
    # The earliest record stands for the docket: it was filed in 2024 as an original proceeding.
    assert fjc["missed"][0]["date"] == "2024-01-26" and fjc["strata"][1]["rows"][0]["label"] == "Original proceeding"


# --- lists looked up in the archive --------------------------------------------------------------------------------

def test_a_looked_up_list_counts_a_case_only_by_its_docket_id(tmp_path):
    rows = (LOOKUP_HEAD
            + "Synthetic Alpha v. Beta,WI,2024-10-28,Voter registration,100,wiwd,441 Civil Rights: Voting\n"
            + "Synthetic Gamma v. Delta,AZ,2024-10-30,Voter registration,200,azd,440 Civil Rights: Other\n"
            + "Synthetic Epsilon v. Zeta,PA,2024-10-29,Administration,300,pamd,Civil Rights: Voting\n"
            + "Synthetic Eta v. Theta,AL,2024-09-12,Administration,400,alnd,\n"
            + "Synthetic Iota v. Kappa,GA,2024-09-13,Ballot access,,,\n")
    # A published case with the title of a listed one but another docket id is not that case.
    root = release(tmp_path, [district_case("100", "wiwd", "3:24-cv-00001"), {**district_case("999", "azd", "2:24-cv-00002"), "caseName": "Synthetic Gamma v. Delta"}])
    [sdri] = evaluation.build(root, seeds(tmp_path, sdri_2024_federal=rows), "2026-01-01T00:00:00Z")["references"]
    assert sdri["listed"] == 5 and sdri["found"]["count"] == 1
    assert [(step["count"], step["of"]) for step in sdri["steps"]] == [(4, 5), (2, 4), (1, 4)]
    # The clerk's label: Alpha carries the code, Epsilon the words alone; Gamma is 440 and Eta has none.
    assert sdri["steps"][1]["label"] == evaluation.LABEL_STEP
    reasons = {m["title"]: m["reason"] for m in sdri["missed"]}
    assert "440 Civil Rights: Other" in reasons["Synthetic Gamma v. Delta"]
    assert reasons["Synthetic Epsilon v. Zeta"] == evaluation.MISSED_VOTING_LABEL  # the words without the code are the same label
    assert reasons["Synthetic Eta v. Theta"].startswith("The archive holds it without a nature of suit")
    assert reasons["Synthetic Iota v. Kappa"] == evaluation.MISSED_NOT_LOCATED
    by_category = {row["label"]: (row["count"], row["of"]) for row in sdri["strata"][0]["rows"]}
    assert by_category == {"Voter registration": (1, 2), "Administration": (0, 2), "Ballot access": (0, 1)}
    assert sum(row["of"] for row in sdri["strata"][1]["rows"]) == 4  # by nature of suit: only the cases located


def test_every_list_adds_up(tmp_path):
    """The data check refuses a release whose found and missed cases do not add up to the list."""
    real = Path(evaluation.__file__).resolve().parents[1] / "seeds"
    built = evaluation.build(release(tmp_path, []), real, "2026-01-01T00:00:00Z")
    assert [ref["id"] for ref in built["references"]] == [spec["id"] for spec in evaluation.REFERENCES]
    for ref in built["references"]:
        assert ref["found"]["count"] == 0 and len(ref["missed"]) == ref["listed"] > 0
        assert ref["ruleId"] == evaluation.RECALL_RULE_ID and "file" not in ref and "build" not in ref
        assert ref["periodFrom"] <= ref["periodTo"]


def test_a_list_that_cannot_be_read_is_left_out_and_the_others_stay(tmp_path, caplog):
    folder = seeds(tmp_path, fjc_idb_nos441_2024_2026h1="DISTRICT,OFFICE\n78,3\n",
                   sdri_2024_federal=LOOKUP_HEAD + "Synthetic Alpha v. Beta,WI,2024-10-28,Administration,100,wiwd,441 Voting\n")
    built = evaluation.build(release(tmp_path, []), folder, "2026-01-01T00:00:00Z")
    assert [ref["id"] for ref in built["references"]] == ["sdri-2024"]
    assert "fjc_idb_nos441_2024_2026h1.csv could not be read" in caplog.text


def test_without_lists_or_audits_the_evaluation_is_empty_not_missing(tmp_path):
    built = evaluation.build(tmp_path / "nothing", tmp_path / "no-seeds", "2026-01-01T00:00:00Z")
    assert built["references"] == [] and built["audits"]["audits"] == [] and built["publishedDistrictAndStateCases"] == 0


# --- audits --------------------------------------------------------------------------------------------------------

def test_an_audit_is_counted_as_yes_out_of_yes_and_no(tmp_path):
    folder = tmp_path / "seeds" / "audits"
    write_json(folder / "one.json", audit(cl_1="yes", cl_2="yes", cl_3="no", cl_4="unsure"))
    [summary] = evaluation.audits(folder)["audits"]
    assert (summary["judged"], summary["yes"], summary["no"], summary["unsure"]) == (4, 2, 1, 1)
    assert summary["confirmed"]["count"] == 2 and summary["confirmed"]["of"] == 3
    assert summary["annotator"] == "Synthetic Reader" and summary["role"] == "tester" and summary["id"] == "one"


@pytest.mark.parametrize("damage", [
    lambda a: a.update(schema="other"), lambda a: a.update(task="outcome"), lambda a: a.update(items=[]),
    lambda a: a["items"].append({"id": "cl-9", "answer": "maybe"}), lambda a: a["items"].append({"id": "../x y", "answer": "yes"}),
    lambda a: a.update(finishedAt="yesterday"), lambda a: a.update(items="all of them"),
])
def test_a_file_that_is_not_a_complete_audit_is_left_out(tmp_path, damage, caplog):
    broken = audit(cl_1="yes")
    damage(broken)
    folder = tmp_path / "audits"
    write_json(folder / "broken.json", broken)
    (folder / "not-json.json").write_text("{", encoding="utf-8")
    assert evaluation.audits(folder)["audits"] == []
    assert "broken.json is not a complete audit export" in caplog.text


def test_what_a_reader_wrote_beside_the_answers_is_not_published(tmp_path):
    export = audit(cl_1="yes")
    export["items"][0]["note"] = "a private remark"
    export["annotator"] = {"name": "  A   Reader\n" + "x" * 200, "role": "", "email": "reader@example.invalid"}
    folder = tmp_path / "audits"
    write_json(folder / "one.json", export)
    published = json.dumps(evaluation.audits(folder))
    assert "private remark" not in published and "example.invalid" not in published
    summary = evaluation.audits(folder)["audits"][0]
    assert summary["annotator"].startswith("A Reader x") and len(summary["annotator"]) == 80 and summary["role"] is None


def test_two_audits_are_compared_only_on_enough_shared_items_of_the_same_question(tmp_path):
    folder = tmp_path / "audits"
    shared = {f"cl_{n}": "yes" if n % 2 else "no" for n in range(12)}
    write_json(folder / "a.json", audit(name="First", **shared))
    write_json(folder / "b.json", audit(name="Second", **{**shared, "cl_0": "yes", "cl_99": "no"}))
    write_json(folder / "c.json", audit(name="Third", **{f"cl_{n}": "yes" for n in range(9)}))        # too few in common
    write_json(folder / "d.json", audit(task="tags", name="Fourth", **shared))                         # another question
    result = evaluation.audits(folder)
    assert len(result["audits"]) == 4
    [pair] = result["comparisons"]
    assert (pair["first"], pair["second"], pair["shared"]) == ("a", "b", 12)
    assert pair["agreed"]["count"] == 11 and pair["kappa"] == evaluation.cohen_kappa(
        [("no", "yes")] + [("yes", "yes")] * 6 + [("no", "no")] * 5)


# --- in the release ------------------------------------------------------------------------------------------------

def test_the_rules_the_evaluation_cites_are_published():
    listed = {rule["ruleId"] for rule in pipeline.OTHER_RULES}
    assert {evaluation.RECALL_RULE_ID, evaluation.AUDIT_RULE_ID} <= listed


def test_a_published_miss_never_carries_more_than_the_fields_the_site_reads(tmp_path):
    real = Path(evaluation.__file__).resolve().parents[1] / "seeds"
    for ref in evaluation.build(release(tmp_path, []), real, "2026-01-01T00:00:00Z")["references"]:
        for miss in ref["missed"]:
            assert set(miss) == {"title", "court", "docketNumber", "date", "docketId", "reason"}
            assert miss["date"] is None or re.fullmatch(r"\d{4}-\d{2}-\d{2}", miss["date"])
            assert miss["docketId"] is None or miss["docketId"].isdigit()
