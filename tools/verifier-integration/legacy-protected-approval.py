"""Trusted image-local approval for one exact protected instruction revision.

No approval is loaded from a PR, candidate checkout, environment variable or
request. The separately reviewed image build is the authorization boundary.
"""
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent
REPO = "timbone72-CC/free-map-router"
BRANCH = "main"
PATHS = ("AGENTS.md", "CONTRACT.md")
SHA = re.compile(r"[0-9a-f]{40}")
TARGET_KEYS = ("pr", "base", "head", "merge")
RECORD_KEYS = {"id", "repo", "branch", "pr", "base", "head", "merge",
               "path", "before_blob", "after_blob"}

def approved(target, changed, protected, evidence, records=None):
    # An exception is restricted to a single exact protected instruction file,
    # with no other changed files. Existing ordinary PR handling is unchanged.
    if not isinstance(changed, list) or len(changed) != 1 or changed != protected or changed[0] not in PATHS:
        return False
    if not isinstance(target, dict) or target.get("mergeable") is not True:
        return False
    if type(target.get("pr")) is not int or target["pr"] <= 0:
        return False
    if target.get("base") != target.get("main"):
        return False
    if any(not isinstance(target.get(k), str) or not SHA.fullmatch(target[k])
           for k in ("base", "head", "merge")):
        return False
    if not isinstance(evidence, dict) or set(evidence) != {"before_blob", "after_blob"}:
        return False
    if any(not isinstance(v, str) or not SHA.fullmatch(v) for v in evidence.values()):
        return False
    if evidence["before_blob"] == evidence["after_blob"]:
        return False
    try:
        if records is None:
            records = json.loads((ROOT / "protected-document-approvals.json").read_text())
        if not isinstance(records, list):
            return False
        # Invalid, duplicate or ambiguous records fail closed.
        ids = set()
        matches = []
        for record in records:
            if not isinstance(record, dict) or set(record) != RECORD_KEYS:
                return False
            if (not isinstance(record["id"], str) or not record["id"]
                or record["id"] in ids
                or record["repo"] != REPO or record["branch"] != BRANCH
                or record["path"] not in PATHS or type(record["pr"]) is not int
                or record["pr"] <= 0
                or any(not isinstance(record[k], str) or not SHA.fullmatch(record[k])
                       for k in ("base", "head", "merge", "before_blob", "after_blob"))
                or record["before_blob"] == record["after_blob"]):
                return False
            ids.add(record["id"])
            if record["path"] == changed[0] and all(record[k] == target[k] for k in TARGET_KEYS):
                matches.append(record)
        return (len(matches) == 1 and
                all(matches[0][k] == evidence[k] for k in evidence))
    except (OSError, ValueError, TypeError, KeyError):
        return False
