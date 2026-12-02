"""Rebuild ``evaluation.json`` for the published data without running the pipeline's stages.

    cd pipeline && python -m tools.evaluate            # write public/data/evaluation.json
    cd pipeline && python -m tools.evaluate --print    # print it and write nothing

The scheduled pipeline rebuilds the file with every release (``dhq/run.py``, ``_build_release``). This command is for a
maintainer who has added a reference list or an audit file and wants to see the figures before the next release. It
also writes the evaluation's two rules into ``classification.json`` when they are not there yet. It does not touch the
manifest: the release's hash is rewritten by the next pipeline run.
"""

from __future__ import annotations

import argparse
import sys
from typing import List, Optional

from dhq import evaluation
from dhq.util import PUBLIC_DATA, SEEDS_DIR, now_iso, read_json, stable_json, write_json


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Rebuild evaluation.json from the published data")
    parser.add_argument("--print", action="store_true", dest="show", help="print the evaluation and write nothing")
    args = parser.parse_args(argv)
    built = evaluation.build(PUBLIC_DATA, SEEDS_DIR, now_iso())
    if args.show:
        sys.stdout.write(stable_json(built, indent=1) + "\n")
        return 0
    write_json(PUBLIC_DATA / evaluation.FILE, built, indent=1)
    rules = read_json(PUBLIC_DATA / "classification.json")
    if rules is not None:
        known = {rule["ruleId"] for rule in rules.get("otherRules", [])}
        missing = [rule for rule in evaluation.RULES if rule["ruleId"] not in known]
        if missing:
            rules["otherRules"] = rules.get("otherRules", []) + missing
            write_json(PUBLIC_DATA / "classification.json", rules, indent=1)
    for reference in built["references"]:
        found = reference["found"]
        print(f"{reference['id']}: {found['count']} of {found['of']} ({found['share']:.1%})")
    print(f"audits: {len(built['audits']['audits'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
