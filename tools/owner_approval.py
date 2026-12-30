"""Fail-closed exact-change owner approval validation (no network or side effects)."""
import re

SHA = re.compile(r"[0-9a-f]{40}\Z")
OWNER = "timbone72-CC"
PROTECTED = frozenset({"CONTRACT.md", "AGENTS.md", ".github/workflows/verify.yml", "REGRESSION_CHECKLIST.md", "CHANGE_CONTROL_CONTRACT.md"})
PREFIX = "FRN-PROTECTED-APPROVAL-V1"


def approved(target, reviews):
    """Require one unambiguous GitHub-authored review bound to the exact diff.

    Caller must retrieve reviews from GitHub's authenticated API, not PR files.
    Target must be obtained independently from GitHub's PR and blob APIs.
    """
    if not isinstance(target, dict) or not isinstance(reviews, list):
        return False
    if set(target) != {"pr", "head", "path", "before_blob", "after_blob"}:
        return False
    if type(target["pr"]) is not int or target["pr"] <= 0:
        return False
    if target["path"] not in PROTECTED:
        return False
    if any(not isinstance(target[k], str) or not SHA.fullmatch(target[k]) for k in ("head", "before_blob", "after_blob")):
        return False
    if target["before_blob"] == target["after_blob"]:
        return False
    expected = "\n".join((PREFIX, f"PR: {target['pr']}", f"HEAD: {target['head']}", f"PATH: {target['path']}", f"BEFORE: {target['before_blob']}", f"AFTER: {target['after_blob']}"))
    matches = []
    for review in reviews:
        if not isinstance(review, dict):
            return False
        user = review.get("user")
        if not isinstance(user, dict):
            return False
        if user.get("login") != OWNER:
            continue
        if (review.get("state") in ("COMMENTED", "APPROVED")
                and review.get("commit_id") == target["head"]
                and review.get("body") == expected
                and type(review.get("id")) is int):
            matches.append(review["id"])
    return len(matches) == 1 and len(set(matches)) == 1
